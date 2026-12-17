<?php
declare(strict_types=1);
namespace SharedPlatform\Media;

final class FilesystemMediaObjectStore implements MediaObjectStore
{
    private string $root;
    public function __construct(string $rootDir,private int $maxObjectBytes=15728640)
    {
        if($rootDir===''||$rootDir[0]!==DIRECTORY_SEPARATOR||$maxObjectBytes<1024||$maxObjectBytes>67108864)
            throw new \InvalidArgumentException('Invalid private media storage configuration');
        if(!is_dir($rootDir)&&!@mkdir($rootDir,0700,true)&&!is_dir($rootDir))
            throw new \RuntimeException('Unable to create private media root');
        if(is_link($rootDir)||!is_dir($rootDir))throw new \RuntimeException('Private media root must be a real directory');
        $real=realpath($rootDir);
        if($real===false)throw new \RuntimeException('Private media root is unavailable');
        $this->root=$real;
        if(!@chmod($this->root,0700))throw new \RuntimeException('Unable to protect private media root');
    }
    private static function validId(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    private static function validObjectId(string $v):bool
    {
        return preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;
    }
    private function directory(string $applicationId):string
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid application ID');
        $appHash=hash('sha256',$applicationId);
        $parent=$this->root.DIRECTORY_SEPARATOR.substr($appHash,0,2);
        $dir=$parent.DIRECTORY_SEPARATOR.$appHash;
        foreach([$parent,$dir] as $path){
            if(!is_dir($path)&&!@mkdir($path,0700,true)&&!is_dir($path))
                throw new \RuntimeException('Unable to create private media directory');
            if(is_link($path)||!is_dir($path)||realpath($path)!==$path)
                throw new \RuntimeException('Private media path is not a real directory');
            if(!@chmod($path,0700))throw new \RuntimeException('Unable to protect private media directory');
        }
        return $dir;
    }
    private function target(string $dir,string $objectId):string
    {
        if(!self::validObjectId($objectId))throw new \InvalidArgumentException('Invalid media object ID');
        return $dir.DIRECTORY_SEPARATOR.hash('sha256',$objectId).'.json';
    }
    private function validEnvelope(mixed $value):bool
    {
        if(!is_array($value)||count($value)!==5||array_diff(array_keys($value),['version','keyId','iv','tag','data'])||
            ($value['version']??null)!==1||!self::validId($value['keyId']??null)||strlen($value['keyId'])>128)return false;
        foreach(['iv'=>12,'tag'=>16] as $name=>$length){
            $encoded=$value[$name]??null;
            if(!is_string($encoded))return false;
            $decoded=base64_decode($encoded,true);
            if($decoded===false||strlen($decoded)!==$length||base64_encode($decoded)!==$encoded)return false;
        }
        $encoded=$value['data']??null;
        if(!is_string($encoded)||strlen($encoded)>4*(int)ceil($this->maxObjectBytes/3))return false;
        $decoded=base64_decode($encoded,true);
        return $decoded!==false&&strlen($decoded)>0&&strlen($decoded)<=$this->maxObjectBytes&&base64_encode($decoded)===$encoded;
    }
    public function put(string $applicationId,string $objectId,array $envelope):bool{return $this->write($applicationId,$objectId,$envelope,false);}
    public function replace(string $applicationId,string $objectId,array $envelope):bool{return $this->write($applicationId,$objectId,$envelope,true);}
    private function write(string $applicationId,string $objectId,array $envelope,bool $replace):bool
    {
        $dir=$this->directory($applicationId);$target=$this->target($dir,$objectId);
        if(!$this->validEnvelope($envelope))throw new \InvalidArgumentException('Invalid encrypted media envelope');
        $payload=json_encode($envelope,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);
        if(strlen($payload)>$this->maxObjectBytes)throw new \InvalidArgumentException('Encrypted media object is too large');
        $temporary=$dir.DIRECTORY_SEPARATOR.'.tmp-'.bin2hex(random_bytes(16));
        $handle=@fopen($temporary,'x+b');
        if($handle===false)throw new \RuntimeException('Unable to create private media object');
        try{
            if(!@chmod($temporary,0600))throw new \RuntimeException('Unable to protect private media object');
            $offset=0;$length=strlen($payload);
            while($offset<$length){
                $written=fwrite($handle,substr($payload,$offset));
                if($written===false||$written===0)throw new \RuntimeException('Unable to write private media object');
                $offset+=$written;
            }
            if(!fflush($handle))throw new \RuntimeException('Unable to flush private media object');
            if(function_exists('fsync')&&!fsync($handle))throw new \RuntimeException('Unable to sync private media object');
            fclose($handle);$handle=null;
            if($replace){
                clearstatcache(true,$target);
                if(is_link($target)||!is_file($target))throw new \RuntimeException('Invalid replacement target');
                if(!@rename($temporary,$target))throw new \RuntimeException('Unable to replace media object');
                $directory=@fopen($dir,'rb');if($directory===false)throw new \RuntimeException('Unable to open media directory');
                try{if(!function_exists('fsync')||!fsync($directory))throw new \RuntimeException('Unable to sync media directory');}finally{fclose($directory);}
                return true;
            }
            if(@link($temporary,$target))return true;
            if(file_exists($target)||is_link($target))return false;
            throw new \RuntimeException('Unable to commit private media object');
        }finally{
            if(is_resource($handle))fclose($handle);
            if(file_exists($temporary)||is_link($temporary))@unlink($temporary);
        }
    }
    public function get(string $applicationId,string $objectId):?array
    {
        $dir=$this->directory($applicationId);$target=$this->target($dir,$objectId);
        if(is_link($target))throw new \RuntimeException('Stored media object must not be a symlink');
        if(!file_exists($target))return null;
        $handle=@fopen($target,'rb');
        if($handle===false)throw new \RuntimeException('Unable to read private media object');
        try{
            $stat=fstat($handle);
            if(!$stat||($stat['mode']&0170000)!==0100000||$stat['size']<2||$stat['size']>$this->maxObjectBytes)
                throw new \RuntimeException('Stored media object is invalid');
            $payload=stream_get_contents($handle,$this->maxObjectBytes+1);
            if(!is_string($payload)||strlen($payload)>$this->maxObjectBytes)
                throw new \RuntimeException('Stored media object is invalid');
            try{$value=json_decode($payload,true,16,JSON_THROW_ON_ERROR);}
            catch(\Throwable){throw new \RuntimeException('Stored media envelope is invalid');}
            if(!$this->validEnvelope($value))throw new \RuntimeException('Stored media envelope is invalid');
            return $value;
        }finally{fclose($handle);}
    }
    public function delete(string $applicationId,string $objectId):bool
    {
        $dir=$this->directory($applicationId);$target=$this->target($dir,$objectId);
        if(!file_exists($target)&&!is_link($target))return true;
        if(!@unlink($target))throw new \RuntimeException('Unable to delete private media object');
        return true;
    }
}
