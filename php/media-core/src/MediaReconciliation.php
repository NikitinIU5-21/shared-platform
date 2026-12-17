<?php
declare(strict_types=1);
namespace SharedPlatform\Media;

final class MediaReconciliation
{
    private string $root;
    private static function id(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function uuid(mixed $v):bool{return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;}
    public function __construct(string $rootDir,private string $applicationId,private \Closure $listIds,private \Closure $inspect,private \Closure $authorize,private \Closure $canMaintain){
        if($rootDir===''||$rootDir[0]!=='/'||!self::id($applicationId))throw new \InvalidArgumentException('Invalid reconciliation configuration');
        $this->root=rtrim($rootDir,'/');if($this->root==='')throw new \InvalidArgumentException('Invalid root');
    }
    private static function directory(string $path,bool $optional=false):bool{
        clearstatcache(true,$path);
        if(is_link($path))throw new \RuntimeException('Unsafe inventory directory');
        if(!file_exists($path)&&$optional)return false;
        if(!is_dir($path)||realpath($path)!==$path)throw new \RuntimeException('Unsafe inventory directory');
        return true;
    }
    public function run(string $keyId,mixed $actor=null,int $limit=500):array{
        if(!self::id($keyId,128)||$limit<1||$limit>2000)throw new \InvalidArgumentException('Invalid reconciliation scope');
        $applicationId=$this->applicationId;$scope=compact('applicationId','keyId','actor')+['action'=>'media_reconcile'];
        $gate=function()use($scope):void{if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Media reconciliation denied');};
        $gate();
        $ids=($this->listIds)(['applicationId'=>$applicationId,'limit'=>$limit+1]);
        if(!is_array($ids)||!array_is_list($ids))throw new \RuntimeException('Invalid metadata inventory');
        $expected=[];foreach($ids as $v){if(!self::uuid($v)||isset($expected[hash('sha256',$v).'.json']))throw new \RuntimeException('Invalid metadata inventory');$expected[hash('sha256',$v).'.json']=$v;}
        if(count($ids)>$limit)return ['complete'=>false,'reason'=>'metadata_limit'];
        $counts=['metadata'=>count($ids),'files'=>0,'matched'=>0,'missing'=>0,'orphan'=>0,'temporary'=>0,'unexpected'=>0,'verified'=>0,'pending'=>0,'failed'=>0,'usesKey'=>0];$seen=[];
        self::directory($this->root);
        $hash=hash('sha256',$applicationId);$parent=$this->root.'/'.substr($hash,0,2);$dir=$parent.'/'.$hash;
        if(self::directory($parent,true)&&self::directory($dir,true)){
            $entries=0;
            foreach(new \FilesystemIterator($dir,\FilesystemIterator::SKIP_DOTS) as $entry){
                if(++$entries>$limit)return ['complete'=>false,'reason'=>'filesystem_limit'];
                $name=$entry->getFilename();
                if($entry->isLink()||!$entry->isFile()){$counts['unexpected']++;continue;}
                if(preg_match('/\A\.tmp-[a-f0-9]{32}\z/D',$name)){$counts['temporary']++;continue;}
                if(!preg_match('/\A[a-f0-9]{64}\.json\z/D',$name)){$counts['unexpected']++;continue;}
                $counts['files']++;
                if(isset($expected[$name])){$seen[$name]=true;$counts['matched']++;}else $counts['orphan']++;
            }
        }
        foreach($expected as $name=>$objectId){
            if(!isset($seen[$name])){$counts['missing']++;continue;}
            $gate();$value=($this->inspect)(['objectId'=>$objectId,'keyId'=>$keyId,'actor'=>$actor]);
            if(is_array($value)&&($value['verified']??null)===true&&is_bool($value['usesKey']??null)&&in_array($value['status']??null,['verified','pending'],true)){
                $counts['verified']++;if($value['status']==='pending')$counts['pending']++;if($value['usesKey'])$counts['usesKey']++;
            }else $counts['failed']++;
        }
        $gate();
        return ['complete'=>true,'counts'=>$counts,'clean'=>$counts['missing']+$counts['orphan']+$counts['temporary']+$counts['unexpected']+$counts['pending']+$counts['failed']===0,'retirementAuthorized'=>false];
    }
}
