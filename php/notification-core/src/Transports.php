<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;

final class Transports
{
    private static function mailbox(mixed $v):bool
    {
        return is_string($v)&&strlen($v)<=254&&preg_match('~\A[A-Za-z0-9.!#$%&\'*+/=?^_{}|\x7e-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z~D',$v)===1;
    }
    private static function plain(mixed $v,int $max,bool $multi=false):bool
    {
        return is_string($v)&&trim($v)!==''&&strlen($v)<=$max&&preg_match('//u',$v)===1&&
            !preg_match($multi?'/[\x00-\x09\x0b-\x1f\x7f]/':'/[\x00-\x1f\x7f]/',$v);
    }
    private static function message(array $m,string $channel):bool
    {
        return ($m['channel']??null)===$channel&&self::plain($m['subject']??null,256)&&self::plain($m['body']??null,4096,true);
    }
    /** Factory must create a new PHPMailer instance per message. */
    public static function smtp(\Closure $factory,string $host,string $username,string $password,string $from,int $port=465):\Closure
    {
        if(strlen($host)>253||!preg_match('/\A[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z/D',$host)||
            !in_array($port,[465,587],true)||!self::plain($username,512)||!self::plain($password,1024)||!self::mailbox($from))
            throw new \InvalidArgumentException('Invalid SMTP configuration');
        return static function(array $m)use($factory,$host,$username,$password,$from,$port):bool{
            if(!self::message($m,'email')||!self::mailbox($m['destination']??null))return false;
            try{
                $mail=$factory();
                $mail->isSMTP();$mail->Host=$host;$mail->Port=$port;$mail->SMTPAuth=true;
                $mail->Username=$username;$mail->Password=$password;$mail->SMTPSecure=$port===465?'ssl':'tls';
                $mail->SMTPAutoTLS=true;$mail->SMTPDebug=0;$mail->Timeout=20;$mail->SMTPKeepAlive=false;
                $mail->SMTPOptions=['ssl'=>['verify_peer'=>true,'verify_peer_name'=>true,'allow_self_signed'=>false,'crypto_method'=>STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT|(defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')?STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT:0)]];
                $mail->CharSet='UTF-8';$mail->isHTML(false);
                if(!$mail->setFrom($from)||!$mail->addAddress($m['destination']))return false;
                $mail->Subject=$m['subject'];$mail->Body=$m['body'];
                return $mail->send()===true;
            }catch(\Throwable){return false;}
        };
    }
    private static function post(string $url,string $json,int $timeout):?array
    {
        if(!extension_loaded('curl'))return null;
        $ch=curl_init($url);if($ch===false)return null;
        $body='';
        try{
            curl_setopt_array($ch,[CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>$json,CURLOPT_HTTPHEADER=>['Content-Type: application/json','Accept: application/json'],
                CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,
                CURLOPT_CONNECTTIMEOUT_MS=>$timeout,CURLOPT_TIMEOUT_MS=>$timeout,CURLOPT_VERBOSE=>false,
                CURLOPT_WRITEFUNCTION=>static function($ch,string $chunk)use(&$body):int{
                    if(strlen($body)+strlen($chunk)>32768)return 0;$body.=$chunk;return strlen($chunk);
                }]);
            if(curl_exec($ch)!==true||curl_getinfo($ch,CURLINFO_RESPONSE_CODE)!==200)return null;
            $result=json_decode($body,true,16,JSON_THROW_ON_ERROR);
            return is_array($result)?$result:null;
        }finally{curl_close($ch);}
    }
    public static function telegram(string $botToken,int $timeoutMs=5000,?\Closure $http=null):\Closure
    {
        if(strlen($botToken)>256||!preg_match('/\A[0-9]{1,20}:[A-Za-z0-9_-]{20,200}\z/D',$botToken)||$timeoutMs<1000||$timeoutMs>15000)
            throw new \InvalidArgumentException('Invalid Telegram configuration');
        $url='https://api.telegram.org/bot'.$botToken.'/sendMessage';
        $post=$http??self::post(...);
        return static function(array $m)use($url,$timeoutMs,$post):bool{
            $id=$m['destination']??null;
            if(!self::message($m,'telegram')||!is_string($id)||!preg_match('/\A[1-9][0-9]{0,15}\z/D',$id)||$id>4503599627370495||
                !in_array($m['kind']??null,['password_changed','reminder','system'],true))return false;
            $text=$m['subject']."\n\n".$m['body'];
            if(preg_match_all('/./us',$text)>4096)return false;
            try{
                $r=$post($url,json_encode(['chat_id'=>(int)$id,'text'=>$text,'protect_content'=>true,'link_preview_options'=>['is_disabled'=>true]],JSON_THROW_ON_ERROR),$timeoutMs);
                return ($r['ok']??null)===true&&is_int($r['result']['message_id']??null)&&$r['result']['message_id']>0&&
                    ($r['result']['chat']['type']??null)==='private'&&(string)($r['result']['chat']['id']??'')===$id;
            }catch(\Throwable){return false;}
        };
    }

    /** Immediate authentication interaction, not a queued notification. */
    public static function telegramContactRequest(string $botToken,int $timeoutMs=5000,?\Closure $http=null):\Closure
    {
        if(strlen($botToken)>256||!preg_match('/\A[0-9]{1,20}:[A-Za-z0-9_-]{20,200}\z/D',$botToken)||$timeoutMs<1000||$timeoutMs>15000)
            throw new \InvalidArgumentException('Invalid Telegram configuration');
        $url='https://api.telegram.org/bot'.$botToken.'/sendMessage';$post=$http??self::post(...);
        return static function(string $id)use($url,$post,$timeoutMs):bool{
            if(!preg_match('/\A[1-9][0-9]{0,15}\z/D',$id)||$id>4503599627370495)return false;
            try{
                $r=$post($url,json_encode(['chat_id'=>(int)$id,'text'=>'Подтвердите свой номер телефона кнопкой ниже.','protect_content'=>true,
                    'reply_markup'=>['keyboard'=>[[['text'=>'Поделиться своим номером','request_contact'=>true]]],'resize_keyboard'=>true,'one_time_keyboard'=>true]],JSON_THROW_ON_ERROR),$timeoutMs);
                return ($r['ok']??null)===true&&is_int($r['result']['message_id']??null)&&$r['result']['message_id']>0&&
                    ($r['result']['chat']['type']??null)==='private'&&(string)($r['result']['chat']['id']??'')===$id;
            }catch(\Throwable){return false;}
        };
    }
}
