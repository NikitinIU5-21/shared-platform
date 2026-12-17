<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class ReceiverBackupStorage implements BackupStorage
{
    private string $origin;
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    public function __construct(string $origin,private string $token,private string $applicationId,private string $environment,private int $timeoutMs=15000){
        if(!extension_loaded('curl'))throw new \RuntimeException('Receiver client requires ext-curl');
        if(!preg_match('#\Ahttps?://[A-Za-z0-9.-]+(?::[0-9]{1,5})?/?\z#D',$origin)||!self::hex($token)||!self::id($applicationId,256)||!self::id($environment,128)||$timeoutMs<1000||$timeoutMs>120000)throw new \InvalidArgumentException('Invalid receiver client configuration');
        $url=parse_url($origin);
        if(!is_array($url)||!isset($url['host'],$url['scheme'])||($url['port']??1)<1||($url['port']??1)>65535||($url['scheme']!=='https'&&!($url['scheme']==='http'&&$url['host']==='127.0.0.1')))throw new \InvalidArgumentException('Secure receiver transport required');
        $this->origin=rtrim($origin,'/');
    }
    private function path(array $v):string{
        if(($v['applicationId']??null)!==$this->applicationId||($v['environment']??null)!==$this->environment||!self::hex($v['backupId']??null)||!self::hex($v['objectId']??null)||!is_int($v['size']??null)||$v['size']<1||$v['size']>BackupStorageRouter::MAX_CHUNK_BYTES)throw new \InvalidArgumentException('Invalid receiver location');
        return '/v1/chunks/'.$v['backupId'].'/'.$v['objectId'].'/'.$v['size'];
    }
    private function send(string $path,string $method,int $size,?string $bytes=null):array{
        $expected=$method==='PUT'?0:$size;$out='';$headers=['Authorization: Bearer '.$this->token,'Accept-Encoding: identity','Connection: close','Expect:'];
        if($method==='PUT'){$headers[]='Content-Type: application/octet-stream';$headers[]='Content-Length: '.$size;}
        $ch=curl_init($this->origin.$path);if($ch===false)throw new \RuntimeException('Backup receiver unavailable');
        $encoding=false;
        try{
            $opts=[CURLOPT_CUSTOMREQUEST=>$method,CURLOPT_HTTPHEADER=>$headers,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_MAXREDIRS=>0,CURLOPT_PROXY=>'',CURLOPT_PROTOCOLS=>CURLPROTO_HTTP|CURLPROTO_HTTPS,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_CONNECTTIMEOUT_MS=>$this->timeoutMs,CURLOPT_TIMEOUT_MS=>$this->timeoutMs,CURLOPT_NOSIGNAL=>true,
                CURLOPT_HEADERFUNCTION=>function($ch,$line)use(&$encoding){if(str_starts_with(strtolower($line),'content-encoding:'))$encoding=true;return strlen($line);},
                CURLOPT_WRITEFUNCTION=>function($ch,$part)use(&$out,$expected){if(strlen($part)>$expected-strlen($out))return 0;$out.=$part;return strlen($part);}];
            if($method==='PUT')$opts[CURLOPT_POSTFIELDS]=$bytes;
            if(!curl_setopt_array($ch,$opts)||curl_exec($ch)!==true)throw new \RuntimeException('Backup receiver unavailable');
            $status=(int)curl_getinfo($ch,CURLINFO_RESPONSE_CODE);
            if($encoding||strlen($out)!==$expected||!in_array($status,$method==='PUT'?[200,201]:[200],true))throw new \RuntimeException('Backup receiver unavailable');
            return [$status,$out];
        }finally{curl_close($ch);}
    }
    public function put(array $location,string $bytes):string{
        $path=$this->path($location);
        if(strlen($bytes)!==$location['size']||hash('sha256',$bytes)!==$location['objectId'])throw new \InvalidArgumentException('Invalid backup bytes');
        [$status]=$this->send($path,'PUT',$location['size'],$bytes);return $status===201?'stored':'exists';
    }
    public function get(array $location,int $maxBytes):string{
        $path=$this->path($location);
        if($maxBytes<$location['size']||$maxBytes>BackupStorageRouter::MAX_CHUNK_BYTES)throw new \InvalidArgumentException('Invalid backup read bound');
        [,$bytes]=$this->send($path,'GET',$location['size']);
        if(hash('sha256',$bytes)!==$location['objectId'])throw new \RuntimeException('Backup receiver unavailable');
        return $bytes;
    }
}
