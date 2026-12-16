<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class MaxLink
{
    public function __construct(private MaxLinkStore $store,private string $applicationId,private string $botUsername,
        private int $botId,private string $webhookSecret,private string $codeKey)
    {
        if(!self::id($applicationId)||!preg_match('/\A[A-Za-z0-9_.-]{3,64}\z/D',$botUsername)||!self::numeric($botId)||
            !self::secret($webhookSecret)||strlen($codeKey)!==32)throw new \InvalidArgumentException('Invalid MAX bot configuration');
    }
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function secret(mixed $v):bool{return is_string($v)&&preg_match('/\A[A-Za-z0-9_-]{32,256}\z/D',$v)===1;}
    private static function numeric(mixed $v):bool{return is_int($v)&&$v>0&&$v<=4503599627370495;}
    private function scope():array{return ['applicationId'=>$this->applicationId,'botId'=>(string)$this->botId];}
    private function digest(string $attempt,string $code):string{return hash_hmac('sha256',implode("\0",['max-link-v1',$this->applicationId,(string)$this->botId,$attempt,$code]),$this->codeKey);}
    private static function trusted(array $c):bool{return ($c['sessionVerified']??null)===true&&($c['reauthenticated']??null)===true&&self::id($c['subjectId']??null)&&self::hex($c['sessionBinding']??null);}
    public function begin(array $context):array
    {
        if(!self::trusted($context))return ['issued'=>false];
        $token=bin2hex(random_bytes(32));$attempt=hash('sha256',$token);
        $r=$this->store->begin($this->scope()+['subjectId'=>$context['subjectId'],'sessionDigest'=>hash('sha256',$context['sessionBinding']),'attemptId'=>$attempt,'ttlSeconds'=>600]);
        if($r===null)return ['issued'=>false];
        if(!is_int($r['expiresAt']??null))throw new \RuntimeException('Invalid MAX link store result');
        return ['issued'=>true,'attemptId'=>$attempt,'url'=>'https://max.ru/'.$this->botUsername.'?start='.$token,'expiresAt'=>$r['expiresAt']];
    }
    public function claim(array $update,mixed $providedSecret):array
    {
        if(!self::secret($providedSecret)||!hash_equals($this->webhookSecret,$providedSecret))return ['claimed'=>false];
        $user=$update['user']??null;$id=$user['user_id']??null;
        if(($update['update_type']??null)!=='bot_started'||($update['is_channel']??false)===true||
            ($user['is_bot']??null)!==false||!self::numeric($id)||!self::hex($update['payload']??null))return ['claimed'=>false];
        $attempt=hash('sha256',$update['payload']);$code=str_pad((string)random_int(0,999999),6,'0',STR_PAD_LEFT);
        if(!$this->store->claim($this->scope()+['attemptId'=>$attempt,'userId'=>(string)$id,'codeDigest'=>$this->digest($attempt,$code)]))return ['claimed'=>false];
        return ['claimed'=>true,'userId'=>(string)$id,'code'=>$code];
    }
    public function stop(array $update,mixed $providedSecret):array
    {
        if(!self::secret($providedSecret)||!hash_equals($this->webhookSecret,$providedSecret))return ['processed'=>false];
        $user=$update['user']??null;$userId=$user['user_id']??null;
        if(($update['update_type']??null)!=='bot_stopped'||!self::numeric($update['timestamp']??null)||
            !self::numeric($update['chat_id']??null)||($user['is_bot']??null)!==false||!self::numeric($userId))return ['processed'=>false];
        return ['processed'=>$this->store->revokeByUserId((string)$userId)];
    }
    public function confirm(array $input,array $context):array
    {
        $attempt=$input['attemptId']??null;$code=$input['code']??null;
        if(!self::trusted($context)||($context['confirmed']??null)!==true||!self::hex($attempt)||
            !is_string($code)||!preg_match('/\A[0-9]{6}\z/D',$code))return ['linked'=>false];
        return ['linked'=>$this->store->confirm($this->scope()+['subjectId'=>$context['subjectId'],'sessionDigest'=>hash('sha256',$context['sessionBinding']),'attemptId'=>$attempt,'codeDigest'=>$this->digest($attempt,$code)])];
    }
}
