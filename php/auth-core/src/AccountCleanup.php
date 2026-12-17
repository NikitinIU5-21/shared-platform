<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Media\MediaObjectStore;
final class AccountCleanup
{
    public function __construct(private string $applicationId,private string $lookupKey,private AccountCleanupStore $store,private MediaObjectStore $objects,private \Closure $authorize,private \Closure $canClean)
    {
        if(!AccountLifecycle::validId($applicationId)||strlen($lookupKey)!==32)throw new \InvalidArgumentException('Invalid account cleanup configuration');
    }
    public static function validObjectId(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/D',$v)===1;}
    private function scope(array $input,string $action):?array
    {
        if(!AccountLifecycle::validId($input['subjectId']??null)||!AccountLifecycle::validRequest($input['requestId']??null)||(array_key_exists('applicationId',$input)&&$input['applicationId']!==$this->applicationId))throw new \InvalidArgumentException('Invalid cleanup scope');
        $target=['applicationId'=>$this->applicationId,'subjectId'=>$input['subjectId'],'requestId'=>$input['requestId']];
        $auth=$target+['action'=>$action,'context'=>$input['context']??null];
        if(($this->authorize)($auth)!==true)throw new \RuntimeException('Account cleanup forbidden');
        if(($this->canClean)($auth)!==true)return null;
        return $target+['ownerKeyTag'=>hash_hmac('sha256',"notification-owner-key-v1\0".$this->applicationId,$this->lookupKey),'ownerDigest'=>hash_hmac('sha256',implode("\0",['notification-owner-v1',$this->applicationId,$input['subjectId']]),$this->lookupKey)];
    }
    private static function empty(array $r):bool{return ($r['jobs']??null)===0&&($r['preferences']??null)===0&&($r['media']??null)===0;}
    public function runBatch(array $input):array
    {
        $limit=$input['limit']??25;if(!is_int($limit)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid cleanup batch size');
        $c=$this->scope($input,'cleanup');if($c===null)return ['complete'=>false,'reason'=>'policy_or_barrier_pending'];
        $jobs=$this->store->removeNotifications($c+['limit'=>$limit]);
        $objects=$this->store->markMediaBatch($c+['limit'=>$limit]);
        if(count($objects)>$limit)throw new \RuntimeException('Invalid cleanup media batch');
        foreach($objects as $id)if(!self::validObjectId($id))throw new \RuntimeException('Invalid cleanup media batch');
        $media=0;
        foreach($objects as $id){
            if(!$this->objects->delete($this->applicationId,$id))throw new \RuntimeException('Private media deletion pending');
            if(!$this->store->finishMedia($c+['objectId'=>$id]))throw new \RuntimeException('Media metadata deletion pending');
            $media++;
        }
        $r=$this->store->remaining($c);
        return ['complete'=>self::empty($r),'jobsRemoved'=>$jobs,'mediaRemoved'=>$media,'remaining'=>$r];
    }
    public function canErase(array $input):bool
    {
        $c=$this->scope($input,'cleanup_check');return $c!==null&&self::empty($this->store->remaining($c));
    }
}
