<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoAccountCleanupStore implements AccountCleanupStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function ownerGuard(string $app,?string $tag):void{
        $s=$this->pdo->prepare('SELECT state,target_tag FROM shared_notification_owner_rotations WHERE application_id=? FOR SHARE');$s->execute([$app]);$m=$s->fetch(\PDO::FETCH_ASSOC);
        if($m&&($m['state']!=='done'||$m['target_tag']!==$tag))throw new \RuntimeException('Notification owner migration blocked or key mismatch');
    }
    private function tx(array $c,callable $fn):mixed
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||!AccountLifecycle::validRequest($c['requestId']??null)||!AccountLifecycle::validRequest($c['ownerDigest']??null))throw new \InvalidArgumentException('Invalid cleanup scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested cleanup transaction');
        $a=[$c['applicationId'],$c['subjectId']];
        $this->pdo->beginTransaction();try{
            $this->ownerGuard($c['applicationId'],$c['ownerKeyTag']??null);
            $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',$a)->fetchColumn();
            $req=$this->run('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=? AND subject_id=?',$a)->fetchColumn();
            if($status!=='disabled'||$req!==$c['requestId'])throw new \RuntimeException('Stale account cleanup request');
            $r=$fn($a);$this->pdo->commit();return $r;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function limit(array $c):int
    {
        $n=$c['limit']??null;if(!is_int($n)||$n<1||$n>100)throw new \InvalidArgumentException('Invalid cleanup batch size');return $n;
    }
    public function removeNotifications(array $c):int
    {
        $n=self::limit($c);
        return $this->tx($c,function()use($c,$n):int{
            $a=[$c['applicationId'],$c['ownerDigest']];
            $count=$this->run("DELETE FROM shared_notification_jobs WHERE application_id=? AND owner_digest=? AND status IN ('queued','retry','sent','failed') AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id) ORDER BY job_id LIMIT ".$n,$a)->rowCount();
            $this->run('DELETE FROM shared_notification_preferences WHERE application_id=? AND owner_digest=?',$a);
            return $count;
        });
    }
    public function markMediaBatch(array $c):array
    {
        $n=self::limit($c);
        return $this->tx($c,function(array $a)use($n):array{
            $ids=$this->run('SELECT object_id FROM shared_media_objects WHERE application_id=? AND owner_id=? AND NOT EXISTS (SELECT 1 FROM shared_media_holds h WHERE h.application_id=shared_media_objects.application_id AND h.object_id=shared_media_objects.object_id) ORDER BY object_id LIMIT '.$n.' FOR UPDATE',$a)->fetchAll(\PDO::FETCH_COLUMN);
            foreach($ids as $id)$this->run("UPDATE shared_media_objects SET status='deleting' WHERE application_id=? AND owner_id=? AND object_id=?",[...$a,$id]);
            return $ids;
        });
    }
    public function finishMedia(array $c):bool
    {
        if(!AccountCleanup::validObjectId($c['objectId']??null))throw new \InvalidArgumentException('Invalid media object ID');
        return $this->tx($c,fn(array $a):bool=>$this->run("DELETE FROM shared_media_objects WHERE application_id=? AND owner_id=? AND object_id=? AND status='deleting'",[...$a,$c['objectId']])->rowCount()===1);
    }
    public function remaining(array $c):array
    {
        return $this->tx($c,function(array $a)use($c):array{
            $r=$this->run('SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=? AND owner_digest=?) AS jobs,(SELECT count(*) FROM shared_notification_preferences WHERE application_id=? AND owner_digest=?) AS preferences,(SELECT count(*) FROM shared_media_objects WHERE application_id=? AND owner_id=?) AS media',[$a[0],$c['ownerDigest'],$a[0],$c['ownerDigest'],...$a])->fetch(\PDO::FETCH_ASSOC);
            return ['jobs'=>(int)$r['jobs'],'preferences'=>(int)$r['preferences'],'media'=>(int)$r['media']];
        });
    }
}
