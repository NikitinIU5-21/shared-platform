<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PdoOnboardingSessionStore
{
    public function __construct(private \PDO $db)
    {
        if($db->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql' ||
            $db->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION ||
            $db->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Native MySQL PDO required');
    }
    private function run(string $sql,array $args):\PDOStatement
    {
        $s=$this->db->prepare($sql);$s->execute($args);return $s;
    }
    /** Trusted server operation, only after successful account creation or proof of ownership. */
    public function issue(string $app,string $subject,int $ttl=3600):?array
    {
        if($ttl<60||$ttl>86400||$this->db->inTransaction())throw new \InvalidArgumentException('Invalid onboarding issuance');
        $token=bin2hex(random_bytes(32));
        $this->db->beginTransaction();
        try{
            $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$app,$subject])->fetchColumn();
            if($status!=='pending'){$this->db->rollBack();return null;}
            $this->run('INSERT INTO shared_auth_onboarding_sessions(application_id,credential_digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+?)',[$app,hash('sha256',$token),$subject,$ttl]);
            $this->db->commit();
            return ['token'=>$token,'ttlSeconds'=>$ttl,'scope'=>'onboarding'];
        }catch(\Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
    }
    /** Separate purpose and format: a continuation credential is never a cabinet bearer token. */
    public static function resumeDigest(string $credential):string
    {
        if(!preg_match('/\Ar1_[a-f0-9]{64}\z/D',$credential))throw new \InvalidArgumentException('Invalid resume credential');
        return hash('sha256',"onboarding-resume-v1\0".$credential);
    }

    private static function validPasswordHash(mixed $hash):bool
    {
        if(!is_string($hash)||strlen($hash)>255)return false;
        $info=password_get_info($hash);
        return $info['algoName']==='argon2id'&&($info['options']['memory_cost']??null)===65536
            &&($info['options']['time_cost']??null)===3&&($info['options']['threads']??null)===1;
    }

    /** Trusted caller must rate limit before invoking. Password verification is outside the lock;
     * status, password hash and credential are checked again under the account lock. */
    public function resume(string $app,string $credential,string $password,string $dummyHash,int $ttl=3600):?array
    {
        if($ttl<60||$ttl>86400||!self::validPasswordHash($dummyHash)||$this->db->inTransaction())throw new \InvalidArgumentException('Invalid resume configuration');
        if(!preg_match('/\Ar1_[a-f0-9]{64}\z/D',$credential)||strlen($password)<1||strlen($password)>1024||!preg_match('//u',$password))return null;
        $digest=self::resumeDigest($credential);
        $snapshot=$this->run("SELECT a.subject_id,a.password_hash FROM shared_auth_onboarding_sessions s JOIN shared_auth_accounts a ON a.application_id=s.application_id AND a.subject_id=s.subject_id WHERE s.application_id=? AND s.credential_digest=? AND s.revoked_at IS NULL AND s.expires_at>UNIX_TIMESTAMP() AND a.status='pending'",[$app,$digest])->fetch(\PDO::FETCH_ASSOC);
        $eligible=$snapshot&&self::validPasswordHash($snapshot['password_hash']);
        $match=password_verify($password,$eligible?$snapshot['password_hash']:$dummyHash);
        if(!$eligible||!$match)return null;
        $subject=$snapshot['subject_id'];
        $this->db->beginTransaction();
        try{
            $account=$this->run('SELECT status,password_hash FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$app,$subject])->fetch(\PDO::FETCH_ASSOC);
            if(!$account||$account['status']!=='pending'||!hash_equals($snapshot['password_hash'],(string)$account['password_hash'])){
                $this->db->rollBack();return null;
            }
            $row=$this->run('SELECT expires_at,UNIX_TIMESTAMP() AS db_now FROM shared_auth_onboarding_sessions WHERE application_id=? AND subject_id=? AND credential_digest=? AND revoked_at IS NULL AND expires_at>UNIX_TIMESTAMP() FOR UPDATE',[$app,$subject,$digest])->fetch(\PDO::FETCH_ASSOC);
            $remaining=$row?(int)$row['expires_at']-(int)$row['db_now']:0;
            if($remaining<60){$this->db->rollBack();return null;}
            $sessionTtl=min($ttl,$remaining);
            $token=bin2hex(random_bytes(32));
            $next='r1_'.bin2hex(random_bytes(32));
            $this->run('UPDATE shared_auth_onboarding_sessions SET revoked_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND revoked_at IS NULL',[$app,$subject]);
            $this->run('INSERT INTO shared_auth_onboarding_sessions(application_id,credential_digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),?)',[$app,hash('sha256',$token),$subject,(int)$row['db_now']+$sessionTtl]);
            $this->run('INSERT INTO shared_auth_onboarding_sessions(application_id,credential_digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),?)',[$app,self::resumeDigest($next),$subject,(int)$row['expires_at']]);
            $this->db->commit();
            return ['subjectId'=>$subject,'token'=>$token,'ttlSeconds'=>$sessionTtl,'scope'=>'onboarding','resumeCredential'=>$next,'resumeTtlSeconds'=>$remaining];
        }catch(\Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
    }

    /** Explicit sign-out must revoke the persistent credential too. Only a current session may sign out all. */
    public function revokeAll(string $app,string $token):bool
    {
        if($this->db->inTransaction())throw new \LogicException('Nested transaction not supported');
        $session=$this->resolve($app,$token);
        if($session===null)return false;
        $subject=$session['subjectId'];
        $this->db->beginTransaction();
        try{
            $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$app,$subject])->fetchColumn();
            $current=$status==='pending'&&$this->run('SELECT credential_digest FROM shared_auth_onboarding_sessions WHERE application_id=? AND subject_id=? AND credential_digest=? AND revoked_at IS NULL AND expires_at>UNIX_TIMESTAMP() FOR UPDATE',[$app,$subject,hash('sha256',$token)])->fetchColumn();
            if(!$current){$this->db->rollBack();return false;}
            $this->run('UPDATE shared_auth_onboarding_sessions SET revoked_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND revoked_at IS NULL',[$app,$subject]);
            $this->db->commit();return true;
        }catch(\Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
    }

    public function resolve(string $app,string $token):?array
    {
        if(!preg_match('/\A[a-f0-9]{64}\z/D',$token))return null;
        $row=$this->run("SELECT s.subject_id FROM shared_auth_onboarding_sessions s JOIN shared_auth_accounts a ON a.application_id=s.application_id AND a.subject_id=s.subject_id WHERE s.application_id=? AND s.credential_digest=? AND s.revoked_at IS NULL AND s.expires_at>UNIX_TIMESTAMP() AND a.status='pending'",[$app,hash('sha256',$token)])->fetch(\PDO::FETCH_ASSOC);
        return $row?['subjectId'=>$row['subject_id'],'scope'=>'onboarding']:null;
    }
    public function revoke(string $app,string $token):void
    {
        if(!preg_match('/\A[a-f0-9]{64}\z/D',$token))return;
        $this->run('UPDATE shared_auth_onboarding_sessions SET revoked_at=UNIX_TIMESTAMP() WHERE application_id=? AND credential_digest=? AND revoked_at IS NULL',[$app,hash('sha256',$token)]);
    }
}
