<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationHoldStore implements NotificationHoldStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function args(array $c,bool $withHold=false):array
    {
        if(!NotificationHolds::validId($c['applicationId']??null)||!NotificationHolds::validHex($c['jobId']??null)||($withHold&&!NotificationHolds::validHex($c['holdId']??null)))throw new \InvalidArgumentException('Invalid hold scope');
        return [$c['applicationId'],$c['jobId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function place(array $c):?array
    {
        $a=self::args($c,true);if($this->pdo->inTransaction())throw new \LogicException('Nested hold transaction');
        $this->pdo->beginTransaction();try{
            $status=$this->run('SELECT status FROM shared_notification_jobs WHERE application_id=? AND job_id=? FOR UPDATE',$a)->fetchColumn();
            if(!in_array($status,['sent','failed'],true)){$this->pdo->commit();return null;}
            if((int)$this->run('SELECT count(*) FROM shared_notification_holds WHERE application_id=? AND job_id=?',$a)->fetchColumn()>=100)throw new \RuntimeException('Notification hold limit exceeded');
            $now=(int)$this->pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();
            $this->run('INSERT INTO shared_notification_holds(application_id,job_id,hold_id,created_at) VALUES(?,?,?,?)',[...$a,$c['holdId'],$now]);
            $this->pdo->commit();return ['holdId'=>$c['holdId'],'createdAt'=>$now];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function release(array $c):bool{return $this->run('DELETE FROM shared_notification_holds WHERE application_id=? AND job_id=? AND hold_id=?',[...self::args($c,true),$c['holdId']])->rowCount()===1;}
    public function list(array $c):array{return array_map(static fn($r)=>['holdId'=>$r['hold_id'],'createdAt'=>(int)$r['created_at']],$this->run('SELECT hold_id,created_at FROM shared_notification_holds WHERE application_id=? AND job_id=? ORDER BY created_at,hold_id',self::args($c))->fetchAll(\PDO::FETCH_ASSOC));}
}
