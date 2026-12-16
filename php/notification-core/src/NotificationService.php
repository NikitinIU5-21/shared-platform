<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;

final class NotificationService
{
    private const CHANNELS=['email','phone','telegram','max'];
    private \Closure $clock;
    private array $routes;
    public function __construct(private string $applicationName,array $transports,private string $locale='ru',?\Closure $clock=null)
    {
        self::text($applicationName,100);
        if(!in_array($locale,['ru','en'],true))throw new \InvalidArgumentException('Invalid locale');
        foreach($transports as $channel=>$send){
            if(!in_array($channel,self::CHANNELS,true)||!$send instanceof \Closure)throw new \InvalidArgumentException('Invalid transport');
        }
        $this->routes=$transports;
        $this->clock=$clock??static fn():int=>time();
    }
    private static function text(mixed $v,int $max,bool $multiline=false):string
    {
        if(!is_string($v)||trim($v)===''||strlen($v)>$max||!preg_match('//u',$v)||
            preg_match($multiline?'/[\x00-\x09\x0b-\x1f\x7f]/':'/[\x00-\x1f\x7f]/',$v))
            throw new \InvalidArgumentException('Invalid notification text');
        return $v;
    }
    private static function destination(string $channel,mixed $v):string
    {
        $v=self::text($v,254);
        if($channel==='email'&&(!preg_match('/\A[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+\z/D',$v)||substr_count($v,'@')!==1))
            throw new \InvalidArgumentException('Invalid email destination');
        if($channel==='phone'&&!preg_match('/\A\+[1-9][0-9]{7,14}\z/D',$v))throw new \InvalidArgumentException('Invalid phone destination');
        if(in_array($channel,['telegram','max'],true)&&!preg_match('/\A[A-Za-z0-9_-]{1,128}\z/D',$v))
            throw new \InvalidArgumentException('Invalid messenger destination');
        return $v;
    }
    private static function resetUrl(mixed $value):string
    {
        if(!is_string($value)||strlen($value)>2048||preg_match('/[\x00-\x20\x7f]/',$value))throw new \InvalidArgumentException('Invalid password reset URL');
        $parts=parse_url($value);
        if(!is_array($parts)||strtolower($parts['scheme']??'')!=='https'||empty($parts['host'])||
            isset($parts['user'])||isset($parts['pass'])||isset($parts['fragment']))throw new \InvalidArgumentException('Invalid password reset URL');
        return $value;
    }
    private function render(string $kind,array $data):array
    {
        $app=$this->applicationName;$ru=$this->locale==='ru';
        if($kind==='contact_verification'){
            $code=$data['code']??null;$expires=$data['expiresAt']??null;$now=($this->clock)();
            if(!is_string($code)||!preg_match('/\A[0-9]{6}\z/D',$code)||!is_int($now)||!is_int($expires)||$expires<=$now||$expires-$now>600)
                throw new \InvalidArgumentException('Invalid verification message');
            return ['subject'=>$ru?$app.': код подтверждения':$app.': verification code',
                'body'=>$ru?$app.': код '.$code.'. Действует не более 10 минут. Никому не сообщайте код.':$app.': code '.$code.'. Valid for up to 10 minutes. Do not share it.'];
        }
        if($kind==='password_changed')return ['subject'=>$ru?$app.': пароль изменён':$app.': password changed',
            'body'=>$ru?'Пароль вашей учётной записи в '.$app.' был изменён. Если это сделали не вы, обратитесь в службу поддержки приложения.':'Your '.$app.' account password was changed. If this was not you, contact application support.'];
        if($kind==='password_reset'){
            $url=self::resetUrl($data['resetUrl']??null);$expires=$data['expiresAt']??null;$now=($this->clock)();
            if(!is_int($now)||!is_int($expires)||$expires<=$now||$expires-$now>3600)throw new \InvalidArgumentException('Invalid password reset message');
            return ['subject'=>$ru?$app.': восстановление доступа':$app.': password reset',
                'body'=>$ru?'Для смены пароля перейдите по ссылке: '.$url.'. Если вы не запрашивали восстановление, проигнорируйте это сообщение. Ссылка действует ограниченное время.':'To reset your password, open: '.$url.'. If you did not request this, ignore this message. The link expires soon.'];
        }
        if(in_array($kind,['reminder','system'],true))return ['subject'=>$app.': '.self::text($data['title']??null,140),
            'body'=>self::text($data['body']??null,1000,true)];
        throw new \InvalidArgumentException('Unknown notification kind');
    }
    public function prepare(array $input):array
    {
        $channel=$input['channel']??null;$kind=$input['kind']??null;
        if(!in_array($channel,self::CHANNELS,true)||!is_string($kind))throw new \InvalidArgumentException('Invalid notification request');
        $to=self::destination($channel,$input['to']??null);
        if(in_array($kind,['contact_verification','password_reset'],true)&&!in_array($channel,['email','phone'],true))throw new \InvalidArgumentException('Unsupported verification channel');
        $message=$this->render($kind,$input['data']??[]);
        return ['channel'=>$channel,'destination'=>$to,'subject'=>$message['subject'],'body'=>$message['body'],'kind'=>$kind];
    }
    public function send(array $input):array
    {
        $message=$this->prepare($input);$channel=$message['channel'];
        if(!isset($this->routes[$channel]))return ['accepted'=>false,'reason'=>'channel_disabled'];
        try{$ok=($this->routes[$channel])($message);}
        catch(\Throwable){$ok=false;}
        return $ok===true?['accepted'=>true]:['accepted'=>false,'reason'=>'delivery_failed'];
    }
    public function deliverContactVerification(array $message):bool
    {
        return $this->send(['channel'=>$message['channel']??null,'to'=>$message['destination']??null,'kind'=>'contact_verification',
            'data'=>['code'=>$message['code']??null,'expiresAt'=>$message['expiresAt']??null]])['accepted'];
    }
    public function deliverPasswordReset(array $message):bool
    {
        return $this->send(['channel'=>$message['channel']??null,'to'=>$message['destination']??null,'kind'=>'password_reset',
            'data'=>['resetUrl'=>$message['resetUrl']??null,'expiresAt'=>$message['expiresAt']??null]])['accepted'];
    }
}
