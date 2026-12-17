<?php
declare(strict_types=1);
namespace SharedPlatform\Media;

// Internal diagnostic. Host owns checkpoint persistence and the continuous maintenance fence.
final class PagedMediaInventory
{
    private string $root;
    private static function id(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function uuid(mixed $v):bool{return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;}
    public function __construct(string $rootDir,private string $applicationId,private \Closure $listPage,private \Closure $inspect,private \Closure $authorize,private \Closure $canMaintain){
        if($rootDir===''||$rootDir[0]!=='/'||!self::id($applicationId))throw new \InvalidArgumentException('Invalid paged inventory configuration');
        $this->root=rtrim($rootDir,'/');if($this->root==='')throw new \InvalidArgumentException('Invalid root');
    }
    private function gate(string $keyId,mixed $actor):void{
        if(!self::id($keyId,128))throw new \InvalidArgumentException('Invalid inventory key');
        $scope=['applicationId'=>$this->applicationId,'keyId'=>$keyId,'actor'=>$actor,'action'=>'media_inventory'];
        if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Media inventory denied');
    }
    private static function directory(string $path,bool $optional=false):bool{
        clearstatcache(true,$path);
        if(is_link($path))throw new \RuntimeException('Unsafe inventory directory');
        if(!file_exists($path)&&$optional)return false;
        if(!is_dir($path)||realpath($path)!==$path||!is_readable($path)||!is_executable($path))throw new \RuntimeException('Unsafe inventory directory');
        return true;
    }
    private function availableDirectory():?string{
        self::directory($this->root);$hash=hash('sha256',$this->applicationId);$parent=$this->root.'/'.substr($hash,0,2);$dir=$parent.'/'.$hash;
        return self::directory($parent,true)&&self::directory($dir,true)?$dir:null;
    }
    public function metadataPage(string $keyId,mixed $actor=null,?string $after=null,int $limit=50):array{
        if(($after!==null&&!self::uuid($after))||$limit<1||$limit>200)throw new \InvalidArgumentException('Invalid inventory page');
        $this->gate($keyId,$actor);
        $ids=($this->listPage)(['applicationId'=>$this->applicationId,'after'=>$after,'limit'=>$limit+1]);
        if(!is_array($ids)||!array_is_list($ids)||count($ids)>$limit+1)throw new \RuntimeException('Invalid metadata page');
        $previous=$after;foreach($ids as $v){if(!self::uuid($v)||($previous!==null&&strcmp($v,$previous)<=0))throw new \RuntimeException('Invalid metadata page');$previous=$v;}
        $dir=$this->availableDirectory();$page=array_slice($ids,0,$limit);
        $counts=['metadata'=>count($page),'matched'=>0,'missing'=>0,'verified'=>0,'pending'=>0,'failed'=>0,'usesKey'=>0];
        foreach($page as $objectId){
            $this->gate($keyId,$actor);
            $path=$dir===null?null:$dir.'/'.hash('sha256',$objectId).'.json';
            if($path!==null)clearstatcache(true,$path);
            if($path===null||is_link($path)||!is_file($path)){$counts['missing']++;continue;}
            $counts['matched']++;$value=($this->inspect)(['objectId'=>$objectId,'keyId'=>$keyId,'actor'=>$actor]);
            if(is_array($value)&&($value['verified']??null)===true&&is_bool($value['usesKey']??null)&&in_array($value['status']??null,['verified','pending'],true)){
                $counts['verified']++;if($value['status']==='pending')$counts['pending']++;if($value['usesKey'])$counts['usesKey']++;
            }else $counts['failed']++;
        }
        $this->gate($keyId,$actor);
        return ['counts'=>$counts,'nextAfter'=>count($ids)>$limit?$page[count($page)-1]:null,'done'=>count($ids)<=$limit,'retirementAuthorized'=>false];
    }
    public function filesystemSummary(string $keyId,mixed $actor=null):array{
        $this->gate($keyId,$actor);$dir=$this->availableDirectory();$counts=['files'=>0,'temporary'=>0,'unexpected'=>0];$n=0;
        if($dir!==null)foreach(new \FilesystemIterator($dir,\FilesystemIterator::SKIP_DOTS) as $entry){
            if(++$n%256===0)$this->gate($keyId,$actor);
            if($entry->isLink()||!$entry->isFile()){$counts['unexpected']++;continue;}
            $name=$entry->getFilename();
            if(preg_match('/\A\.tmp-[a-f0-9]{32}\z/D',$name)){$counts['temporary']++;continue;}
            if(!preg_match('/\A[a-f0-9]{64}\.json\z/D',$name)){$counts['unexpected']++;continue;}
            $counts['files']++;
        }
        $this->gate($keyId,$actor);return ['counts'=>$counts,'retirementAuthorized'=>false];
    }
}
