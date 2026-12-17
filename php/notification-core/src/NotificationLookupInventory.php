<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationLookupInventory
{
    public function __construct(private string $applicationId,private string $ownerLookupKey,private NotificationLookupInventoryStore $store,private \Closure $authorize)
    {
        if(!self::validId($applicationId)||strlen($ownerLookupKey)!==32)throw new \InvalidArgumentException('Invalid notification lookup inventory configuration');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public function inspect(array $input):array
    {
        $ids=$input['ownerIds']??null;
        if(!is_array($ids)||!array_is_list($ids)||count($ids)>1000)throw new \InvalidArgumentException('Invalid owner inventory (maximum 1000 distinct IDs)');
        foreach($ids as $id)if(!self::validId($id))throw new \InvalidArgumentException('Invalid owner inventory');
        if(count(array_unique($ids,SORT_STRING))!==count($ids))throw new \InvalidArgumentException('Invalid owner inventory');
        if(($this->authorize)(['applicationId'=>$this->applicationId,'action'=>'notification_lookup_inventory','context'=>$input['context']??null])!==true)throw new \RuntimeException('Notification lookup inventory forbidden');
        $digests=array_map(fn($id)=>hash_hmac('sha256',implode("\0",['notification-owner-v1',$this->applicationId,$id]),$this->ownerLookupKey),$ids);
        return $this->store->inspect(['applicationId'=>$this->applicationId,'ownerDigests'=>$digests]);
    }
}
