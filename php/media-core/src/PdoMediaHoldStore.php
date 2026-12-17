<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class PdoMediaHoldStore implements MediaHoldStore
{
    public function __construct(private \PDO $pdo)
    {
        if(!in_array($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME),['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL or PostgreSQL native PDO');
    }
    private static function args(array $c,bool $withHold=false):array
    {
        if(!MediaHolds::validId($c['applicationId']??null)||!MediaHolds::validObjectId($c['objectId']??null)||($withHold&&!MediaHolds::validHex($c['holdId']??null)))throw new \InvalidArgumentException('Invalid hold scope');
        return [$c['applicationId'],$c['objectId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function place(array $c):?array
    {
        $a=self::args($c,true);if($this->pdo->inTransaction())throw new \LogicException('Nested hold transaction');
        $this->pdo->beginTransaction();try{
            $status=$this->run('SELECT status FROM shared_media_objects WHERE application_id=? AND object_id=? FOR UPDATE',$a)->fetchColumn();
            if($status!=='active'){$this->pdo->commit();return null;}
            if((int)$this->run('SELECT count(*) FROM shared_media_holds WHERE application_id=? AND object_id=?',$a)->fetchColumn()>=100)throw new \RuntimeException('Media hold limit exceeded');
            $now=(int)$this->pdo->query($this->pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)==='mysql'?'SELECT UNIX_TIMESTAMP()':'SELECT floor(extract(epoch from clock_timestamp()))::bigint')->fetchColumn();
            $this->run('INSERT INTO shared_media_holds(application_id,object_id,hold_id,created_at) VALUES(?,?,?,?)',[...$a,$c['holdId'],$now]);
            $this->pdo->commit();return ['holdId'=>$c['holdId'],'createdAt'=>$now];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function release(array $c):bool{return $this->run('DELETE FROM shared_media_holds WHERE application_id=? AND object_id=? AND hold_id=?',[...self::args($c,true),$c['holdId']])->rowCount()===1;}
    public function list(array $c):array{return array_map(static fn($r)=>['holdId'=>$r['hold_id'],'createdAt'=>(int)$r['created_at']],$this->run('SELECT hold_id,created_at FROM shared_media_holds WHERE application_id=? AND object_id=? ORDER BY created_at,hold_id',self::args($c))->fetchAll(\PDO::FETCH_ASSOC));}
}
