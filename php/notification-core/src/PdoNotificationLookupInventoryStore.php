<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationLookupInventoryStore implements NotificationLookupInventoryStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    public function inspect(array $scope):array
    {
        $app=$scope['applicationId']??null;$digests=$scope['ownerDigests']??null;
        if(!NotificationLookupInventory::validId($app)||!is_array($digests)||!array_is_list($digests)||count($digests)>1000)throw new \InvalidArgumentException('Invalid inventory scope');
        foreach($digests as $d)if(!is_string($d)||preg_match('/\A[a-f0-9]{64}\z/D',$d)!==1)throw new \InvalidArgumentException('Invalid inventory digest');
        if(count(array_unique($digests,SORT_STRING))!==count($digests))throw new \InvalidArgumentException('Invalid inventory scope');
        $filter=$digests?'owner_digest NOT IN ('.implode(',',array_fill(0,count($digests),'?')).')':'1=1';
        $sql="WITH jobs AS (SELECT owner_digest,status FROM shared_notification_jobs WHERE application_id=?),
            prefs AS (SELECT owner_digest FROM shared_notification_preferences WHERE application_id=?),
            owners AS (SELECT owner_digest FROM jobs WHERE owner_digest IS NOT NULL UNION SELECT owner_digest FROM prefs)
            SELECT (SELECT count(*) FROM jobs) AS jobs,
            (SELECT count(*) FROM jobs WHERE status='processing') AS processing,
            (SELECT count(*) FROM jobs WHERE owner_digest IS NULL) AS ownerless,
            (SELECT count(*) FROM prefs) AS preferences,
            (SELECT count(*) FROM owners) AS owners,
            (SELECT count(*) FROM owners WHERE $filter) AS unknown_owners,
            (SELECT count(*) FROM shared_notification_rate_limits WHERE application_id=?) AS rate_buckets";
        $s=$this->pdo->prepare($sql);$s->execute([$app,$app,...$digests,$app]);$r=$s->fetch(\PDO::FETCH_ASSOC);
        return ['jobs'=>(int)$r['jobs'],'processing'=>(int)$r['processing'],'ownerless'=>(int)$r['ownerless'],'preferences'=>(int)$r['preferences'],'owners'=>(int)$r['owners'],'unknownOwners'=>(int)$r['unknown_owners'],'rateBuckets'=>(int)$r['rate_buckets']];
    }
}
