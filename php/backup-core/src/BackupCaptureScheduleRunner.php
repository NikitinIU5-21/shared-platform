<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Trusted host-driven tick. Source callbacks are resolved from an immutable profile.
final class BackupCaptureScheduleRunner
{
    public function __construct(private PdoBackupCaptureSchedules $schedules,private PdoBackupCatalog $catalog,private PdoBackupDeliveryJobs $deliveryJobs,private QueuedBackupProducer $producer,private \Closure $resolveProfile,private \Closure $authorize){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function tick(array $v):array{
        $base=['applicationId'=>$v['applicationId']??null,'environment'=>$v['environment']??null];$actor=$v['actor']??null;
        $leaseSeconds=$v['leaseSeconds']??900;$retryDelaySeconds=$v['retryDelaySeconds']??60;
        if(!self::id($base['applicationId'],256)||!self::id($base['environment'],128)||!is_int($leaseSeconds)||$leaseSeconds<5||$leaseSeconds>3600||!is_int($retryDelaySeconds)||$retryDelaySeconds<1||$retryDelaySeconds>3600)throw new \InvalidArgumentException('Invalid backup capture schedule tick');
        $gate=function(array $c)use($actor){if(($this->authorize)($c+['actor'=>$actor,'action'=>'backup_schedule_run'])!==true)throw new \RuntimeException('Backup capture schedule runner denied');};
        $gate($base);$job=$this->schedules->claim($base+compact('actor','leaseSeconds'));if($job===null)return ['status'=>'idle'];
        if($job['applicationId']!==$base['applicationId']||$job['environment']!==$base['environment']||!self::hex($job['profileId'])||!self::hex($job['backupId'])||!self::hex($job['leaseToken']))throw new \RuntimeException('Invalid claimed backup capture schedule');
        $backupId=$job['backupId'];$leaseToken=$job['leaseToken'];
        $scoped=function()use($base,&$backupId){return $base+compact('backupId');};
        $lease=fn()=>$scoped()+['actor'=>$actor,'leaseToken'=>$leaseToken];
        $result=function(string $status)use(&$backupId){return compact('backupId','status')+['restoreVerified'=>false];};
        $guard=function()use($gate,$scoped,$lease):bool{$gate($scoped());return $this->schedules->active($lease());};
        $settle=function(bool $queued)use($guard,$result,$lease,$retryDelaySeconds){
            if(!$guard())return $result('lease-lost');
            return $this->schedules->settle($lease()+compact('queued','retryDelaySeconds'))?$result($queued?'queued':'retry'):$result('lease-lost');
        };
        if(!$guard())return $result('lease-lost');
        try{$saved=$this->catalog->read($scoped()+compact('actor'));}catch(\Throwable){return $settle(false);}
        if(!$guard())return $result('lease-lost');
        if(($saved['state']??null)==='reserved'){
            try{$replaced=$this->schedules->replaceReserved($lease());}catch(\Throwable){return $settle(false);}
            if($replaced===null)return $result('lease-lost');
            if(!self::hex($replaced['backupId']??null)||$replaced['backupId']===$backupId)throw new \RuntimeException('Invalid replacement backup ID');
            $backupId=$replaced['backupId'];$saved=null;
        }
        if(!$guard())return $result('lease-lost');
        if($saved===null){
            try{$plan=($this->resolveProfile)($scoped()+['actor'=>$actor,'profileId'=>$job['profileId'],'revision'=>$job['revision']]);}catch(\Throwable){return $settle(false);}
            if(!is_array($plan)||($plan['profileId']??null)!==$job['profileId']||!is_array($plan['targets']??null)||!is_array($plan['sources']??null))return $settle(false);
            if(!$guard())return $result('lease-lost');
            try{$r=$this->producer->capture($scoped()+['actor'=>$actor,'targets'=>$plan['targets'],'sources'=>$plan['sources']]);if(($r['status']??null)!=='staged')return $settle(false);}catch(\Throwable){return $settle(false);}
        }elseif(!in_array($saved['state']??null,['pinned','recorded'],true))return $settle(false);
        // Existing pin or queue survives a crash; enqueue is idempotent.
        if(!$guard())return $result('lease-lost');
        try{$r=$this->deliveryJobs->enqueue($scoped()+compact('actor'));if(!in_array($r['status']??null,['queued','exists'],true)||($r['backupId']??null)!==$backupId)return $settle(false);}catch(\Throwable){return $settle(false);}
        return $settle(true);
    }
}
