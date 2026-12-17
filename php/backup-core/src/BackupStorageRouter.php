<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupStorageRouter
{
    public const MAX_CHUNK_BYTES=4194304;
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function targetId(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$v)===1;}
    private static function scope(array $v):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!self::hex($v['backupId']??null))throw new \InvalidArgumentException('Invalid backup scope');
        return array_intersect_key($v,array_flip(['applicationId','environment','backupId']));
    }
    private static function verified(string $bytes,string $objectId,int $size):bool{return strlen($bytes)===$size&&hash('sha256',$bytes)===$objectId;}
    public function __construct(private array $targets,private \Closure $authorize){
        if(count($targets)<1||count($targets)>32)throw new \InvalidArgumentException('Invalid backup target count');
        foreach($targets as $name=>$store)if(!self::targetId($name)||!($store instanceof BackupStorage))throw new \InvalidArgumentException('Invalid backup storage adapter');
    }
    private function select(mixed $names):array{
        if(!is_array($names)||!array_is_list($names)||count($names)<1||count($names)>32)throw new \InvalidArgumentException('Invalid backup targets');
        $seen=[];foreach($names as $name){if(!self::targetId($name)||!isset($this->targets[$name])||in_array($name,$seen,true))throw new \InvalidArgumentException('Invalid backup targets');$seen[]=$name;}return $seen;
    }
    private function allowed(array $c,string $target,string $action,mixed $actor):bool{return ($this->authorize)($c+compact('target','action','actor'))===true;}
    public function publish(array $input,string $bytes):array{
        $c=self::scope($input);$names=$this->select($input['targets']??null);$actor=$input['actor']??null;
        $size=strlen($bytes);if($size<1||$size>self::MAX_CHUNK_BYTES)throw new \InvalidArgumentException('Invalid backup chunk');
        $objectId=hash('sha256',$bytes);$location=$c+compact('objectId','size');$results=[];
        foreach($names as $target){
            $adapter=$this->targets[$target];
            try{
                if(!$this->allowed($location,$target,'backup_publish',$actor)){$results[]=['target'=>$target,'status'=>'denied'];continue;}
                if(!in_array($adapter->put($location,$bytes),['stored','exists'],true))throw new \RuntimeException('Invalid storage result');
                if(!$this->allowed($location,$target,'backup_verify',$actor)){$results[]=['target'=>$target,'status'=>'unverified'];continue;}
                $actual=$adapter->get($location,$size);
                $status=self::verified($actual,$objectId,$size)&&$this->allowed($location,$target,'backup_verify',$actor)?'verified':'unverified';
            }catch(\Throwable){$status='unavailable';}
            $results[]=compact('target','status');
        }
        return compact('objectId','size','results')+['allVerified'=>!array_filter($results,fn($r)=>$r['status']!=='verified')];
    }
    public function fetch(array $input):string{
        $c=self::scope($input);[$target]=$this->select([$input['target']??null]);
        $objectId=$input['objectId']??null;$size=$input['size']??null;$actor=$input['actor']??null;
        if(!self::hex($objectId)||!is_int($size)||$size<1||$size>self::MAX_CHUNK_BYTES)throw new \InvalidArgumentException('Invalid backup chunk reference');
        $location=$c+compact('objectId','size');
        if(!$this->allowed($location,$target,'backup_fetch',$actor))throw new \RuntimeException('Backup read denied');
        try{
            $bytes=$this->targets[$target]->get($location,$size);
            if(!self::verified($bytes,$objectId,$size)||!$this->allowed($location,$target,'backup_fetch',$actor))throw new \RuntimeException('Invalid stored chunk');
            return $bytes;
        }catch(\Throwable){throw new \RuntimeException('Backup chunk unavailable');}
    }
}
