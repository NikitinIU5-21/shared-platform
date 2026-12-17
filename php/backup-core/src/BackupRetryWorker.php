<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupRetryWorker
{
    public function __construct(private PdoBackupRetrySpool $spool,private BackupStorageRouter $router,private \Closure $authorize){}
    public function step(array $v):array{
        $c=['applicationId'=>$v['applicationId']??null,'environment'=>$v['environment']??null,'backupId'=>$v['backupId']??null,'target'=>$v['target']??null,'actor'=>$v['actor']??null];
        $gate=function()use($c){if(($this->authorize)($c+['action'=>'backup_retry_worker'])!==true)throw new \RuntimeException('Backup retry worker denied');};
        $gate();$job=$this->spool->claim($c+['leaseSeconds'=>$v['leaseSeconds']??60]);
        if($job===null)return ['status'=>'idle'];
        $gate();$verified=false;
        try{
            $r=$this->router->publish($c+['targets'=>[$c['target']]],$job['bytes']);
            $verified=$r['objectId']===$job['objectId']&&$r['size']===$job['size']&&$r['allVerified']===true&&$r['results']===[['target'=>$c['target'],'status'=>'verified']];
        }catch(\Throwable){}
        $gate();
        $settled=$this->spool->settle($c+['jobId'=>$job['jobId'],'leaseToken'=>$job['leaseToken'],'verified'=>$verified,'retryDelaySeconds'=>$v['retryDelaySeconds']??60]);
        return ['jobId'=>$job['jobId'],'status'=>$settled?($verified?'verified':'retry'):'lease-lost','restoreVerified'=>false];
    }
}
