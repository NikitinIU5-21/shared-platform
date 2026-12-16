<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationWorker
{
    public function __construct(private NotificationQueue $queue,array $transports,private ?NotificationPreferences $preferences=null)
    {
        foreach($transports as $channel=>$send)if(!in_array($channel,['email','phone','telegram','max','webpush'],true)||!$send instanceof \Closure)
            throw new \InvalidArgumentException('Invalid notification worker transport');
        $this->transports=$transports;
    }
    private array $transports;
    public function runOnce():array
    {
        $job=$this->queue->claim();if($job===null)return ['processed'=>false];
        $send=$this->transports[$job['message']['channel']]??null;
        if(!$send){$ok=$this->queue->fail($job,'channel_disabled');return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'failed':'lease_lost'];}
        if($this->preferences!==null&&$job['message']['kind']!=='password_changed'){
            try{$allowed=$this->preferences->allows($job);}catch(\Throwable){
                $ok=$this->queue->retry($job,'preferences_unavailable',30);
                return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'retry':'lease_lost'];
            }
            if(!$allowed){$ok=$this->queue->fail($job,'preferences_disabled');return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'failed':'lease_lost'];}
        }
        try{$result=$send($job['message']);}catch(\Throwable){$result=false;}
        if($result===true||(is_array($result)&&($result['accepted']??null)===true)){
            $ok=$this->queue->acknowledge($job);return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'sent':'lease_lost'];
        }
        if(is_array($result)&&($result['retryable']??null)===true){
            $delay=$result['retryAfterSeconds']??30;if(!is_int($delay)||$delay<1||$delay>3600)$delay=30;
            $code=is_string($result['code']??null)&&preg_match('/\\A[a-z0-9_]{1,64}\\z/D',$result['code'])===1?$result['code']:'temporary_failure';
            $ok=$this->queue->retry($job,$code,$delay);return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'retry':'lease_lost'];
        }
        $code=is_array($result)&&is_string($result['code']??null)&&preg_match('/\\A[a-z0-9_]{1,64}\\z/D',$result['code'])===1?$result['code']:'delivery_failed';
        $ok=$this->queue->fail($job,$code);return ['processed'=>true,'jobId'=>$job['jobId'],'status'=>$ok?'failed':'lease_lost'];
    }
}
