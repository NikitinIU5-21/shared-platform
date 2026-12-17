<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoDeletionOrchestratorStore implements DeletionOrchestratorStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function args(array $c):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||!AccountLifecycle::validRequest($c['requestId']??null)||!AccountLifecycle::validRequest($c['planHash']??null)||!is_int($c['stepCount']??null)||$c['stepCount']<1||$c['stepCount']>32)throw new \InvalidArgumentException('Invalid orchestration scope');
        return [$c['applicationId'],$c['subjectId'],$c['requestId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn):mixed
    {
        $a=self::args($c);if($this->pdo->inTransaction())throw new \LogicException('Nested orchestration transaction');
        $this->pdo->beginTransaction();try{
            $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',array_slice($a,0,2))->fetchColumn();
            $req=$this->run('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=? AND subject_id=?',array_slice($a,0,2))->fetchColumn();
            if($status!=='disabled'||$req!==$c['requestId'])throw new \RuntimeException('Stale deletion orchestration request');
            $r=$fn($a);$this->pdo->commit();return $r;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private function read(array $a,array $c):?array
    {
        $r=$this->run('SELECT plan_hash,step_count,step_index,lease_token,lease_until,retry_after,attempts FROM shared_auth_deletion_progress WHERE application_id=? AND subject_id=? AND request_id=? FOR UPDATE',$a)->fetch(\PDO::FETCH_ASSOC);
        if(!$r)return null;if($r['plan_hash']!==$c['planHash']||(int)$r['step_count']!==$c['stepCount'])throw new \RuntimeException('Deletion plan mismatch');return $r;
    }
    private function now():int{return (int)$this->pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();}
    private static function report(array $r,int $t):array
    {
        return ['status'=>(int)$r['step_index']===(int)$r['step_count']?'complete':($r['lease_token']!==null&&(int)$r['lease_until']>$t?'busy':((int)$r['retry_after']>$t?'backoff':'pending')),'stepIndex'=>(int)$r['step_index'],'attempts'=>(int)$r['attempts']];
    }
    public function status(array $c):?array{return $this->tx($c,function(array $a)use($c):?array{$r=$this->read($a,$c);return $r?self::report($r,$this->now()):null;});}
    public function claim(array $c):array
    {
        if(!AccountLifecycle::validRequest($c['token']??null)||!is_int($c['leaseSeconds']??null)||$c['leaseSeconds']<30||$c['leaseSeconds']>900)throw new \InvalidArgumentException('Invalid orchestration lease');
        return $this->tx($c,function(array $a)use($c):array{
            $this->run('INSERT INTO shared_auth_deletion_progress(application_id,subject_id,request_id,plan_hash,step_count) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE request_id=request_id',[...$a,$c['planHash'],$c['stepCount']]);
            $r=$this->read($a,$c);$t=$this->now();$p=self::report($r,$t);if($p['status']!=='pending')return $p;
            $this->run('UPDATE shared_auth_deletion_progress SET lease_token=?,lease_until=?,attempts=attempts+1 WHERE application_id=? AND subject_id=? AND request_id=?',[$c['token'],$t+$c['leaseSeconds'],...$a]);
            return ['status'=>'claimed','stepIndex'=>(int)$r['step_index'],'attempts'=>$p['attempts']+1];
        });
    }
    public function settle(array $c):?array
    {
        self::args($c);
        if(!AccountLifecycle::validRequest($c['token']??null)||!is_int($c['stepIndex']??null)||$c['stepIndex']<0||$c['stepIndex']>=$c['stepCount']||!is_bool($c['done']??null)||!is_int($c['delaySeconds']??null)||$c['delaySeconds']<0||$c['delaySeconds']>60)throw new \InvalidArgumentException('Invalid orchestration settlement');
        return $this->tx($c,function(array $a)use($c):?array{
            $r=$this->read($a,$c);$t=$this->now();if(!$r||$r['lease_token']!==$c['token']||(int)$r['lease_until']<=$t||(int)$r['step_index']!==$c['stepIndex'])return null;
            $next=(int)$r['step_index']+($c['done']?1:0);$retry=$c['done']?0:$t+$c['delaySeconds'];
            $this->run('UPDATE shared_auth_deletion_progress SET step_index=?,lease_token=NULL,lease_until=0,retry_after=? WHERE application_id=? AND subject_id=? AND request_id=?',[$next,$retry,...$a]);
            return self::report(array_replace($r,['step_index'=>$next,'lease_token'=>null,'lease_until'=>0,'retry_after'=>$retry]),$t);
        });
    }
}
