<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class ExportArchive
{
    private const EXT=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp'];
    public function __construct(private string $applicationId,private ExportArchiveStore $store,private KeyProvider $keys,private \Closure $authorize,private array $providers,private int $maxBytes=8388608,private int $maxEntries=100,private int $ttlSeconds=3600)
    {
        if(!AccountLifecycle::validId($applicationId)||$maxBytes<4096||$maxBytes>8388608||$maxEntries<1||$maxEntries>100||$ttlSeconds<60||$ttlSeconds>86400||count($providers)<1||count($providers)>20)throw new \InvalidArgumentException('Invalid export archive configuration');
        foreach($providers as $k=>$v)if(!is_string($k)||!preg_match('/\A[a-z0-9][a-z0-9_-]{0,31}\z/D',$k)||!$v instanceof \Closure)throw new \InvalidArgumentException('Invalid export providers');
    }
    private static function path(mixed $v):bool
    {
        if(!is_string($v)||strlen($v)>100)return false;
        foreach(explode('/',$v) as $p)if(!preg_match('/\A[A-Za-z0-9][A-Za-z0-9_.-]*\z/D',$p))return false;
        return true;
    }
    private static function padded(int $n):int{return intdiv($n+511,512)*512;}
    private static function tarEntry(string $name,string $bytes):string
    {
        $h=str_repeat("\0",512);
        $put=static function(string $v,int $o)use(&$h):void{$h=substr_replace($h,$v,$o,strlen($v));};
        $oct=static fn(int $v,int $n):string=>str_pad(decoct($v),$n-1,'0',STR_PAD_LEFT)."\0";
        $put($name,0);$put($oct(384,8),100);$put($oct(0,8),108);$put($oct(0,8),116);$put($oct(strlen($bytes),12),124);$put($oct(0,12),136);
        $put(str_repeat(' ',8),148);$put('0',156);$put("ustar\0",257);$put('00',263);
        $put(str_pad(decoct(array_sum(unpack('C*',$h))),6,'0',STR_PAD_LEFT)."\0 ",148);
        return $h.$bytes.str_repeat("\0",self::padded(strlen($bytes))-strlen($bytes));
    }
    public static function jsonEntry(string $name,mixed $value):array{return ['name'=>$name,'bytes'=>json_encode($value,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)];}
    public static function ownedMedia(ExportArchiveStore $store,\Closure $readMedia):\Closure
    {
        return static function(array $c)use($store,$readMedia):array{
            $rows=$store->listOwnedMedia(['applicationId'=>$c['applicationId'],'subjectId'=>$c['subjectId'],'limit'=>$c['remainingEntries']+1]);
            if(count($rows)>$c['remainingEntries'])throw new \RuntimeException('Export entry limit exceeded');
            $total=0;$entries=[];
            foreach($rows as $r){
                if(!AccountCleanup::validObjectId($r['objectId']??null)||!isset(self::EXT[$r['mimeType']??''])||!is_int($r['sizeBytes']??null)||$r['sizeBytes']<1)throw new \RuntimeException('Invalid media metadata');
                $total+=512+self::padded($r['sizeBytes']);if($total>$c['remainingBytes'])throw new \RuntimeException('Export size limit exceeded');
            }
            foreach($rows as $r){
                $m=$readMedia($c['subjectId'],$r['objectId']);
                if(($m['objectId']??null)!==$r['objectId']||($m['mimeType']??null)!==$r['mimeType']||!is_string($m['bytes']??null)||strlen($m['bytes'])!==$r['sizeBytes'])throw new \RuntimeException('Media export unavailable');
                $entries[]=['name'=>$r['objectId'].'.'.self::EXT[$r['mimeType']],'bytes'=>$m['bytes']];
            }
            return $entries;
        };
    }
    private function allowed(string $action,?string $subjectId,mixed $context,?string $archiveId=null):void
    {
        if($action!=='archive_prune'&&!AccountLifecycle::validId($subjectId))throw new \InvalidArgumentException('Invalid export subject');
        if(($this->authorize)(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'archiveId'=>$archiveId,'action'=>$action,'context'=>$context])!==true)throw new \RuntimeException('Export archive forbidden');
    }
    private function aad(string $subjectId,string $archiveId):array{return ['applicationId'=>$this->applicationId,'ownerId'=>$subjectId,'objectId'=>'export:'.$archiveId];}
    public function create(string $subjectId,mixed $context):array
    {
        $this->allowed('archive_create',$subjectId,$context);
        $entries=[];$names=[];$size=1024;
        foreach($this->providers as $namespace=>$provide){
            $result=$provide(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'context'=>$context,'remainingBytes'=>$this->maxBytes-$size,'remainingEntries'=>$this->maxEntries-count($entries)]);
            if(!is_array($result)||count($result)>$this->maxEntries-count($entries))throw new \RuntimeException('Export entry limit exceeded');
            foreach($result as $e){
                if(!is_array($e)||!self::path($e['name']??null)||!is_string($e['bytes']??null))throw new \RuntimeException('Invalid export entry');
                $name=$namespace.'/'.$e['name'];if(!self::path($name)||isset($names[strtolower($name)]))throw new \RuntimeException('Invalid export entry');
                $size+=512+self::padded(strlen($e['bytes']));if($size>$this->maxBytes)throw new \RuntimeException('Export size limit exceeded');
                $names[strtolower($name)]=true;$entries[]=['name'=>$name,'bytes'=>$e['bytes']];
            }
        }
        $manifest=self::jsonEntry('manifest.json',['schemaVersion'=>1,'format'=>'tar','entries'=>array_map(static fn($e)=>['path'=>$e['name'],'sizeBytes'=>strlen($e['bytes']),'sha256'=>hash('sha256',$e['bytes'])],$entries)]);
        $size+=512+self::padded(strlen($manifest['bytes']));if($size>$this->maxBytes)throw new \RuntimeException('Export size limit exceeded');
        $bytes=self::tarEntry($manifest['name'],$manifest['bytes']);foreach($entries as $e)$bytes.=self::tarEntry($e['name'],$e['bytes']);$bytes.=str_repeat("\0",1024);
        $archiveId=bin2hex(random_bytes(32));$active=$this->keys->activeKey();
        try{$envelope=Envelope::encrypt($bytes,$active['key'],$active['keyId'],$this->aad($subjectId,$archiveId));}finally{unset($active,$bytes,$entries,$result,$e);}
        $this->allowed('archive_create',$subjectId,$context);
        return $this->store->create(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'archiveId'=>$archiveId,'envelope'=>$envelope,'sizeBytes'=>$size,'ttlSeconds'=>$this->ttlSeconds]);
    }
    public function download(string $subjectId,string $archiveId,mixed $context):?array
    {
        if(!AccountLifecycle::validRequest($archiveId))throw new \InvalidArgumentException('Invalid archive ID');
        $this->allowed('archive_download',$subjectId,$context,$archiveId);
        $r=$this->store->read(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'archiveId'=>$archiveId]);if($r===null)return null;
        $key=$this->keys->getKey($r['envelope']['keyId']);
        try{$bytes=Envelope::decrypt($r['envelope'],$key,$r['envelope']['keyId'],$this->aad($subjectId,$archiveId));}finally{unset($key);}
        if(strlen($bytes)!==$r['sizeBytes']||strlen($bytes)>8388608)throw new \RuntimeException('Invalid archive size');
        return ['archiveId'=>$archiveId,'filename'=>'personal-data.tar','mimeType'=>'application/x-tar','bytes'=>$bytes,'expiresAt'=>$r['expiresAt']];
    }
    public function prune(mixed $context,int $limit=100):int
    {
        if($limit<1||$limit>1000)throw new \InvalidArgumentException('Invalid archive cleanup limit');
        $this->allowed('archive_prune',null,$context);
        return $this->store->prune(['applicationId'=>$this->applicationId,'limit'=>$limit]);
    }
}
