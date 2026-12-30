<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Internal adapter: caller authenticates webhook, rate limits and binds browser session.
 * Consume and account activation must share the same PDO transaction.
 */
final class PdoTelegramPhoneProofStore
{
    public function __construct(private \PDO $pdo,private string $app,private string $bot,private string $key)
    {
        if(!preg_match('/^[A-Za-z0-9._-]{1,128}$/D',$app)||!preg_match('/^[1-9][0-9]{0,15}$/D',$bot)||strlen($key)!==32)
            throw new \InvalidArgumentException('Invalid proof configuration');
    }
    public function belongsTo(string $app, \PDO $pdo):bool {return $this->app===$app&&$this->pdo===$pdo;}
    private function digest(string $kind,string $value):string
    {
        return hash_hmac('sha256',implode("\0",[$this->app,$this->bot,$kind,$value]),$this->key);
    }
    /** Reserve an authenticated Telegram update ID once per app and bot. */
    public function reserveUpdate(int $id):bool
    {
        if($id<0||$id>9007199254740991)return false;
        $s=$this->pdo->prepare('INSERT IGNORE INTO shared_auth_telegram_phone_updates(application_id,bot_id,update_id,expires_at) VALUES(?,?,?,UNIX_TIMESTAMP()+86400)');
        $s->execute([$this->app,$this->bot,$id]);return $s->rowCount()===1;
    }
    /** Release a failed start so the same authenticated update can be retried. */
    public function releaseFailedStart(int $id,string $token,string $chat):void
    {
        $this->pdo->beginTransaction();
        try{
            $s=$this->pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET chat_id=NULL WHERE application_id=? AND bot_id=? AND challenge_digest=? AND chat_id=? AND proved_at IS NULL AND consumed_at IS NULL');
            $s->execute([$this->app,$this->bot,$this->digest('challenge',$token),$chat]);
            if($s->rowCount()===1){
                $s=$this->pdo->prepare('DELETE FROM shared_auth_telegram_phone_updates WHERE application_id=? AND bot_id=? AND update_id=?');
                $s->execute([$this->app,$this->bot,$id]);
            }
            $this->pdo->commit();
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function begin(string $binding,string $phone,string $purpose='registration'):string
    {
        if(!preg_match('/^[a-f0-9]{64}$/D',$binding)||!preg_match('/^\\+[1-9][0-9]{6,14}$/D',$phone))
            throw new \InvalidArgumentException('Invalid proof input');
        if(!in_array($purpose,['registration','recovery','profile_change'],true))throw new \InvalidArgumentException('Invalid proof purpose');
        $token=bin2hex(random_bytes(32));
        $s=$this->pdo->prepare('INSERT INTO shared_auth_telegram_phone_proofs(application_id,bot_id,challenge_digest,binding_digest,phone_digest,expires_at) VALUES(?,?,?,?,?,UNIX_TIMESTAMP()+600)');
        $s->execute([$this->app,$this->bot,$this->digest('challenge',$token),$this->digest('binding:'.$purpose,$binding),$this->digest('phone',$phone)]);
        return $token;
    }
    public function claim(string $token,string $chat):bool
    {
        if(!preg_match('/^[a-f0-9]{64}$/D',$token)||!preg_match('/^[1-9][0-9]{0,15}$/D',$chat))return false;
        $s=$this->pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET chat_id=? WHERE application_id=? AND bot_id=? AND challenge_digest=? AND chat_id IS NULL AND expires_at>UNIX_TIMESTAMP() AND consumed_at IS NULL');
        $s->execute([$chat,$this->app,$this->bot,$this->digest('challenge',$token)]);
        return $s->rowCount()===1;
    }
    public function prove(string $token,string $phone,array $update):bool
    {
        $chat=(string)($update['message']['from']['id']??'');
        if(!preg_match('/^[a-f0-9]{64}$/D',$token)||!TelegramContactProof::matches($update,$phone,$chat))return false;
        $s=$this->pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET proved_at=UNIX_TIMESTAMP() WHERE application_id=? AND bot_id=? AND challenge_digest=? AND chat_id=? AND phone_digest=? AND proved_at IS NULL AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP()');
        $s->execute([$this->app,$this->bot,$this->digest('challenge',$token),$chat,$this->digest('phone',$phone)]);
        return $s->rowCount()===1;
    }
    /** Contact updates do not contain the deep-link token. Match only a unique
     * outstanding challenge for this authenticated private chat and phone.
     * Ambiguous challenges fail closed; the user must restart after expiry.
     */
    public function proveContact(array $update):bool
    {
        $raw=$update['message']['contact']['phone_number']??null;
        $sender=$update['message']['from']['id']??null;
        if(!is_string($raw)||!is_int($sender))return false;
        $phone='+'.ltrim($raw,'+');$chat=(string)$sender;
        if(!TelegramContactProof::matches($update,$phone,$chat))return false;
        if($this->pdo->inTransaction())throw new \LogicException('Own transaction required');
        $this->pdo->beginTransaction();
        try{
            $args=[$this->app,$this->bot,$chat,$this->digest('phone',$phone)];
            $where='application_id=? AND bot_id=? AND chat_id=? AND phone_digest=? AND proved_at IS NULL AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP()';
            $s=$this->pdo->prepare('SELECT challenge_digest FROM shared_auth_telegram_phone_proofs WHERE '.$where.' FOR UPDATE');
            $s->execute($args);$rows=$s->fetchAll(\PDO::FETCH_COLUMN);
            if(count($rows)!==1){$this->pdo->rollBack();return false;}
            $s=$this->pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET proved_at=UNIX_TIMESTAMP() WHERE '.$where.' AND challenge_digest=?');
            $s->execute([...$args,$rows[0]]);
            $ok=$s->rowCount()===1;$this->pdo->commit();return $ok;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function consume(string $token,string $binding,string $phone,string $purpose='registration'):?string
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Caller transaction required');
        if(!in_array($purpose,['registration','recovery','profile_change'],true))return null;
        if(!preg_match('/^[a-f0-9]{64}$/D',$token)||!preg_match('/^[a-f0-9]{64}$/D',$binding)||!preg_match('/^\\+[1-9][0-9]{6,14}$/D',$phone))return null;
        $args=[$this->app,$this->bot,$this->digest('challenge',$token),$this->digest('binding:'.$purpose,$binding),$this->digest('phone',$phone)];
        $where='application_id=? AND bot_id=? AND challenge_digest=? AND binding_digest=? AND phone_digest=? AND proved_at IS NOT NULL AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP()';
        $s=$this->pdo->prepare('SELECT chat_id FROM shared_auth_telegram_phone_proofs WHERE '.$where.' FOR UPDATE');
        $s->execute($args);$chat=$s->fetchColumn();
        if(!is_string($chat))return null;
        $s=$this->pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET consumed_at=UNIX_TIMESTAMP() WHERE '.$where);
        $s->execute($args);
        return $s->rowCount()===1?$chat:null;
    }

    public function purgeExpiredUpdates(int $limit=500):int
    {
        if($limit<1||$limit>1000)throw new \InvalidArgumentException('Invalid cleanup limit');
        $s=$this->pdo->prepare('DELETE FROM shared_auth_telegram_phone_updates WHERE application_id=? AND bot_id=? AND expires_at<=UNIX_TIMESTAMP() ORDER BY expires_at LIMIT '.(int)$limit);
        $s->execute([$this->app,$this->bot]);return $s->rowCount();
    }

    /** Bounded cleanup, called by trusted maintenance; never schedule implicitly. */
    public function purgeExpired(int $limit=500):int
    {
        if($limit<1||$limit>1000)throw new \InvalidArgumentException('Invalid cleanup limit');
        $s=$this->pdo->prepare('DELETE FROM shared_auth_telegram_phone_proofs WHERE application_id=? AND bot_id=? AND expires_at<=UNIX_TIMESTAMP() ORDER BY expires_at LIMIT '.(int)$limit);
        $s->execute([$this->app,$this->bot]);
        return $s->rowCount();
    }
}
