<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Offline-provisioned raw 32-byte keys. No mutation or listing.
final class FileSecretResolver
{
    private array $scope;
    private int $uid;
    public function __construct(private string $rootDir,array $scope){
        $this->scope=KeyLifecycle::scope($scope);
        if($rootDir===''||$rootDir==='/'||$rootDir[0]!=='/'||!function_exists('posix_geteuid'))throw new \InvalidArgumentException('Invalid private secret directory');
        $this->uid=posix_geteuid();$this->checkRoot();
    }
    private function checkRoot():void{
        clearstatcache(true,$this->rootDir);$s=@lstat($this->rootDir);
        if($s===false||($s['mode']&0170000)!==0040000||$s['uid']!==$this->uid||($s['mode']&0077)!==0||realpath($this->rootDir)!==$this->rootDir)throw new \RuntimeException('Unsafe secret directory');
    }
    private function validFile(array|false $s):bool{
        return $s!==false&&($s['mode']&0170000)===0100000&&($s['mode']&07777)===0400&&$s['uid']===$this->uid&&$s['nlink']===1&&$s['size']===32;
    }
    public function resolve(array $input):string{
        $handle=null;
        try{
            $c=KeyLifecycle::scope($input);$keyId=$input['keyId']??null;
            if($c!==$this->scope||!is_string($keyId)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$keyId))throw new \RuntimeException('Invalid secret scope');
            $this->checkRoot();
            $name=hash('sha256',json_encode([$c['applicationId'],$c['environment'],$c['purpose'],$keyId],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES)).'.key';
            $path=$this->rootDir.'/'.$name;clearstatcache(true,$path);$before=@lstat($path);
            if(!$this->validFile($before))throw new \RuntimeException('Unsafe secret file');
            $handle=@fopen($path,'rb');if($handle===false)throw new \RuntimeException('Secret unavailable');
            $stat=fstat($handle);
            if(!$this->validFile($stat)||$stat['dev']!==$before['dev']||$stat['ino']!==$before['ino'])throw new \RuntimeException('Unsafe secret file');
            $key=stream_get_contents($handle,33);$after=fstat($handle);
            if(!is_string($key)||strlen($key)!==32||!$this->validFile($after)||$after['mtime']!==$stat['mtime']||$after['ctime']!==$stat['ctime'])throw new \RuntimeException('Invalid secret file');
            $this->checkRoot();return $key;
        }catch(\Throwable){throw new \RuntimeException('Encryption key unavailable');}
        finally{if(is_resource($handle))fclose($handle);}
    }
}
