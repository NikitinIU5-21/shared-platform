<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../src/NotificationService.php';
require __DIR__.'/../src/NotificationQueueStore.php';
require __DIR__.'/../src/NotificationQueue.php';
require __DIR__.'/../src/NotificationWorker.php';
use SharedPlatform\Notification\NotificationService;
use SharedPlatform\Notification\NotificationQueue;
use SharedPlatform\Notification\NotificationQueueStore;
use SharedPlatform\Notification\NotificationWorker;
function queueCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Notification queue test failed');}
final class MemoryNotificationQueueStore implements NotificationQueueStore
{
    public int $now=1000000;public array $jobs=[];public array $idempotency=[];public array $rates=[];private int $sequence=0;
    public function enqueue(array $c):array{
        $old=$this->idempotency[$c['idempotencyDigest']]??null;
        if($old!==null)return ['queued'=>true,'duplicate'=>true,'jobId'=>$old,'status'=>$this->jobs[$old]['status']];
        $this->jobs[$c['jobId']]=$c+['status'=>'queued','attempts'=>0,'availableAt'=>$this->now,'leaseToken'=>null,'leaseUntil'=>null,'sequence'=>++$this->sequence,'createdAtMs'=>$this->now,'updatedAtMs'=>$this->now,'sentAtMs'=>null,'lastErrorCode'=>null];
        $this->idempotency[$c['idempotencyDigest']]=$c['jobId'];
        return ['queued'=>true,'duplicate'=>false,'jobId'=>$c['jobId'],'status'=>'queued'];
    }
    public function claim(array $c):?array{
        uasort($this->jobs,static fn($a,$b)=>($a['availableAt']<=>$b['availableAt'])?:($a['sequence']<=>$b['sequence']));
        foreach($this->jobs as $jobId=>&$j){
            if($j['status']==='processing'&&$j['leaseUntil']<=$this->now&&$j['attempts']>=$j['maxAttempts']){$j['status']='failed';$j['leaseToken']=null;$j['leaseUntil']=null;$j['updatedAtMs']=$this->now;continue;}
            if(!in_array($j['status'],['queued','retry'],true)&&!($j['status']==='processing'&&$j['leaseUntil']<=$this->now))continue;
            if($j['availableAt']>$this->now||$j['attempts']>=$j['maxAttempts'])continue;
            $next=$this->rates[$j['rateKey']]??0;
            if($next>$this->now){if($j['status']==='processing')$j['status']='retry';$j['availableAt']=$next;$j['leaseToken']=null;$j['leaseUntil']=null;continue;}
            $this->rates[$j['rateKey']]=$this->now+$j['minIntervalMs'];$j['status']='processing';$j['attempts']++;$j['updatedAtMs']=$this->now;
            $j['leaseToken']='lease-'.$jobId;$j['leaseUntil']=$this->now+$c['leaseSeconds']*1000;
            $result=['jobId'=>$jobId,'envelope'=>$j['envelope'],'attempts'=>$j['attempts'],'leaseToken'=>$j['leaseToken']];
            unset($j);return $result;
        }
        unset($j);return null;
    }
    public function acknowledge(array $c):bool{
        $j=&$this->jobs[$c['jobId']];if(!isset($j)||$j['status']!=='processing'||$j['leaseToken']!==$c['leaseToken'])return false;
        $j['status']='sent';$j['sentAtMs']=$this->now;$j['updatedAtMs']=$this->now;$j['leaseToken']=null;$j['leaseUntil']=null;unset($j);return true;
    }
    public function retry(array $c):bool{
        $j=&$this->jobs[$c['jobId']];if(!isset($j)||$j['status']!=='processing'||$j['leaseToken']!==$c['leaseToken'])return false;
        $j['status']=$j['attempts']<$j['maxAttempts']?'retry':'failed';$j['availableAt']=$this->now+$c['delaySeconds']*1000;
        $j['lastError']=$c['errorCode'];$j['lastErrorCode']=$c['errorCode'];$j['updatedAtMs']=$this->now;$j['leaseToken']=null;$j['leaseUntil']=null;unset($j);return true;
    }
    public function fail(array $c):bool{
        $j=&$this->jobs[$c['jobId']];if(!isset($j)||$j['status']!=='processing'||$j['leaseToken']!==$c['leaseToken'])return false;
        $j['status']='failed';$j['lastError']=$c['errorCode'];$j['lastErrorCode']=$c['errorCode'];$j['updatedAtMs']=$this->now;$j['leaseToken']=null;$j['leaseUntil']=null;unset($j);return true;
    }
    public function listHistory(array $c):array{
        $rows=[];
        foreach($this->jobs as $jobId=>$j){
            if($j['applicationId']!==$c['applicationId']||($j['ownerDigest']??null)!==$c['ownerDigest'])continue;
            if(isset($c['beforeCreatedAtMs'])&&!($j['createdAtMs']<$c['beforeCreatedAtMs']||($j['createdAtMs']===$c['beforeCreatedAtMs']&&strcmp($jobId,$c['beforeJobId'])<0)))continue;
            $rows[]=['job_id'=>$jobId,'channel'=>$j['channel'],'kind'=>$j['kind'],'status'=>$j['status'],'attempts'=>$j['attempts'],'max_attempts'=>$j['maxAttempts'],
                'last_error_code'=>$j['lastErrorCode']??null,'created_at_ms'=>$j['createdAtMs'],'updated_at_ms'=>$j['updatedAtMs'],'sent_at_ms'=>$j['sentAtMs']??null];
        }
        usort($rows,static fn($a,$b)=>($b['created_at_ms']<=>$a['created_at_ms'])?:strcmp($b['job_id'],$a['job_id']));
        return array_slice($rows,0,$c['limit']);
    }
    public function pruneHistory(array $c):int{
        $eligible=[];
        foreach($this->jobs as $jobId=>$j)if($j['applicationId']===$c['applicationId']&&in_array($j['status'],['sent','failed'],true)&&$j['updatedAtMs']<$c['beforeMs'])$eligible[]=$jobId;
        usort($eligible,fn($a,$b)=>($this->jobs[$a]['updatedAtMs']<=>$this->jobs[$b]['updatedAtMs'])?:strcmp($a,$b));
        $deleted=0;
        foreach(array_slice($eligible,0,$c['limit']) as $jobId){$digest=$this->jobs[$jobId]['idempotencyDigest'];unset($this->jobs[$jobId],$this->idempotency[$digest]);$deleted++;}
        return $deleted;
    }
}
$key=str_repeat("\x33",32);$lookup=str_repeat("\x44",32);$store=new MemoryNotificationQueueStore();
$queue=new NotificationQueue($store,'demo-app','k1',static fn($id)=>$id==='k1'?$key:null,$lookup,['email'=>'smtp-primary'],['email'=>500]);
$service=new NotificationService('Demo',[],'ru',static fn()=>1000);
$message=static fn(string $to,string $title='Reminder')=>$service->prepare(['channel'=>'email','to'=>$to,'kind'=>'reminder','data'=>['title'=>$title,'body'=>'Завтра тренировка в 10:00']]);
$a=$queue->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'user-a','message'=>$message('same@example.test','One')]);
$dup=$queue->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'user-a','message'=>$message('same@example.test','One')]);
queueCheck($a['queued']&&$dup['duplicate']&&$a['jobId']===$dup['jobId']);
$stored=$store->jobs[$a['jobId']]['envelope'];
queueCheck(!str_contains(json_encode($stored),'same@example.test')&&!str_contains(json_encode($stored),'Завтра тренировка'));
$store->now++;
$second=$queue->enqueue(['idempotencyKey'=>'event-2','ownerId'=>'user-a','message'=>$message('same@example.test','Two')]);
$store->now++;
$other=$queue->enqueue(['idempotencyKey'=>'event-3','ownerId'=>'user-b','message'=>$message('other@example.test','Other')]);
$claim1=$queue->claim();queueCheck($claim1['jobId']===$a['jobId']&&$claim1['message']['destination']==='same@example.test');
$claimOther=$queue->claim();queueCheck($claimOther['jobId']===$other['jobId']);
queueCheck($queue->acknowledge($claim1)&&$queue->acknowledge($claimOther));
queueCheck($queue->claim()===null);
$store->now+=500;$claim2=$queue->claim();queueCheck($claim2['jobId']===$second['jobId']);
queueCheck($queue->retry($claim2,'provider_busy',5));
queueCheck($queue->claim()===null);$store->now+=5000;
$claim2again=$queue->claim();queueCheck($claim2again['jobId']===$second['jobId']&&$claim2again['attempts']===2);
queueCheck($queue->fail($claim2again,'terminal_failure'));
queueCheck($store->jobs[$second['jobId']]['status']==='failed');
queueCheck($store->jobs[$a['jobId']]['ownerDigest']!=='user-a'&&preg_match('/\A[a-f0-9]{64}\z/D',$store->jobs[$a['jobId']]['ownerDigest'])===1);
$history1=$queue->listHistory('user-a',1);
queueCheck(count($history1['items'])===1&&$history1['items'][0]['jobId']===$second['jobId']&&$history1['items'][0]['status']==='failed'&&$history1['nextCursor']!==null);
$history2=$queue->listHistory('user-a',1,$history1['nextCursor']);
queueCheck(count($history2['items'])===1&&$history2['items'][0]['jobId']===$a['jobId']&&$history2['nextCursor']===null&&!isset($history2['items'][0]['message'])&&!isset($history2['items'][0]['destination']));
$historyB=$queue->listHistory('user-b');
queueCheck(count($historyB['items'])===1&&$historyB['items'][0]['jobId']===$other['jobId']);
$pending=$queue->enqueue(['idempotencyKey'=>'event-pending','ownerId'=>'user-a','message'=>$message('pending@example.test','Pending')]);
$store->jobs[$pending['jobId']]['updatedAtMs']=0;
$store->jobs[$a['jobId']]['updatedAtMs']=1;$store->jobs[$second['jobId']]['updatedAtMs']=2;
queueCheck($queue->pruneHistory(3,1)===1&&$queue->pruneHistory(3,10)===1);
$afterPrune=$queue->listHistory('user-a');
queueCheck(count($afterPrune['items'])===1&&$afterPrune['items'][0]['jobId']===$pending['jobId']&&$afterPrune['items'][0]['status']==='queued');
$pendingClaim=$queue->claim();queueCheck($pendingClaim['jobId']===$pending['jobId']&&$queue->acknowledge($pendingClaim));
try{$queue->listHistory('user-a',1,'invalid-cursor');throw new RuntimeException('Invalid history cursor accepted');}catch(InvalidArgumentException){}

