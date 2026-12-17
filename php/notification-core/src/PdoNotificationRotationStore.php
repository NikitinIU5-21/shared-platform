<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationRotationStore implements NotificationRotationStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function fields(array $c):array
    {
        $queue=($c['kind']??null)==='queue';$bot=$c['botId']??null;
        if(!NotificationRotation::validId($c['applicationId']??null)||!NotificationRotation::validId($c['sourceKeyId']??null,128)||!NotificationRotation::validId($c['targetKeyId']??null,128)||$c['sourceKeyId']===$c['targetKeyId']||($queue?$bot!==null:!NotificationRotation::validBot($bot)))throw new \InvalidArgumentException('Invalid rotation scope');
        [$table,$column]=match($c['kind']??null){
            'queue'=>['shared_notification_jobs','payload_envelope'],
            'telegram_bindings'=>['shared_telegram_bindings','chat_envelope'],
            'telegram_attempts'=>['shared_telegram_attempts','chat_envelope'],
            'max_bindings'=>['shared_max_bindings','user_envelope'],
            'max_attempts'=>['shared_max_attempts','user_envelope'],
            default=>throw new \InvalidArgumentException('Invalid rotation kind')
        };
        $filter="application_id=? AND CAST(JSON_UNQUOTE(JSON_EXTRACT($column,'$.keyId')) AS BINARY)=CAST(? AS BINARY)".($queue?'':' AND bot_id=?');
        $args=[$c['applicationId'],$c['sourceKeyId']];if(!$queue)$args[]=$bot;
        return [$table,$column,$queue,$filter,$args];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function countRemaining(array $c):int
    {
        [$table,,$queue,$filter,$args]=self::fields($c);return (int)$this->run("SELECT count(*) FROM $table WHERE $filter",$args)->fetchColumn();
    }
    public function rotateOne(array $c,\Closure $transform):bool
    {
        [$table,$column,$queue,$filter,$args]=self::fields($c);
        if($this->pdo->inTransaction())throw new \LogicException('Nested rotation transaction');
        $this->pdo->beginTransaction();try{
            $select=$queue?'job_id AS record_id':'subject_id,bot_id,attempt_id AS record_id';$order=$queue?'job_id':'subject_id';
            $r=$this->run("SELECT $select,$column AS envelope FROM $table WHERE $filter".($queue?" AND status<>'processing'":'')." ORDER BY $order LIMIT 1 FOR UPDATE",$args)->fetch(\PDO::FETCH_ASSOC);
            if(!$r){$this->pdo->commit();return false;}
            $out=$transform(['recordId'=>$r['record_id'],'subjectId'=>$r['subject_id']??null,'botId'=>$r['bot_id']??null,'envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR)]);
            if(!is_array($out)||($out['keyId']??null)!==$c['targetKeyId'])throw new \RuntimeException('Invalid rotation target');
            $a=[json_encode($out,JSON_THROW_ON_ERROR),$c['applicationId']];
            if($queue)$a[]=$r['record_id'];else array_push($a,$r['bot_id'],$r['subject_id'],$r['record_id']);
            if($this->run("UPDATE $table SET $column=? WHERE application_id=? AND ".($queue?'job_id=?':'bot_id=? AND subject_id=? AND attempt_id=?'),$a)->rowCount()!==1)throw new \RuntimeException('Rotation write failed');
            $this->pdo->commit();return true;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
