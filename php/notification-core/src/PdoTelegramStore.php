<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
use SharedPlatform\Security\Envelope;

final class PdoTelegramStore implements TelegramLinkStore
{
    public function __construct(private \PDO $pdo,private string $applicationId,private string $botId,
        private string $activeKeyId,private \Closure $getEncryptionKey,private string $lookupKey)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||
            $pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||!self::id($applicationId)||!self::chat($botId)||
            !self::id($activeKeyId)||strlen($activeKeyId)>128||strlen($lookupKey)!==32)throw new \InvalidArgumentException('Invalid Telegram store configuration');
    }
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    private static function chat(mixed $v):bool{return is_string($v)&&preg_match('/\A[1-9][0-9]{0,15}\z/D',$v)===1&&$v<=4503599627370495;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private function scope(array $c):bool{return ($c['applicationId']??null)===$this->applicationId&&($c['botId']??null)===$this->botId;}
    private function args(string $s):array{return [$this->applicationId,$this->botId,$s];}
    private function context(string $s,string $a):array{return ['applicationId'=>$this->applicationId,'ownerId'=>$s,'objectId'=>'telegram:'.$this->botId.':'.$a];}
    private function digest(string $v):string{return hash_hmac('sha256',implode("\0",['telegram-chat-v1',$this->applicationId,$this->botId,$v]),$this->lookupKey);}
    private function run(string $sql,array $args=[]):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function guard():void{
        $tag=hash_hmac('sha256',implode("\0",['bot-lookup-rotation-v1',$this->applicationId,'telegram',$this->botId]),$this->lookupKey);
        $r=$this->run('SELECT state,target_tag FROM shared_bot_lookup_rotations WHERE application_id=? AND channel=? AND bot_id=? FOR SHARE',[$this->applicationId,'telegram',$this->botId])->fetch(\PDO::FETCH_ASSOC);
        if($r&&($r['state']!=='done'||$r['target_tag']!==$tag))throw new \RuntimeException('Bot lookup rotation blocked or key mismatch');
    }
    private function tx(callable $fn):mixed{
        if($this->pdo->inTransaction())throw new \LogicException('Nested transaction');
        $this->pdo->beginTransaction();
        try{$this->guard();$r=$fn();$this->pdo->commit();return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private function active(string $s):bool{return $this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$this->applicationId,$s])->fetchColumn()==='active';}
    private function attempt(string $s):?array{return $this->run('SELECT * FROM shared_telegram_attempts WHERE application_id=? AND bot_id=? AND subject_id=? FOR UPDATE',$this->args($s))->fetch(\PDO::FETCH_ASSOC)?:null;}
    private function binding(string $s):?array{return $this->run('SELECT * FROM shared_telegram_bindings WHERE application_id=? AND bot_id=? AND subject_id=? FOR UPDATE',$this->args($s))->fetch(\PDO::FETCH_ASSOC)?:null;}
    private function clock():int{return (int)$this->run('SELECT UNIX_TIMESTAMP()')->fetchColumn();}
    private function clear(string $s):void{$this->run('UPDATE shared_telegram_attempts SET attempts_left=0,chat_digest=NULL,chat_envelope=NULL,code_digest=NULL WHERE application_id=? AND bot_id=? AND subject_id=?',$this->args($s));}
    public function begin(array $c):?array{
        if(!$this->scope($c)||!self::id($c['subjectId']??null)||!self::hex($c['attemptId']??null)||!self::hex($c['sessionDigest']??null)||($c['ttlSeconds']??null)!==600)return null;
        return $this->tx(function()use($c):?array{
            $s=$c['subjectId'];if(!$this->active($s)||$this->binding($s))return null;
            $old=$this->attempt($s);$now=$this->clock();
            if($old&&$now-(int)$old['issued_at']<60)return null;
            $same=$old&&$now-(int)$old['window_started_at']<3600;$count=$same?(int)$old['issue_count']+1:1;
            if($count>5)return null;
            $values=[$c['attemptId'],$c['sessionDigest'],$now,$now+600,$same?(int)$old['window_started_at']:$now,$count];
            if($old)$this->run('UPDATE shared_telegram_attempts SET attempt_id=?,session_digest=?,issued_at=?,expires_at=?,window_started_at=?,issue_count=?,attempts_left=5,chat_digest=NULL,chat_envelope=NULL,code_digest=NULL WHERE application_id=? AND bot_id=? AND subject_id=?',[...$values,...$this->args($s)]);
            else $this->run('INSERT INTO shared_telegram_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left) VALUES(?,?,?,?,?,?,?,?,?,5)',[...$this->args($s),...$values]);
            return ['expiresAt'=>$now+600];
        });
    }
    public function claim(array $c):bool{
        if(!$this->scope($c)||!self::hex($c['attemptId']??null)||!self::hex($c['codeDigest']??null)||!self::chat($c['chatId']??null))return false;
        return $this->tx(function()use($c):bool{
            $s=$this->run('SELECT subject_id FROM shared_telegram_attempts WHERE application_id=? AND bot_id=? AND attempt_id=?',[$this->applicationId,$this->botId,$c['attemptId']])->fetchColumn();
            if(!is_string($s)||!$this->active($s)||$this->binding($s))return false;
            $r=$this->attempt($s);$now=$this->clock();
            if(!$r||$r['attempt_id']!==$c['attemptId']||$r['code_digest']!==null||(int)$r['attempts_left']<=0||$now<(int)$r['issued_at']||$now>=(int)$r['expires_at'])return false;
            $envelope=Envelope::encrypt($c['chatId'],($this->getEncryptionKey)($this->activeKeyId),$this->activeKeyId,$this->context($s,$c['attemptId']));
            $this->run('UPDATE shared_telegram_attempts SET chat_digest=?,chat_envelope=?,code_digest=? WHERE application_id=? AND bot_id=? AND subject_id=?',[$this->digest($c['chatId']),json_encode($envelope,JSON_THROW_ON_ERROR),$c['codeDigest'],...$this->args($s)]);
            return true;
        });
    }
    public function confirm(array $c):bool{
        if(!$this->scope($c)||!self::id($c['subjectId']??null)||!self::hex($c['attemptId']??null)||!self::hex($c['sessionDigest']??null)||!self::hex($c['codeDigest']??null))return false;
        return $this->tx(function()use($c):bool{
            $s=$c['subjectId'];if(!$this->active($s)||$this->binding($s))return false;
            $r=$this->attempt($s);$now=$this->clock();
            if(!$r||$r['attempt_id']!==$c['attemptId']||$r['session_digest']!==$c['sessionDigest']||!self::hex($r['code_digest'])||(int)$r['attempts_left']<=0||$now<(int)$r['issued_at']||$now>=(int)$r['expires_at'])return false;
            if(!hash_equals($r['code_digest'],$c['codeDigest'])){
                $this->run('UPDATE shared_telegram_attempts SET attempts_left=attempts_left-1 WHERE application_id=? AND bot_id=? AND subject_id=?',$this->args($s));return false;
            }
            $ok=true;
            try{$this->run('INSERT INTO shared_telegram_bindings(application_id,bot_id,subject_id,attempt_id,chat_digest,chat_envelope,linked_at) VALUES(?,?,?,?,?,?,?)',[...$this->args($s),$r['attempt_id'],$r['chat_digest'],$r['chat_envelope'],$now]);}
            catch(\PDOException $e){if((int)($e->errorInfo[1]??0)!==1062)throw $e;$ok=false;}
            $this->clear($s);return $ok;
        });
    }
    public function getDestination(string $subjectId):?string{
        if(!self::id($subjectId))return null;
        return $this->tx(function()use($subjectId):?string{
            if(!$this->active($subjectId))return null;$b=$this->binding($subjectId);if(!$b)return null;
            $e=json_decode($b['chat_envelope'],true,16,JSON_THROW_ON_ERROR);
            $v=Envelope::decrypt($e,($this->getEncryptionKey)($e['keyId']),$e['keyId'],$this->context($subjectId,$b['attempt_id']));
            if(!self::chat($v)||!hash_equals($b['chat_digest'],$this->digest($v)))throw new \RuntimeException('Invalid binding');
            return $v;
        });
    }
    public function unlink(array $context):bool{
        $s=$context['subjectId']??null;
        if(!self::id($s)||($context['sessionVerified']??null)!==true||($context['reauthenticated']??null)!==true||($context['confirmed']??null)!==true)return false;
        return $this->tx(function()use($s):bool{if(!$this->active($s))return false;$this->clear($s);return $this->run('DELETE FROM shared_telegram_bindings WHERE application_id=? AND bot_id=? AND subject_id=?',$this->args($s))->rowCount()===1;});
    }
}
