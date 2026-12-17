<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationOwnerRotationStore implements NotificationOwnerRotationStore{
    public function __construct(private \PDO $pdo){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function switchOwners(array $c):array{
        $app=$c['applicationId']??null;$mapping=$c['mapping']??null;
        if(!NotificationOwnerRotation::validId($app)||!is_array($mapping)||!array_is_list($mapping)||count($mapping)>1000||!NotificationOwnerRotation::counts($c['expectedJobs']??null,$c['expectedPreferences']??null))throw new \InvalidArgumentException('Invalid owner rotation scope');
        $map=[];$seen=[];
        foreach($mapping as $m){
            foreach(['source','target'] as $k){$d=$m[$k]??null;if(!is_string($d)||!preg_match('/\A[a-f0-9]{64}\z/D',$d))throw new \InvalidArgumentException('Invalid owner digest');if(isset($seen[$d]))throw new \RuntimeException('Notification owner digest collision');$seen[$d]=true;}
            $map[$m['source']]=$m['target'];
        }
        if($this->pdo->inTransaction())throw new \LogicException('Nested owner rotation transaction');
        $this->pdo->beginTransaction();try{
            if($this->run('SELECT 1 FROM shared_notification_owner_rotations WHERE application_id=? FOR UPDATE',[$app])->fetchColumn()!==false)throw new \RuntimeException('Use persistent notification owner migration');
            $jobs=$this->run('SELECT job_id,owner_digest,status FROM shared_notification_jobs WHERE application_id=? ORDER BY job_id LIMIT 5001 FOR UPDATE',[$app])->fetchAll(\PDO::FETCH_ASSOC);
            $prefs=$this->run('SELECT owner_digest,preference_key FROM shared_notification_preferences WHERE application_id=? ORDER BY owner_digest,preference_key LIMIT 5001 FOR UPDATE',[$app])->fetchAll(\PDO::FETCH_ASSOC);
            if(count($jobs)!==$c['expectedJobs']||count($prefs)!==$c['expectedPreferences'])throw new \RuntimeException('Notification owner rotation count mismatch');
            $owned=0;foreach($jobs as $j){if($j['status']==='processing')throw new \RuntimeException('Notification processing jobs remain');if($j['owner_digest']!==null)$owned++;}
            foreach(array_merge($jobs,$prefs) as $r)if($r['owner_digest']!==null&&!isset($map[$r['owner_digest']]))throw new \RuntimeException('Unknown notification owner');
            $movedJobs=0;$movedPreferences=0;
            foreach($map as $source=>$target){
                $movedJobs+=$this->run('UPDATE shared_notification_jobs SET owner_digest=? WHERE application_id=? AND owner_digest=?',[$target,$app,$source])->rowCount();
                $movedPreferences+=$this->run('UPDATE shared_notification_preferences SET owner_digest=? WHERE application_id=? AND owner_digest=?',[$target,$app,$source])->rowCount();
            }
            if($movedJobs!==$owned||$movedPreferences!==count($prefs))throw new \RuntimeException('Notification owner rotation write mismatch');
            $r=$this->run('SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=?) AS jobs,(SELECT count(*) FROM shared_notification_preferences WHERE application_id=?) AS prefs',[$app,$app])->fetch(\PDO::FETCH_ASSOC);
            if((int)$r['jobs']!==count($jobs)||(int)$r['prefs']!==count($prefs))throw new \RuntimeException('Notification owner rotation changed during cutover');
            $this->pdo->commit();return ['movedJobs'=>$movedJobs,'movedPreferences'=>$movedPreferences,'ownerlessJobs'=>count($jobs)-$movedJobs];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
