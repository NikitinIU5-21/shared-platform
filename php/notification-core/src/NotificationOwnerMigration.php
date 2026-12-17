<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationOwnerMigration{
    private array $scope;
    public static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function __construct(private string $applicationId,private string $sourceKey,private string $targetKey,private NotificationOwnerMigrationStore $store,private \Closure $authorize,private \Closure $canMaintain){
        if(!self::id($applicationId)||strlen($sourceKey)!==32||strlen($targetKey)!==32||hash_equals($sourceKey,$targetKey))throw new \InvalidArgumentException('Invalid notification owner migration');
        $marker="notification-owner-key-v1\0".$applicationId;
        $this->scope=['applicationId'=>$applicationId,'sourceTag'=>hash_hmac('sha256',$marker,$sourceKey),'targetTag'=>hash_hmac('sha256',$marker,$targetKey)];
    }
    private function allow(string $action,mixed $context,bool $maintenance=true):void{
        $c=$this->scope+['action'=>$action,'context'=>$context];
        if(($this->authorize)($c)!==true)throw new \RuntimeException('Notification owner migration forbidden');
        if($maintenance&&($this->canMaintain)($c)!==true)throw new \RuntimeException('Notification maintenance barrier required');
    }
    public function begin(mixed $context=null):array{$this->allow('owner_migration_begin',$context);return $this->store->begin($this->scope);}
    public function stage(array $input):array{
        $ids=$input['ownerIds']??null;if(!is_array($ids)||!array_is_list($ids)||count($ids)<1||count($ids)>1000)throw new \InvalidArgumentException('Invalid owner mapping batch');
        foreach($ids as $id)if(!self::id($id))throw new \InvalidArgumentException('Invalid owner ID');
        if(count(array_unique($ids,SORT_STRING))!==count($ids))throw new \InvalidArgumentException('Duplicate owner ID');
        $this->allow('owner_migration_stage',$input['context']??null);
        $entries=[];foreach($ids as $id){$msg="notification-owner-v1\0".$this->applicationId."\0".$id;$entries[]=['source'=>hash_hmac('sha256',$msg,$this->sourceKey),'target'=>hash_hmac('sha256',$msg,$this->targetKey)];}
        return $this->store->stage($this->scope,$entries);
    }
    public function seal(mixed $context=null):array{$this->allow('owner_migration_seal',$context);return $this->store->seal($this->scope);}
    public function runBatch(array $input=[]):array{
        $limit=$input['limit']??20;if(!is_int($limit)||$limit<1||$limit>50)throw new \InvalidArgumentException('Invalid owner migration limit');
        $this->allow('owner_migration_run',$input['context']??null);return $this->store->move($this->scope,$limit);
    }
    public function status(mixed $context=null):array{$this->allow('owner_migration_status',$context,false);return $this->store->status($this->scope);}
    public function finish(mixed $context=null):array{$this->allow('owner_migration_finish',$context);return $this->store->finish($this->scope);}
}
