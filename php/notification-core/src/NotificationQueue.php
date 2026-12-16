<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
use SharedPlatform\Security\Envelope;
final class NotificationQueue
{
    private const CHANNELS=['email','phone','telegram','max','webpush'];
    private const KINDS=['password_changed','reminder','system'];
    private array $scopes=[];
    private array $intervals=[];
    public function __construct(private NotificationQueueStore $store,private string $applicationId,private string $activeKeyId,
        private \Closure $getEncryptionKey,private string $lookupKey,array $providerScopes,
        array $minIntervalMs=['email'=>0,'phone'=>1000,'telegram'=>1000,'max'=>500,'webpush'=>500],private int $maxAttempts=5)
    {
        if(!self::ascii($applicationId)||!self::ascii($activeKeyId)||strlen($activeKeyId)>128||strlen($lookupKey)!==32||$maxAttempts<1||$maxAttempts>10)
            throw new \InvalidArgumentException('Invalid notification queue configuration');
        foreach(self::CHANNELS as $channel){
            if(isset($providerScopes[$channel])){
                if(!self::ascii($providerScopes[$channel]))throw new \InvalidArgumentException('Invalid notification provider scope');
                $this->scopes[$channel]=$providerScopes[$channel];
            }
            $interval=$minIntervalMs[$channel]??0;
            if(!is_int($interval)||$interval<0||$interval>60000)throw new \InvalidArgumentException('Invalid notification rate interval');
            $this->intervals[$channel]=$interval;
        }
    }
    private static function ascii(mixed $v):bool{return is_string($v)&&strlen($v)>0&&strlen($v)<=256&&preg_match('/\A[\x21-\x7e]+\z/D',$v)===1;}
    private static function plain(mixed $v,int $max,bool $multi=false):bool
    {
        return is_string($v)&&trim($v)!==''&&strlen($v)<=$max&&preg_match('//u',$v)===1&&
            !preg_match($multi?'/[\x00-\x09\x0b-\x1f\x7f]/':'/[\x00-\x1f\x7f]/',$v);
    }
    private static function destination(string $channel,mixed $v):bool
    {
        if(!self::plain($v,254))return false;
        if($channel==='email')return preg_match('/\A[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+\z/D',$v)===1&&substr_count($v,'@')===1&&!preg_match('/\s/',$v);
        if($channel==='phone')return preg_match('/\A\+[1-9][0-9]{7,14}\z/D',$v)===1;
        if($channel==='webpush')return preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;
        return preg_match('/\A[1-9][0-9]{0,15}\z/D',$v)===1&&$v<=4503599627370495;
    }
    private static function message(mixed $m):array
    {
        if(!is_array($m)||!in_array($m['channel']??null,self::CHANNELS,true)||!in_array($m['kind']??null,self::KINDS,true)||
            !self::destination($m['channel'],$m['destination']??null)||!self::plain($m['subject']??null,256)||!self::plain($m['body']??null,4096,true)||
            preg_match_all('/./us',$m['subject'])>256||preg_match_all('/./us',$m['body'])>4096)throw new \InvalidArgumentException('Invalid queued notification');
        return ['channel'=>$m['channel'],'destination'=>$m['destination'],'subject'=>$m['subject'],'body'=>$m['body'],'kind'=>$m['kind']];
    }
    private function key(string $keyId):string
    {
        $key=($this->getEncryptionKey)($keyId);
        if(!is_string($key)||strlen($key)!==32)throw new \InvalidArgumentException('Invalid notification encryption key');
        return $key;
    }
    private function context(string $jobId):array{return ['applicationId'=>$this->applicationId,'ownerId'=>'notification-queue','objectId'=>$jobId];}
    private function digest(array $parts):string{return hash_hmac('sha256',implode("\0",$parts),$this->lookupKey);}
    public function enqueue(array $input):array
    {
        $idempotency=$input['idempotencyKey']??null;
        if(!self::ascii($idempotency)||strlen($idempotency)>128)throw new \InvalidArgumentException('Invalid notification idempotency key');
        $message=self::message($input['message']??null);$channel=$message['channel'];
        if(!isset($this->scopes[$channel]))throw new \InvalidArgumentException('Notification channel is not configured');
        $jobId=bin2hex(random_bytes(32));
        $envelope=Envelope::encrypt(json_encode($message,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE),$this->key($this->activeKeyId),$this->activeKeyId,$this->context($jobId));
        return $this->store->enqueue(['applicationId'=>$this->applicationId,'jobId'=>$jobId,
            'idempotencyDigest'=>$this->digest(['notification-idempotency-v1',$this->applicationId,$idempotency]),
            'channel'=>$channel,'kind'=>$message['kind'],
            'rateKey'=>$this->digest(['notification-rate-v1',$this->applicationId,$this->scopes[$channel],$channel,$message['destination']]),
            'minIntervalMs'=>$this->intervals[$channel],'envelope'=>$envelope,'maxAttempts'=>$this->maxAttempts]);
    }
    public function claim(int $leaseSeconds=60):?array
    {
        if($leaseSeconds<10||$leaseSeconds>300)throw new \InvalidArgumentException('Invalid notification lease');
        $row=$this->store->claim(['applicationId'=>$this->applicationId,'leaseSeconds'=>$leaseSeconds]);
        if($row===null)return null;
        try{
            $envelope=$row['envelope'];
            $json=Envelope::decrypt($envelope,$this->key($envelope['keyId']??''),$envelope['keyId']??'',$this->context($row['jobId']));
            return ['jobId'=>$row['jobId'],'leaseToken'=>$row['leaseToken'],'attempts'=>$row['attempts'],'message'=>self::message(json_decode($json,true,16,JSON_THROW_ON_ERROR))];
        }catch(\Throwable){
            $this->store->fail(['applicationId'=>$this->applicationId,'jobId'=>$row['jobId'],'leaseToken'=>$row['leaseToken'],'errorCode'=>'invalid_payload']);
            return null;
        }
    }
    public function acknowledge(array $claim):bool
    {
        if(!self::ascii($claim['jobId']??null)||!self::ascii($claim['leaseToken']??null))return false;
        return $this->store->acknowledge(['applicationId'=>$this->applicationId,'jobId'=>$claim['jobId'],'leaseToken'=>$claim['leaseToken']]);
    }
    public function retry(array $claim,string $errorCode='temporary_failure',int $delaySeconds=30):bool
    {
        if(!self::ascii($claim['jobId']??null)||!self::ascii($claim['leaseToken']??null)||$delaySeconds<1||$delaySeconds>3600||
            !preg_match('/\A[a-z0-9_]{1,64}\z/D',$errorCode))throw new \InvalidArgumentException('Invalid notification retry');
        return $this->store->retry(['applicationId'=>$this->applicationId,'jobId'=>$claim['jobId'],'leaseToken'=>$claim['leaseToken'],'errorCode'=>$errorCode,'delaySeconds'=>$delaySeconds]);
    }
    public function fail(array $claim,string $errorCode='delivery_failed'):bool
    {
        if(!self::ascii($claim['jobId']??null)||!self::ascii($claim['leaseToken']??null)||!preg_match('/\A[a-z0-9_]{1,64}\z/D',$errorCode))
            throw new \InvalidArgumentException('Invalid notification failure');
        return $this->store->fail(['applicationId'=>$this->applicationId,'jobId'=>$claim['jobId'],'leaseToken'=>$claim['leaseToken'],'errorCode'=>$errorCode]);
    }
}
