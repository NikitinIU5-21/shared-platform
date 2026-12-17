<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoAuthHoldStore implements AuthHoldStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function args(array $c,bool $withHold=false):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||($withHold&&!AccountLifecycle::validRequest($c['holdId']??null)))throw new \InvalidArgumentException('Invalid auth hold scope');
        return [$c['applicationId'],$c['subjectId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function place(array $c):?array
    {
        $a=self::args($c,true);$p=$c['purpose']??null;$v=$c['documentVersion']??null;
        if(!(($p===null&&$v===null)||(AuthHolds::validConsent($p)&&AuthHolds::validConsent($v))))throw new \InvalidArgumentException('Invalid consent scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested auth hold transaction');
        $this->pdo->beginTransaction();try{
            if($this->run('SELECT 1 FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',$a)->fetchColumn()===false){$this->pdo->commit();return null;}
            if($p!==null&&$this->run('SELECT 1 FROM shared_auth_consents WHERE application_id=? AND subject_id=? AND purpose=? AND document_version=? FOR UPDATE',[...$a,$p,$v])->fetchColumn()===false){$this->pdo->commit();return null;}
            if((int)$this->run('SELECT count(*) FROM shared_auth_preservation_holds WHERE application_id=? AND subject_id=?',$a)->fetchColumn()>=100)throw new \RuntimeException('Auth hold limit exceeded');
            $now=(int)$this->pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();
            $this->run('INSERT INTO shared_auth_preservation_holds(application_id,subject_id,hold_id,purpose,document_version,created_at) VALUES(?,?,?,?,?,?)',[...$a,$c['holdId'],$p,$v,$now]);
            $this->pdo->commit();return ['holdId'=>$c['holdId'],'purpose'=>$p,'documentVersion'=>$v,'createdAt'=>$now];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function release(array $c):bool{return $this->run('DELETE FROM shared_auth_preservation_holds WHERE application_id=? AND subject_id=? AND hold_id=?',[...self::args($c,true),$c['holdId']])->rowCount()===1;}
    public function list(array $c):array{return array_map(static fn($r)=>['holdId'=>$r['hold_id'],'purpose'=>$r['purpose'],'documentVersion'=>$r['document_version'],'createdAt'=>(int)$r['created_at']],$this->run('SELECT hold_id,purpose,document_version,created_at FROM shared_auth_preservation_holds WHERE application_id=? AND subject_id=? ORDER BY created_at,hold_id',self::args($c))->fetchAll(\PDO::FETCH_ASSOC));}
}
