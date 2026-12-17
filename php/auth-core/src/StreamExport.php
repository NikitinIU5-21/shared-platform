<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class StreamExport
{
    private const CHUNK=1048576;
    private const MAX=268435456;
    public function __construct(private string $applicationId,private StreamExportStore $store,private KeyProvider $keys,private \Closure $authorize,private array $providers,private int $maxBytes=self::MAX,private int $maxEntries=1000,private int $ttlSeconds=3600)
    {
        if(!AccountLifecycle::validId($applicationId)||$maxBytes<4096||$maxBytes>self::MAX||$maxEntries<1||$maxEntries>1000||$ttlSeconds<60||$ttlSeconds>86400||count($providers)<1||count($providers)>20)throw new \InvalidArgumentException('Invalid stream export configuration');
        foreach($providers as $k=>$v)if(!is_string($k)||!preg_match('/\A[a-z0-9][a-z0-9_-]{0,31}\z/D',$k)||!$v instanceof \Closure)throw new \InvalidArgumentException('Invalid export providers');
    }
    private static function path(mixed $v):bool
    {
        if(!is_string($v)||strlen($v)>100)return false;
        foreach(explode('/',$v) as $p)if(!preg_match('/\A[A-Za-z0-9][A-Za-z0-9_.-]*\z/D',$p))return false;
        return true;
    }
    private static function header(string $name,int $size):string
    {
        $h=str_repeat("\0",512);
        $put=static function(string $v,int $o)use(&$h):void{$h=substr_replace($h,$v,$o,strlen($v));};
        $oct=static fn(int $v,int $n):string=>str_pad(decoct($v),$n-1,'0',STR_PAD_LEFT)."\0";
        $put($name,0);$put($oct(384,8),100);$put($oct(0,8),108);$put($oct(0,8),116);$put($oct($size,12),124);$put($oct(0,12),136);
        $put(str_repeat(' ',8),148);$put('0',156);$put("ustar\0",257);$put('00',263);$put(str_pad(decoct(array_sum(unpack('C*',$h))),6,'0',STR_PAD_LEFT)."\0 ",148);return $h;
    }
    public static function ownedMedia(StreamExportStore $store,\Closure $reader):\Closure
    {
        return static function(array $c)use($store,$reader):\Generator{
            $after='';$ext=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp'];
            while(true){
                $rows=$store->listMediaPage(['applicationId'=>$c['applicationId'],'subjectId'=>$c['subjectId'],'after'=>$after]);
                if(count($rows)>50)throw new \RuntimeException('Invalid media page');if(!$rows)return;
                foreach($rows as $r){
                    if(!AccountCleanup::validObjectId($r['objectId']??null)||strcmp($r['objectId'],$after)<=0||!isset($ext[$r['mimeType']??''])||!is_int($r['sizeBytes']??null)||$r['sizeBytes']<1||$r['sizeBytes']>10*self::CHUNK)throw new \RuntimeException('Invalid media row');
                    $m=$reader($c['subjectId'],$r['objectId']);
                    if(($m['objectId']??null)!==$r['objectId']||($m['mimeType']??null)!==$r['mimeType']||!is_string($m['bytes']??null)||strlen($m['bytes'])!==$r['sizeBytes'])throw new \RuntimeException('Media export unavailable');
                    $after=$r['objectId'];yield ['name'=>$after.'.'.$ext[$r['mimeType']],'bytes'=>$m['bytes']];
                }
            }
        };
    }
    private function allow(string $action,array $c,mixed $context):void
    {
        if(($this->authorize)($c+['action'=>$action,'context'=>$context])!==true)throw new \RuntimeException('Stream export forbidden');
    }
    private function aad(array $c,string $suffix):array{return ['applicationId'=>$this->applicationId,'ownerId'=>$c['subjectId'],'objectId'=>'stream-export:'.$c['archiveId'].':'.$suffix];}
    private function seal(string $bytes,array $c,string $suffix):array
    {
        $a=$this->keys->activeKey();try{return Envelope::encrypt($bytes,$a['key'],$a['keyId'],$this->aad($c,$suffix));}finally{unset($a);}
    }
    private function open(array $e,array $c,string $suffix):string
    {
        $k=$this->keys->getKey($e['keyId']);try{return Envelope::decrypt($e,$k,$e['keyId'],$this->aad($c,$suffix));}finally{unset($k);}
    }
    public function create(string $subjectId,mixed $context):array
    {
        if(!AccountLifecycle::validId($subjectId))throw new \InvalidArgumentException('Invalid subject');
        $c=['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'archiveId'=>bin2hex(random_bytes(32))];$this->allow('stream_create',$c,$context);
        if(!$this->store->begin($c+['ttlSeconds'=>$this->ttlSeconds]))throw new \RuntimeException('Stream export unavailable');
        $total=0;$index=0;$buf='';$digest=hash_init('sha256');$entries=[];$names=[];
        $flush=function()use(&$buf,&$index,$c,$context):void{
            if($buf==='')return;$this->allow('stream_create',$c,$context);
            if(!$this->store->append($c+['index'=>$index,'sizeBytes'=>strlen($buf),'envelope'=>$this->seal($buf,$c,'chunk:'.$index)]))throw new \RuntimeException('Stream append failed');
            $index++;$buf='';
        };
        $write=function(string $bytes)use(&$total,&$buf,$digest,$flush):void{
            $len=strlen($bytes);if($total+$len>$this->maxBytes)throw new \RuntimeException('Stream export size limit exceeded');
            hash_update($digest,$bytes);$total+=$len;
            for($off=0;$off<$len;){$n=min(self::CHUNK-strlen($buf),$len-$off);$buf.=substr($bytes,$off,$n);$off+=$n;if(strlen($buf)===self::CHUNK)$flush();}
        };
        $entry=static function(string $name,string $bytes)use($write):void{$write(self::header($name,strlen($bytes)));$write($bytes);$write(str_repeat("\0",(512-strlen($bytes)%512)%512));};
        foreach($this->providers as $namespace=>$provide){
            $result=$provide($c+['context'=>$context]);if(!is_iterable($result))throw new \RuntimeException('Invalid stream provider');
            foreach($result as $e){
                if(!is_array($e)||!self::path($e['name']??null)||!is_string($e['bytes']??null)||strlen($e['bytes'])>10*self::CHUNK)throw new \RuntimeException('Invalid stream export entry');
                $name=$namespace.'/'.$e['name'];if(!self::path($name)||isset($names[strtolower($name)]))throw new \RuntimeException('Invalid stream export entry');
                if(count($entries)>=$this->maxEntries)throw new \RuntimeException('Stream export entry limit exceeded');
                $names[strtolower($name)]=true;$entries[]=['path'=>$name,'sizeBytes'=>strlen($e['bytes']),'sha256'=>hash('sha256',$e['bytes'])];$entry($name,$e['bytes']);
            }
        }
        $entry('manifest.json',json_encode(['schemaVersion'=>1,'format'=>'tar','entries'=>$entries],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));$write(str_repeat("\0",1024));$flush();
        $d=['schemaVersion'=>1,'chunkCount'=>$index,'sizeBytes'=>$total,'sha256'=>hash_final($digest)];
        $this->allow('stream_create',$c,$context);
        return $this->store->finish($c+$d+['seal'=>$this->seal(json_encode($d,JSON_THROW_ON_ERROR),$c,'seal')]);
    }
    public function download(string $subjectId,string $archiveId,mixed $context):?array
    {
        if(!AccountLifecycle::validId($subjectId)||!AccountLifecycle::validRequest($archiveId))throw new \InvalidArgumentException('Invalid archive scope');
        $c=['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'archiveId'=>$archiveId];$this->allow('stream_download',$c,$context);
        $r=$this->store->read($c);if($r===null)return null;
        $d=json_decode($this->open($r['seal'],$c,'seal'),true,16,JSON_THROW_ON_ERROR);
        if(($d['schemaVersion']??null)!==1||!is_int($d['chunkCount']??null)||$d['chunkCount']<1||$d['chunkCount']>256||!is_int($d['sizeBytes']??null)||$d['sizeBytes']<1024||$d['sizeBytes']>self::MAX||intdiv($d['sizeBytes']+self::CHUNK-1,self::CHUNK)!==$d['chunkCount']||!AccountLifecycle::validRequest($d['sha256']??null)||$r['chunkCount']!==$d['chunkCount']||$r['sizeBytes']!==$d['sizeBytes'])throw new \RuntimeException('Invalid stream descriptor');
        $body=function()use($c,$d,$context):\Generator{
            $hash=hash_init('sha256');$total=0;
            for($index=0;$index<$d['chunkCount'];$index++){
                $this->allow('stream_download',$c,$context);$p=$this->store->readChunk($c+['index'=>$index]);if($p===null)throw new \RuntimeException('Stream chunk unavailable');
                $bytes=$this->open($p['envelope'],$c,'chunk:'.$index);$expected=min(self::CHUNK,$d['sizeBytes']-$total);
                if(strlen($bytes)!==$expected||$p['sizeBytes']!==$expected)throw new \RuntimeException('Invalid stream chunk size');
                hash_update($hash,$bytes);$total+=strlen($bytes);
                if($index===$d['chunkCount']-1&&($total!==$d['sizeBytes']||!hash_equals($d['sha256'],hash_final($hash))))throw new \RuntimeException('Stream integrity check failed');
                yield $bytes;
            }
        };
        return ['archiveId'=>$archiveId,'filename'=>'personal-data.tar','mimeType'=>'application/x-tar','sizeBytes'=>$d['sizeBytes'],'expiresAt'=>$r['expiresAt'],'body'=>$body()];
    }
    public function prune(mixed $context,int $limit=5):int
    {
        if($limit<1||$limit>10)throw new \InvalidArgumentException('Invalid prune limit');
        $this->allow('stream_prune',['applicationId'=>$this->applicationId,'subjectId'=>null],$context);return $this->store->prune(['applicationId'=>$this->applicationId,'limit'=>$limit]);
    }
}
