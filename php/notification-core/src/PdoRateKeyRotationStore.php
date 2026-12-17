<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoRateKeyRotationStore implements RateKeyRotationStore{
    public function __construct(private \PDO $pdo){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn):array{
        if(!is_string($c['applicationId']??null)||!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$c['applicationId']))throw new \InvalidArgumentException('Invalid rate key rotation scope');
        foreach(['sourceTag','targetTag'] as $k)if(!is_string($c[$k]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c[$k]))throw new \InvalidArgumentException('Invalid rate key rotation scope');
        if($c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid rate key rotation scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested rate key transaction');
        $app=$c['applicationId'];$this->pdo->beginTransaction();try{
            $m=$this->run('SELECT active_tag FROM shared_notification_rate_keys WHERE application_id=? FOR UPDATE',[$app])->fetchColumn();
            $out=$fn($app,$m);$this->pdo->commit();return $out;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function state(string|false $m,array $c):string{
        if($m===false)return 'unregistered';if($m===$c['sourceTag'])return 'source';if($m===$c['targetTag'])return 'target';throw new \RuntimeException('Rate key campaign mismatch');
    }
    private function counts(string $app):array{
        $r=$this->run("SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=? AND status IN ('queued','retry','processing')) AS pending,(SELECT count(*) FROM shared_notification_rate_limits WHERE application_id=? AND next_allowed_at_ms>CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED)) AS active_buckets",[$app,$app])->fetch(\PDO::FETCH_ASSOC);
        return ['pendingJobs'=>(int)$r['pending'],'activeBuckets'=>(int)$r['active_buckets']];
    }
    public function status(array $c):array{return $this->tx($c,fn($app,$m)=>['state'=>self::state($m,$c)]+$this->counts($app));}
    public function switchKey(array $c):array{return $this->tx($c,function($app,$m)use($c){
        if(self::state($m,$c)==='target')throw new \RuntimeException('Rate key campaign mismatch');
        $r=$this->counts($app);if($r['pendingJobs'])throw new \RuntimeException('Rate key pending jobs remain');if($r['activeBuckets'])throw new \RuntimeException('Rate key active buckets remain');
        if($m!==false)$this->run('UPDATE shared_notification_rate_keys SET active_tag=? WHERE application_id=?',[$c['targetTag'],$app]);
        else $this->run('INSERT INTO shared_notification_rate_keys(application_id,active_tag) VALUES(?,?)',[$app,$c['targetTag']]);
        return ['state'=>'target','pendingJobs'=>0,'activeBuckets'=>0];
    });}
}
