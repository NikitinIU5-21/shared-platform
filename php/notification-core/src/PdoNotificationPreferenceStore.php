<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationPreferenceStore implements NotificationPreferenceStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL PDO with exceptions and native prepares');
    }
    private static function scope(string $applicationId,string $ownerDigest):void
    {
        if(!NotificationPreferences::validId($applicationId)||!NotificationPreferences::validDigest($ownerDigest))throw new \InvalidArgumentException('Invalid preference scope');
    }
    public function read(string $applicationId,string $ownerDigest):array
    {
        self::scope($applicationId,$ownerDigest);
        $s=$this->pdo->prepare('SELECT preference_key,enabled FROM shared_notification_preferences WHERE application_id=? AND owner_digest=?');
        $s->execute([$applicationId,$ownerDigest]);$out=[];
        foreach($s->fetchAll(\PDO::FETCH_ASSOC) as $row){
            if(!in_array($row['enabled'],[0,1,'0','1'],true))throw new \UnexpectedValueException('Invalid stored preference');
            $out[$row['preference_key']]=(int)$row['enabled']===1;
        }
        return $out;
    }
    public function write(string $applicationId,string $ownerDigest,string $key,bool $enabled):void
    {
        self::scope($applicationId,$ownerDigest);
        if(!in_array($key,NotificationPreferences::KEYS,true))throw new \InvalidArgumentException('Invalid notification preference');
        $s=$this->pdo->prepare('INSERT INTO shared_notification_preferences(application_id,owner_digest,preference_key,enabled) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE enabled=?');
        $s->execute([$applicationId,$ownerDigest,$key,(int)$enabled,(int)$enabled]);
    }
}
