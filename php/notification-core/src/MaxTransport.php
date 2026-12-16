<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class MaxTransport
{
    private static function printable(mixed $v,int $min=8,int $max=1024):bool{return is_string($v)&&strlen($v)>=$min&&strlen($v)<=$max&&preg_match('/\A[\x21-\x7e]+\z/D',$v)===1;}
    private static function user(mixed $v):bool{return is_string($v)&&preg_match('/\A[1-9][0-9]{0,15}\z/D',$v)===1&&$v<=4503599627370495;}
    private static function plain(mixed $v,int $max,bool $multi=false):bool{return is_string($v)&&trim($v)!==''&&strlen($v)<=$max&&preg_match('//u',$v)===1&&!preg_match($multi?'/[\x00-\x09\x0b-\x1f\x7f]/':'/[\x00-\x1f\x7f]/',$v);}
    private static function post(string $url,string $token,string $json,int $timeout):?array
    {
        if(!extension_loaded('curl'))return null;
        $ch=curl_init($url);if($ch===false)return null;$body='';
        try{
            curl_setopt_array($ch,[CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>$json,CURLOPT_HTTPHEADER=>['Authorization: '.$token,'Content-Type: application/json','Accept: application/json'],
                CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,
                CURLOPT_CONNECTTIMEOUT_MS=>$timeout,CURLOPT_TIMEOUT_MS=>$timeout,CURLOPT_VERBOSE=>false,
                CURLOPT_WRITEFUNCTION=>static function($ch,string $chunk)use(&$body):int{if(strlen($body)+strlen($chunk)>32768)return 0;$body.=$chunk;return strlen($chunk);}]);
            if(curl_exec($ch)!==true||curl_getinfo($ch,CURLINFO_RESPONSE_CODE)!==200)return null;
            $r=json_decode($body,true,16,JSON_THROW_ON_ERROR);return is_array($r)?$r:null;
        }finally{curl_close($ch);}
    }
    private static function send(string $token,int $timeout,string $user,string $body,?\Closure $http):bool
    {
        if(!self::user($user)||!self::plain($body,4000,true))return false;
        $url='https://platform-api2.max.ru/messages?user_id='.rawurlencode($user).'&disable_link_preview=true';
        try{
            $r=$http? $http($url,$token,json_encode(['text'=>$body],JSON_THROW_ON_ERROR),$timeout):self::post($url,$token,json_encode(['text'=>$body],JSON_THROW_ON_ERROR),$timeout);
            return is_array($r)&&is_string($r['message']['body']['mid']??null)&&$r['message']['body']['mid']!==''&&
                ($r['message']['recipient']['chat_type']??null)==='dialog'&&(string)($r['message']['recipient']['user_id']??'')===$user;
        }catch(\Throwable){return false;}
    }
    public static function create(string $accessToken,int $timeoutMs=5000,?\Closure $http=null):\Closure
    {
        if(!self::printable($accessToken)||$timeoutMs<1000||$timeoutMs>15000)throw new \InvalidArgumentException('Invalid MAX configuration');
        return static function(array $m)use($accessToken,$timeoutMs,$http):bool{
            if(($m['channel']??null)!=='max'||!self::plain($m['subject']??null,256)||!self::plain($m['body']??null,4096,true)||
                !in_array($m['kind']??null,['password_changed','reminder','system'],true))return false;
            $body=$m['subject']."\n\n".$m['body'];
            if(preg_match_all('/./us',$body)>4000)return false;
            return self::send($accessToken,$timeoutMs,$m['destination']??'', $body,$http);
        };
    }
    /** Queue-safe transport that rechecks the application-owned MAX binding before every send. */
    public static function boundCreate(string $accessToken,\Closure $isDestinationActive,int $timeoutMs=5000,?\Closure $http=null):\Closure
    {
        $send=self::create($accessToken,$timeoutMs,$http);
        return static function(array $m)use($send,$isDestinationActive):bool{
            $destination=$m['destination']??null;
            if(($m['channel']??null)!=='max'||!self::user($destination))return false;
            try{if($isDestinationActive($destination)!==true)return false;}catch(\Throwable){return false;}
            return $send($m);
        };
    }
    /** Internal enrollment-only sender. */
    public static function linkCodeSender(string $accessToken,int $timeoutMs=5000,?\Closure $http=null):\Closure
    {
        if(!self::printable($accessToken)||$timeoutMs<1000||$timeoutMs>15000)throw new \InvalidArgumentException('Invalid MAX configuration');
        return static function(array $m)use($accessToken,$timeoutMs,$http):bool{
            if(!self::user($m['userId']??null)||!is_string($m['code']??null)||!preg_match('/\A[0-9]{6}\z/D',$m['code']))return false;
            return self::send($accessToken,$timeoutMs,$m['userId'],'Код подтверждения привязки MAX: '.$m['code'].'. Действует 10 минут. Никому не сообщайте код.',$http);
        };
    }
    public static function webhookVerifier(string $secret):\Closure
    {
        if(!preg_match('/\A[A-Za-z0-9_-]{32,256}\z/D',$secret))throw new \InvalidArgumentException('Invalid MAX webhook secret');
        return static function(mixed $provided)use($secret):bool{return is_string($provided)&&hash_equals($secret,$provided);};
    }
}
