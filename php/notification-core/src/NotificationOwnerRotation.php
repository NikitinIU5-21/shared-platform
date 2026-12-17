<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationOwnerRotation{
    public function __construct(private string $applicationId,private string $sourceKey,private string $targetKey,private NotificationOwnerRotationStore $store,private \Closure $authorize,private \Closure $canMaintain){
        if(!self::validId($applicationId)||strlen($sourceKey)!==32||strlen($targetKey)!==32||hash_equals($sourceKey,$targetKey))throw new \InvalidArgumentException('Invalid notification owner rotation configuration');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function counts(mixed $j,mixed $p):bool{return is_int($j)&&is_int($p)&&$j>=0&&$p>=0&&$j<=5000&&$p<=5000&&$j+$p<=5000;}
    public function switchOwners(array $input):array{
        $ids=$input['ownerIds']??null;$j=$input['expectedJobs']??null;$p=$input['expectedPreferences']??null;
        if(!is_array($ids)||!array_is_list($ids)||count($ids)>1000||!self::counts($j,$p))throw new \InvalidArgumentException('Invalid notification owner rotation scope');
        foreach($ids as $id)if(!self::validId($id))throw new \InvalidArgumentException('Invalid owner ID');
        if(count(array_unique($ids,SORT_STRING))!==count($ids))throw new \InvalidArgumentException('Duplicate owner ID');
        $scope=['applicationId'=>$this->applicationId,'action'=>'notification_owner_switch','expectedJobs'=>$j,'expectedPreferences'=>$p,'context'=>$input['context']??null];
        if(($this->authorize)($scope)!==true)throw new \RuntimeException('Notification owner rotation forbidden');
        if(($this->canMaintain)($scope)!==true)throw new \RuntimeException('Notification maintenance barrier required');
        $map=[];foreach($ids as $id){$msg=implode("\0",['notification-owner-v1',$this->applicationId,$id]);$map[]=['source'=>hash_hmac('sha256',$msg,$this->sourceKey),'target'=>hash_hmac('sha256',$msg,$this->targetKey)];}
        return $this->store->switchOwners(['applicationId'=>$this->applicationId,'mapping'=>$map,'expectedJobs'=>$j,'expectedPreferences'=>$p]);
    }
}
