<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Host-driven single tick; no in-process timer and no source capture.
final class BackupDeliveryRunner
{
    public function __construct(private PdoBackupDeliveryJobs $jobs,private PdoBackupCatalog $catalog,private BackupRetryWorker $worker,private BackupSnapshotCoordinator $coordinator,private \Closure $authorize){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function tick(array $v):array{
        $base=['applicationId'=>$v['applicationId']??null,'environment'=>$v['environment']??null];$actor=$v['actor']??null;
        $leaseSeconds=$v['leaseSeconds']??300;$chunkLeaseSeconds=$v['chunkLeaseSeconds']??60;$retryDelaySeconds=$v['retryDelaySeconds']??60;$progressDelaySeconds=$v['progressDelaySeconds']??1;
        if(!self::id($base['applicationId'],256)||!self::id($base['environment'],128)||!is_int($leaseSeconds)||$leaseSeconds<5||$leaseSeconds>3600||!is_int($chunkLeaseSeconds)||$chunkLeaseSeconds<5||$chunkLeaseSeconds>3600||!is_int($retryDelaySeconds)||$retryDelaySeconds<1||$retryDelaySeconds>3600||!is_int($progressDelaySeconds)||$progressDelaySeconds<1||$progressDelaySeconds>3600)throw new \InvalidArgumentException('Invalid backup delivery tick');
        $gate=function(array $c)use($actor){if(($this->authorize)($c+['actor'=>$actor,'action'=>'backup_delivery_run'])!==true)throw new \RuntimeException('Backup delivery runner denied');};
        $gate($base);$job=$this->jobs->claim($base+compact('actor','leaseSeconds'));if($job===null)return ['status'=>'idle'];
        if($job['applicationId']!==$base['applicationId']||$job['environment']!==$base['environment']||!self::hex($job['backupId'])||!self::hex($job['leaseToken'])||!self::hex($job['manifestId']))throw new \RuntimeException('Invalid claimed backup delivery job');
        $c=$base+['backupId'=>$job['backupId']];$lease=$c+['actor'=>$actor,'leaseToken'=>$job['leaseToken']];
        $guard=function()use($gate,$c,$lease):bool{$gate($c);return $this->jobs->active($lease);};
        $result=fn(string $status)=>['backupId'=>$c['backupId'],'status'=>$status,'restoreVerified'=>false];
        $settle=function(bool $completed,int $delay,string $status)use($guard,$result,$lease){
            if(!$guard())return $result('lease-lost');
            return $this->jobs->settle($lease+['completed'=>$completed,'retryDelaySeconds'=>$delay])?$result($status):$result('lease-lost');
        };
        if(!$guard())return $result('lease-lost');
        try{$saved=$this->catalog->read($c+compact('actor'));}catch(\Throwable){return $settle(false,$retryDelaySeconds,'retry');}
        if(!$guard())return $result('lease-lost');
        if(($saved['pin']['reference']['objectId']??null)!==$job['manifestId'])return $settle(false,$retryDelaySeconds,'retry');
        if($saved['state']==='recorded')return ($saved['result']['allVerified']??null)===true?$settle(true,$retryDelaySeconds,'completed'):$settle(false,$retryDelaySeconds,'retry');
        if($saved['state']!=='pinned')return $settle(false,$retryDelaySeconds,'retry');
        $all=$saved['targets'];$eligible=$saved['pin']['eligibleTargets'];
        if(count($eligible)!==count($all)||array_diff($all,$eligible))return $settle(false,$retryDelaySeconds,'retry');
        $idle=true;$progress=false;$failed=false;
        foreach($all as $target){
            if(!$guard())return $result('lease-lost');
            try{$r=$this->worker->step($c+['actor'=>$actor,'target'=>$target,'leaseSeconds'=>$chunkLeaseSeconds,'retryDelaySeconds'=>$retryDelaySeconds]);}catch(\Throwable){$r=['status'=>'retry'];}
            if(($r['status']??null)!=='idle')$idle=false;
            if(($r['status']??null)==='verified')$progress=true;elseif(($r['status']??null)!=='idle')$failed=true;
        }
        if($idle){
            if(!$guard())return $result('lease-lost');
            try{$r=$this->coordinator->complete($c+compact('actor'));}catch(\Throwable){return $settle(false,$retryDelaySeconds,'retry');}
            if(($r['status']??null)==='recorded'&&($r['result']['allVerified']??null)===true&&($r['result']['reference']['objectId']??null)===$job['manifestId'])return $settle(true,$retryDelaySeconds,'completed');
            return $settle(false,$retryDelaySeconds,'retry');
        }
        return $settle(false,$failed?$retryDelaySeconds:$progressDelaySeconds,$progress?'progress':'retry');
    }
}
