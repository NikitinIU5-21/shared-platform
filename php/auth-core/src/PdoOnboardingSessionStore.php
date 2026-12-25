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
