<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoRetentionStore implements RetentionStore
{
    private const SPECS=['sessions'=>['shared_auth_sessions','digest','expires_at',false],'password_resets'=>['shared_auth_password_resets','digest','expires_at',false],'invitations'=>['shared_auth_invitations','digest','expires_at',false],'notification_history'=>['shared_notification_jobs','job_id','updated_at_ms',true]];
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    public function prune(array $c):int
    {
        $kind=$c['kind']??null;$days=$c['days']??null;$limit=$c['limit']??null;
        if(!AccountLifecycle::validId($c['applicationId']??null)||!is_string($kind)||!isset(self::SPECS[$kind])||!is_int($days)||$days<0||$days>36500||($kind==='notification_history'&&$days<1)||!is_int($limit)||$limit<1||$limit>1000)throw new \InvalidArgumentException('Invalid retention scope');
        [$table,$key,$age,$ms]=self::SPECS[$kind];$unit=$ms?1000:1;$terminal=$ms?" AND status IN ('sent','failed') AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id)":"";
        $s=$this->pdo->prepare("DELETE FROM $table WHERE application_id=? AND $age < FLOOR(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*$unit)-?".$terminal." ORDER BY $age,$key LIMIT ".$limit);
        $s->execute([$c['applicationId'],$days*86400*$unit]);return $s->rowCount();
    }
}