$verification=$service->prepare(['channel'=>'email','to'=>'secret@example.test','kind'=>'contact_verification','data'=>['code'=>'001234','expiresAt'=>1600]]);
try{$queue->enqueue(['idempotencyKey'=>'secret-code','message'=>$verification]);throw new RuntimeException('Verification code must not be queued');}catch(InvalidArgumentException){}
$retryStore=new MemoryNotificationQueueStore();
$retryQueue=new NotificationQueue($retryStore,'demo-app','k1',static fn($id)=>$key,$lookup,['email'=>'smtp-primary'],['email'=>0]);
$retryMessage=$message('retry@example.test');
$retryQueue->enqueue(['idempotencyKey'=>'worker-event','message'=>$retryMessage]);$calls=0;
$worker=new NotificationWorker($retryQueue,['email'=>static function(array $m)use(&$calls):array{$calls++;return $calls===1?['accepted'=>false,'retryable'=>true,'code'=>'provider_busy','retryAfterSeconds'=>5]:['accepted'=>true];}]);
queueCheck($worker->runOnce()['status']==='retry'&&$worker->runOnce()['processed']===false);
$retryStore->now+=5000;queueCheck($worker->runOnce()['status']==='sent');
$webpushStore=new MemoryNotificationQueueStore();
$webpushQueue=new NotificationQueue($webpushStore,'demo-app','k1',static fn($id)=>$key,$lookup,['webpush'=>'webpush-primary'],['webpush'=>500]);
$webpushMessage=['channel'=>'webpush','destination'=>str_repeat('b',64),'subject'=>'MySportDiary','body'=>'Workout reminder','kind'=>'reminder'];
$webpushQueue->enqueue(['idempotencyKey'=>'webpush-event-1','message'=>$webpushMessage]);
$webpushWorker=new NotificationWorker($webpushQueue,['webpush'=>static fn(array $m):bool=>$m['destination']===str_repeat('b',64)]);
queueCheck($webpushWorker->runOnce()['status']==='sent');
try{$webpushQueue->enqueue(['idempotencyKey'=>'webpush-invalid','message'=>['channel'=>'webpush','destination'=>'https://push.example.test/endpoint','subject'=>'Test','body'=>'Test','kind'=>'system']]);throw new RuntimeException('Raw Web Push endpoint must be rejected');}catch(InvalidArgumentException){}
echo "Notification queue tests passed\n";
