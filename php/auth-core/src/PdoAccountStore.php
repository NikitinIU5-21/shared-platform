<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PdoAccountStore implements AccountStore, LoginStore, PasswordResetStore, ExternalIdentityStore, ProfileStore
{
    public function __construct(private \PDO $pdo)
    {
        if ($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql' ||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION ||
            (bool)$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)) {
            throw new \InvalidArgumentException('Expected MySQL PDO with exception mode and native prepares');
        }
    }
    private function run(string $sql,array $params=[]):\PDOStatement
    {
        $s=$this->pdo->prepare($sql);$s->execute($params);return $s;
    }
    private function transaction(callable $fn):mixed
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested transaction is not supported');
        $this->pdo->beginTransaction();
        try{$result=$fn();$this->pdo->commit();return $result;}
        catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function duplicate(\PDOException $e):bool
    {
        return ($e->errorInfo[1]??null)===1062;
    }
    private static function timeValue(mixed $v):int
    {
        if(!is_int($v)&&(!is_string($v)||!preg_match('/\A[0-9]{1,16}\z/D',$v)))throw new \UnexpectedValueException('Invalid DB timestamp');
        $n=(int)$v;if($n<0||$n>9007199254740991)throw new \UnexpectedValueException('Invalid DB timestamp');return $n;
    }
    private static function contactRow(array $r):array
    {
        return ['contactId'=>$r['contact_id'],'subjectId'=>$r['subject_id'],'channel'=>$r['channel'],
            'lookupDigest'=>$r['lookup_digest'],'envelope'=>json_decode($r['contact_envelope'],true,16,JSON_THROW_ON_ERROR),
            'isPrimary'=>(bool)$r['is_primary'],'verifiedAt'=>$r['verified_at']===null?null:self::timeValue($r['verified_at']),
            'createdAt'=>self::timeValue($r['created_at']),'updatedAt'=>self::timeValue($r['updated_at'])];
    }

    public function create(array $record,?string $invitationDigest):bool
    {
        try{return $this->transaction(function()use($record,$invitationDigest):bool{
            if($invitationDigest!==null){
                $inv=$this->run("SELECT digest FROM shared_auth_invitations WHERE application_id=? AND digest=? AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP() FOR UPDATE",
                    [$record['applicationId'],$invitationDigest])->fetch(\PDO::FETCH_ASSOC);
                if(!$inv)return false;
            }
            $this->run("INSERT INTO shared_auth_accounts (application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
                [$record['applicationId'],$record['subjectId'],$record['login'],$record['displayName'],$record['passwordHash'],$record['status']]);
            if($invitationDigest!==null){
                $used=$this->run("UPDATE shared_auth_invitations SET consumed_at=UNIX_TIMESTAMP() WHERE application_id=? AND digest=? AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP()",
                    [$record['applicationId'],$invitationDigest]);
                if($used->rowCount()!==1)throw new \RuntimeException('Invitation consumption race');
            }
            return true;
        });}catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }
    /** Trusted open-registration boundary; policy and input validation precede this call. */
    public function createPendingWithOnboarding(array $record,int $ttl=3600,?\Closure $persistProductData=null,?int $resumeTtl=null):?array
    {
        if(($record['status']??null)!=='pending'||$ttl<60||$ttl>86400||($resumeTtl!==null&&($resumeTtl<$ttl||$resumeTtl>604800)))throw new \InvalidArgumentException('Invalid pending registration');
        $token=bin2hex(random_bytes(32));
        $resume=$resumeTtl===null?null:'r1_'.bin2hex(random_bytes(32));
        try{return $this->transaction(function()use($record,$ttl,$token,$persistProductData,$resume,$resumeTtl):array{
            $this->run("INSERT INTO shared_auth_accounts (application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,'pending',UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
                [$record['applicationId'],$record['subjectId'],$record['login'],$record['displayName'],$record['passwordHash']]);
            $this->run('INSERT INTO shared_auth_onboarding_sessions(application_id,credential_digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+?)',
                [$record['applicationId'],hash('sha256',$token),$record['subjectId'],$ttl]);
            if($resume!==null)$this->run('INSERT INTO shared_auth_onboarding_sessions(application_id,credential_digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+?)',
                [$record['applicationId'],PdoOnboardingSessionStore::resumeDigest($resume),$record['subjectId'],$resumeTtl]);
            if($persistProductData!==null)$persistProductData($this->pdo,$record['applicationId'],$record['subjectId']);
            return ['subjectId'=>$record['subjectId'],'token'=>$token,'ttlSeconds'=>$ttl,'scope'=>'onboarding']+($resume===null?[]:['resumeCredential'=>$resume,'resumeTtlSeconds'=>$resumeTtl]);
        });}catch(\PDOException $e){if(self::duplicate($e))return null;throw $e;}
    }
    /** Trusted proof finalizer; caller must roll back on false. */
    public function activatePendingWithContact(array $contact,string $onboardingToken,?string $sessionDigest=null,int $ttlSeconds=86400):bool
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Activation requires caller transaction');
        if($sessionDigest!==null&&(!preg_match('/\A[a-f0-9]{64}\z/D',$sessionDigest)||$ttlSeconds<60||$ttlSeconds>2592000))throw new \InvalidArgumentException('Invalid activation session');
        if(!preg_match('/\A[a-f0-9]{64}\z/D',$onboardingToken)||!in_array($contact['channel'],['email','phone'],true))return false;
        $app=$contact['applicationId'];$subject=$contact['subjectId'];
        $this->legacyLookupLock($app,$contact['lookupKeyTag']);
        $campaign=$this->run('SELECT consolidation_state FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR SHARE',[$app])->fetchColumn();
        if($campaign!==false&&$campaign!=='done')return false;
        if($this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$app,$subject])->fetchColumn()!=='pending')return false;
        if(!$this->run('SELECT credential_digest FROM shared_auth_onboarding_sessions WHERE application_id=? AND subject_id=? AND credential_digest=? AND revoked_at IS NULL AND expires_at>UNIX_TIMESTAMP() FOR UPDATE',[$app,$subject,hash('sha256',$onboardingToken)])->fetchColumn())return false;
        try{
            // A contact entered during pending registration is already stored encrypted
            // under its pending contact ID. Promote it atomically by replacing that row
            // with the proof-bound envelope/ID, avoiding a duplicate unique lookup digest.
            $pendingContact=$this->run("SELECT contact_id FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND channel=? AND lookup_digest=? AND verified_at IS NULL FOR UPDATE",
                [$app,$subject,$contact['channel'],$contact['lookupDigest']])->fetchColumn();
            if($pendingContact!==false){
                $this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$app,$pendingContact]);
                $this->run('DELETE FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND contact_id=? AND verified_at IS NULL',[$app,$subject,$pendingContact]);
            }
            $this->run("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES (?,?,?,?,?,?,1,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
                [$app,$contact['contactId'],$subject,$contact['channel'],$contact['lookupDigest'],json_encode($contact['envelope'],JSON_THROW_ON_ERROR)]);
            if($this->run("UPDATE shared_auth_accounts SET status='active',updated_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND status='pending'",[$app,$subject])->rowCount()!==1)return false;
            $this->run('UPDATE shared_auth_onboarding_sessions SET revoked_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND revoked_at IS NULL',[$app,$subject]);
            if($sessionDigest!==null)$this->run('INSERT INTO shared_auth_sessions (application_id,digest,subject_id,created_at,expires_at) VALUES (?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+?)',[$app,$sessionDigest,$subject,$ttlSeconds]);
            return true;
        }catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }
    /** Trusted proof finalizer only; caller owns transaction and must roll back on false. */
    public function insertVerifiedRegistration(array $record,array $contact):bool
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Registration requires caller transaction');
        if(($record['status']??null)!=='pending' ||
            $record['applicationId']!==$contact['applicationId'] ||
            $record['subjectId']!==$contact['subjectId'] ||
            !in_array($contact['channel'],['email','phone'],true) ||
            !preg_match('/\A[a-f0-9]{64}\z/D',$contact['lookupKeyTag']??'') ||
            !preg_match('/\A[a-f0-9]{64}\z/D',$contact['lookupDigest']??'')) {
            throw new \InvalidArgumentException('Invalid verified registration');
        }
        $this->legacyLookupLock($record['applicationId'],$contact['lookupKeyTag']);
        $campaign=$this->run('SELECT consolidation_state FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR SHARE',[$record['applicationId']])->fetchColumn();
        if($campaign!==false && $campaign!=='done')throw new \RuntimeException('Registration unavailable during lookup transition');
        try {
            $this->run("INSERT INTO shared_auth_accounts (application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,'active',UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
                [$record['applicationId'],$record['subjectId'],$record['login'],$record['displayName'],$record['passwordHash']]);
            $this->run("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES (?,?,?,?,?,?,1,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
                [$contact['applicationId'],$contact['contactId'],$contact['subjectId'],$contact['channel'],$contact['lookupDigest'],json_encode($contact['envelope'],JSON_THROW_ON_ERROR)]);
            return true;
        }catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }

    public function findByLogin(string $applicationId,string $login):?array
    {
        $r=$this->run("SELECT application_id,subject_id,login,display_name,password_hash,status FROM shared_auth_accounts WHERE application_id=? AND login=?",
            [$applicationId,$login])->fetch(\PDO::FETCH_ASSOC);
        return $r?['applicationId'=>$r['application_id'],'subjectId'=>$r['subject_id'],'login'=>$r['login'],
            'displayName'=>$r['display_name'],'passwordHash'=>$r['password_hash'],'status'=>$r['status']]:null;
    }
    public function findBySubject(string $applicationId,string $subjectId):?array
    {
        $r=$this->run("SELECT application_id,subject_id,login,display_name,password_hash,status FROM shared_auth_accounts WHERE application_id=? AND subject_id=?",
            [$applicationId,$subjectId])->fetch(\PDO::FETCH_ASSOC);
        return $r?['applicationId'=>$r['application_id'],'subjectId'=>$r['subject_id'],'login'=>$r['login'],
            'displayName'=>$r['display_name'],'passwordHash'=>$r['password_hash'],'status'=>$r['status']]:null;
    }
    public function activatePending(string $applicationId,string $subjectId):bool
    {
        return $this->run("UPDATE shared_auth_accounts SET status='active',updated_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND status='pending'",
            [$applicationId,$subjectId])->rowCount()===1;
    }
    public function commitSessionIfCurrent(array $snapshot,array $session):bool
    {
        return $this->transaction(function()use($snapshot,$session):bool{
            if(isset($snapshot['contact'])){
                $c=$snapshot['contact'];
                $this->legacyLookupLock($snapshot['applicationId'],$c['lookupKeyTag']);
            }
            $a=$this->run("SELECT login,password_hash,status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",
                [$snapshot['applicationId'],$snapshot['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(!$a||$a['status']!=='active'||$a['login']!==$snapshot['login']||$a['password_hash']!==$snapshot['passwordHash'])return false;
            if(isset($snapshot['contact'])){
                $c=$snapshot['contact'];
                $row=$this->run("SELECT contact_id FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND contact_id=? AND channel=? AND lookup_digest=? AND verified_at IS NOT NULL FOR UPDATE",
                    [$snapshot['applicationId'],$snapshot['subjectId'],$c['contactId'],$c['channel'],$c['lookupDigest']])->fetch(\PDO::FETCH_ASSOC);
                if(!$row)return false;
            }
            $this->run("INSERT INTO shared_auth_sessions (application_id,digest,subject_id,created_at,expires_at) VALUES (?,?,?,?,?)",
                [$session['applicationId'],$session['digest'],$session['subjectId'],$session['createdAt'],$session['expiresAt']]);
            return true;
        });
    }
    public function replaceReset(array $record):bool
    {
        return $this->transaction(fn():bool=>$this->replaceResetInTransaction($record));
    }
    /** Trusted caller owns rollback on failure. */
    public function replaceResetInTransaction(array $record):bool
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Transaction required');
            if(isset($record['contact'])){
                $c=$record['contact'];
                $this->legacyLookupLock($record['applicationId'],$c['lookupKeyTag']);
            }
            $a=$this->run("SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",
                [$record['applicationId'],$record['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(($a['status']??null)!=='active')return false;
            if(isset($record['contact'])){
                $c=$record['contact'];
                $row=$this->run("SELECT contact_id FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND contact_id=? AND channel=? AND lookup_digest=? AND verified_at IS NOT NULL FOR UPDATE",
                    [$record['applicationId'],$record['subjectId'],$c['contactId'],$c['channel'],$c['lookupDigest']])->fetch(\PDO::FETCH_ASSOC);
                if(!$row)return false;
            }
            $this->run("DELETE FROM shared_auth_password_resets WHERE application_id=? AND subject_id=?",
                [$record['applicationId'],$record['subjectId']]);
            $this->run("INSERT INTO shared_auth_password_resets (application_id,digest,subject_id,created_at,expires_at) VALUES (?,?,?,?,?)",
                [$record['applicationId'],$record['digest'],$record['subjectId'],$record['createdAt'],$record['expiresAt']]);
            return true;
    }
    public function findReset(string $applicationId,string $digest):?array
    {
        $r=$this->run("SELECT r.application_id,r.digest,r.subject_id,r.created_at,r.expires_at FROM shared_auth_password_resets r JOIN shared_auth_accounts a ON a.application_id=r.application_id AND a.subject_id=r.subject_id WHERE r.application_id=? AND r.digest=? AND a.status='active'",
            [$applicationId,$digest])->fetch(\PDO::FETCH_ASSOC);
        return $r?['applicationId'=>$r['application_id'],'digest'=>$r['digest'],'subjectId'=>$r['subject_id'],
            'createdAt'=>self::timeValue($r['created_at']),'expiresAt'=>self::timeValue($r['expires_at'])]:null;
    }
    public function consumeAndReset(array $command):bool
    {
        return $this->transaction(function()use($command):bool{
            $r=$this->run("SELECT a.status,p.expires_at,UNIX_TIMESTAMP() AS db_now FROM shared_auth_accounts a JOIN shared_auth_password_resets p ON p.application_id=a.application_id AND p.subject_id=a.subject_id WHERE a.application_id=? AND a.subject_id=? AND p.digest=? FOR UPDATE",
                [$command['applicationId'],$command['subjectId'],$command['digest']])->fetch(\PDO::FETCH_ASSOC);
            if(!$r||$r['status']!=='active'||self::timeValue($r['expires_at'])<=self::timeValue($r['db_now']))return false;
            $this->run("UPDATE shared_auth_accounts SET password_hash=?,updated_at=UNIX_TIMESTAMP() WHERE application_id=? AND subject_id=? AND status='active'",
                [$command['passwordHash'],$command['applicationId'],$command['subjectId']]);
            $this->run("DELETE FROM shared_auth_password_resets WHERE application_id=? AND subject_id=?",
                [$command['applicationId'],$command['subjectId']]);
            $this->run("DELETE FROM shared_auth_sessions WHERE application_id=? AND subject_id=?",
                [$command['applicationId'],$command['subjectId']]);
            return true;
        });
    }
    public function find(string $applicationId,string $provider,string $providerSubject):?array
    {
        $r=$this->run("SELECT i.application_id,i.provider,i.provider_subject,i.subject_id,a.status AS account_status FROM shared_auth_external_identities i JOIN shared_auth_accounts a ON a.application_id=i.application_id AND a.subject_id=i.subject_id WHERE i.application_id=? AND i.provider=? AND i.provider_subject=?",
            [$applicationId,$provider,$providerSubject])->fetch(\PDO::FETCH_ASSOC);
        return $r?['applicationId'=>$r['application_id'],'provider'=>$r['provider'],'providerSubject'=>$r['provider_subject'],
            'subjectId'=>$r['subject_id'],'accountStatus'=>$r['account_status']]:null;
    }
    public function link(array $record):bool
    {
        try{return $this->transaction(function()use($record):bool{
            $a=$this->run("SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",
                [$record['applicationId'],$record['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(($a['status']??null)!=='active')return false;
            $existing=$this->run("SELECT subject_id FROM shared_auth_external_identities WHERE application_id=? AND provider=? AND provider_subject=?",
                [$record['applicationId'],$record['provider'],$record['providerSubject']])->fetchColumn();
            if($existing!==false)return $existing===$record['subjectId'];
            $same=$this->run("SELECT 1 FROM shared_auth_external_identities WHERE application_id=? AND subject_id=? AND provider=?",
                [$record['applicationId'],$record['subjectId'],$record['provider']])->fetchColumn();
            if($same!==false)return false;
            $this->run("INSERT INTO shared_auth_external_identities (application_id,provider,provider_subject,subject_id,created_at) VALUES (?,?,?,?,UNIX_TIMESTAMP())",
                [$record['applicationId'],$record['provider'],$record['providerSubject'],$record['subjectId']]);
            return true;
        });}catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }
    public function unlink(array $record):bool
    {
        return $this->transaction(function()use($record):bool{
            $a=$this->run("SELECT status,password_hash FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",
                [$record['applicationId'],$record['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(!$a||$a['status']!=='active')return false;
            $owner=$this->run("SELECT subject_id FROM shared_auth_external_identities WHERE application_id=? AND provider=? AND provider_subject=? FOR UPDATE",
                [$record['applicationId'],$record['provider'],$record['providerSubject']])->fetchColumn();
            if($owner!==$record['subjectId'])return false;
            $other=$this->run("SELECT 1 FROM shared_auth_external_identities WHERE application_id=? AND subject_id=? AND NOT(provider=? AND provider_subject=?) LIMIT 1",
                [$record['applicationId'],$record['subjectId'],$record['provider'],$record['providerSubject']])->fetchColumn();
            if(!$a['password_hash']&&$other===false)return false;
            $this->run("DELETE FROM shared_auth_external_identities WHERE application_id=? AND provider=? AND provider_subject=? AND subject_id=?",
                [$record['applicationId'],$record['provider'],$record['providerSubject'],$record['subjectId']]);
            return true;
        });
    }
    public function getProfile(string $applicationId,string $subjectId):?array
    {
        $r=$this->run("SELECT p.schema_version,p.profile_envelope,p.updated_at FROM shared_auth_profiles p JOIN shared_auth_accounts a ON a.application_id=p.application_id AND a.subject_id=p.subject_id WHERE p.application_id=? AND p.subject_id=? AND a.status='active'",
            [$applicationId,$subjectId])->fetch(\PDO::FETCH_ASSOC);
        return $r?['schemaVersion'=>(int)$r['schema_version'],'envelope'=>json_decode($r['profile_envelope'],true,16,JSON_THROW_ON_ERROR),
            'updatedAt'=>self::timeValue($r['updated_at'])]:null;
    }
    public function putProfile(array $record):bool
    {
        return $this->transaction(function()use($record):bool{
            $a=$this->run("SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",
                [$record['applicationId'],$record['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(($a['status']??null)!=='active')return false;
            $this->run("INSERT INTO shared_auth_profiles (application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE schema_version=VALUES(schema_version),profile_envelope=VALUES(profile_envelope),updated_at=VALUES(updated_at)",
                [$record['applicationId'],$record['subjectId'],$record['schemaVersion'],json_encode($record['envelope'],JSON_THROW_ON_ERROR),$record['updatedAt']]);
            return true;
        });
    }
    private function legacyLookupLock(string $applicationId,?string $keyTag):void
    {
        $m=$this->run('SELECT active_index,consolidation_state,target_tag,source_tag,require_key_tag FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR SHARE',[$applicationId])->fetch(\PDO::FETCH_ASSOC);
        if(($m['consolidation_state']??null)==='running')throw new \RuntimeException('Contact lookup maintenance active');
        if(($m['consolidation_state']??null)==='done'){
            if($keyTag!==$m['target_tag'])throw new \RuntimeException('Contact lookup key mismatch');
            return;
        }
        if($m&&$m['active_index']!=='source')throw new \RuntimeException('Dual contact lookup required');
        if($m&&(int)$m['require_key_tag']===1&&$keyTag!==$m['source_tag'])throw new \RuntimeException('Contact lookup key mismatch');
    }
    private function transitionLock(array $c):string
    {
        foreach(['sourceTag','targetTag','lookupDigest','targetDigest'] as $k)if(!is_string($c[$k]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c[$k]))throw new \InvalidArgumentException('Invalid contact lookup transition');
        if($c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid contact lookup transition');
        $m=$this->run('SELECT source_tag,target_tag,active_index,consolidation_state FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR SHARE',[$c['applicationId']])->fetch(\PDO::FETCH_ASSOC);
        if(!$m||$m['source_tag']!==$c['sourceTag']||$m['target_tag']!==$c['targetTag'])throw new \RuntimeException('Contact lookup campaign mismatch');
        if($m['consolidation_state']!=='none')throw new \RuntimeException('Contact lookup transition unavailable');
        if(!in_array($m['active_index'],['source','target'],true))throw new \RuntimeException('Invalid active contact index');
        return $m['active_index'];
    }
    public function findContactTransition(array $c):?array
    {
        return $this->transaction(function()use($c):?array{
            $active=$this->transitionLock($c);
            $rows=$this->run("SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at,a.status,s.source_digest,s.target_digest,s.channel AS shadow_channel FROM shared_auth_contacts c JOIN shared_auth_accounts a ON a.application_id=c.application_id AND a.subject_id=c.subject_id LEFT JOIN shared_auth_contact_lookup_shadow s ON s.application_id=c.application_id AND s.contact_id=c.contact_id WHERE c.application_id=? AND c.channel=? AND (c.lookup_digest=? OR (s.channel=? AND s.target_digest=?)) LIMIT 2",[$c['applicationId'],$c['channel'],$c['lookupDigest'],$c['channel'],$c['targetDigest']])->fetchAll(\PDO::FETCH_ASSOC);
            if(count($rows)>1)throw new \RuntimeException('Contact lookup indexes disagree');
            $r=$rows[0]??null;if(!$r)return null;
            if($active==='target'&&$r['target_digest']!==$c['targetDigest'])throw new \RuntimeException('Active contact index incomplete');
            if($r['lookup_digest']!==$c['lookupDigest']||($r['target_digest']!==null&&($r['source_digest']!==$c['lookupDigest']||$r['target_digest']!==$c['targetDigest']||$r['shadow_channel']!==$c['channel'])))throw new \RuntimeException('Contact lookup indexes disagree');
            if($r['status']!=='active'||(!empty($c['verifiedOnly'])&&$r['verified_at']===null))return null;
            return self::contactRow($r);
        });
    }
    public function findContact(string $applicationId,string $channel,string $lookupDigest,bool $verifiedOnly=false,?string $lookupKeyTag=null):?array
    {
        return $this->transaction(function()use($applicationId,$channel,$lookupDigest,$verifiedOnly,$lookupKeyTag):?array{
        $this->legacyLookupLock($applicationId,$lookupKeyTag);
        $sql="SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at FROM shared_auth_contacts c JOIN shared_auth_accounts a ON a.application_id=c.application_id AND a.subject_id=c.subject_id WHERE c.application_id=? AND c.channel=? AND c.lookup_digest=? AND a.status='active'";
        if($verifiedOnly)$sql.=" AND c.verified_at IS NOT NULL";
        $r=$this->run($sql,[$applicationId,$channel,$lookupDigest])->fetch(\PDO::FETCH_ASSOC);
        return $r?self::contactRow($r):null;
        });
    }
    public function listContacts(string $applicationId,string $subjectId):array
    {
        $rows=$this->run("SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at FROM shared_auth_contacts c JOIN shared_auth_accounts a ON a.application_id=c.application_id AND a.subject_id=c.subject_id WHERE c.application_id=? AND c.subject_id=? AND a.status='active' ORDER BY c.channel,c.is_primary DESC,c.created_at",
            [$applicationId,$subjectId])->fetchAll(\PDO::FETCH_ASSOC);
        return array_map([self::class,'contactRow'],$rows);
    }
    public function findPendingContact(string $applicationId,string $channel,string $lookupDigest,?string $lookupKeyTag=null):?array
    {
        $read=function()use($applicationId,$channel,$lookupDigest,$lookupKeyTag):?array{
            $this->legacyLookupLock($applicationId,$lookupKeyTag);
            $r=$this->run("SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at FROM shared_auth_contacts c JOIN shared_auth_accounts a ON a.application_id=c.application_id AND a.subject_id=c.subject_id WHERE c.application_id=? AND c.channel=? AND c.lookup_digest=? AND a.status='pending' AND c.verified_at IS NULL",[$applicationId,$channel,$lookupDigest])->fetch(\PDO::FETCH_ASSOC);
            return $r?self::contactRow($r):null;
        };
        return $this->pdo->inTransaction()?$read():$this->transaction($read);
    }
    public function putPendingContact(array $record):bool
    {
        $write=function()use($record):bool{
            $t=$record['lookupTransition']??null;
            if($t!==null){if(($t['lookupDigest']??null)!==$record['lookupDigest'])throw new \RuntimeException('Invalid contact lookup transition');$this->transitionLock(['applicationId'=>$record['applicationId']]+$t);}
            else $this->legacyLookupLock($record['applicationId'],$record['lookupKeyTag']??null);
            $a=$this->run("SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",[$record['applicationId'],$record['subjectId']])->fetchColumn();
            if($a!=='pending')return false;
            $existing=$this->run("SELECT subject_id,channel,lookup_digest FROM shared_auth_contacts WHERE application_id=? AND contact_id=? FOR UPDATE",[$record['applicationId'],$record['contactId']])->fetch(\PDO::FETCH_ASSOC);
            if($existing&&($existing['subject_id']!==$record['subjectId']||$existing['channel']!==$record['channel']||$existing['lookup_digest']!==$record['lookupDigest']))return false;
            $owner=$this->run("SELECT subject_id FROM shared_auth_contacts WHERE application_id=? AND channel=? AND lookup_digest=? FOR UPDATE",[$record['applicationId'],$record['channel'],$record['lookupDigest']])->fetchColumn();
            if($owner!==false&&$owner!==$record['subjectId'])return false;
            if($record['isPrimary'])$this->run("UPDATE shared_auth_contacts SET is_primary=0,updated_at=? WHERE application_id=? AND subject_id=? AND channel=?",[$record['updatedAt'],$record['applicationId'],$record['subjectId'],$record['channel']]);
            $envelope=json_encode($record['envelope'],JSON_THROW_ON_ERROR);
            if($existing)$this->run("UPDATE shared_auth_contacts SET contact_envelope=?,is_primary=?,updated_at=? WHERE application_id=? AND contact_id=?",[$envelope,(int)$record['isPrimary'],$record['updatedAt'],$record['applicationId'],$record['contactId']]);
            else $this->run("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,NULL,?,?)",[$record['applicationId'],$record['contactId'],$record['subjectId'],$record['channel'],$record['lookupDigest'],$envelope,(int)$record['isPrimary'],$record['createdAt'],$record['updatedAt']]);
            if($t!==null){$this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$record['applicationId'],$record['contactId']]);$this->run('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES(?,?,?,?,?)',[$record['applicationId'],$record['contactId'],$record['channel'],$record['lookupDigest'],$t['targetDigest']]);}
            return true;
        };
        try{return $this->pdo->inTransaction()?$write():$this->transaction($write);}
        catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }
    public function putContact(array $record):bool
    {
        try{return $this->transaction(function()use($record):bool{
            $t=$record['lookupTransition']??null;
            if($t!==null){if(($t['lookupDigest']??null)!==$record['lookupDigest'])throw new \RuntimeException('Invalid contact lookup transition');$this->transitionLock(['applicationId'=>$record['applicationId']]+$t);}
            else $this->legacyLookupLock($record['applicationId'],$record['lookupKeyTag']??null);
            $a=$this->run("SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE",[$record['applicationId'],$record['subjectId']])->fetch(\PDO::FETCH_ASSOC);
            if(($a['status']??null)!=='active')return false;
            $existing=$this->run("SELECT subject_id,channel,lookup_digest FROM shared_auth_contacts WHERE application_id=? AND contact_id=? FOR UPDATE",[$record['applicationId'],$record['contactId']])->fetch(\PDO::FETCH_ASSOC);
            if($existing&&($existing['subject_id']!==$record['subjectId']||$existing['channel']!==$record['channel']||$existing['lookup_digest']!==$record['lookupDigest']))return false;
            if($record['isPrimary'])$this->run("UPDATE shared_auth_contacts SET is_primary=0,updated_at=? WHERE application_id=? AND subject_id=? AND channel=?",[$record['updatedAt'],$record['applicationId'],$record['subjectId'],$record['channel']]);
            $envelope=json_encode($record['envelope'],JSON_THROW_ON_ERROR);
            if($existing){
                $this->run("UPDATE shared_auth_contacts SET contact_envelope=?,is_primary=?,updated_at=? WHERE application_id=? AND contact_id=?",[$envelope,(int)$record['isPrimary'],$record['updatedAt'],$record['applicationId'],$record['contactId']]);
            }else{
                $this->run("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,NULL,?,?)",[$record['applicationId'],$record['contactId'],$record['subjectId'],$record['channel'],$record['lookupDigest'],$envelope,(int)$record['isPrimary'],$record['createdAt'],$record['updatedAt']]);
            }
            if($t!==null){
                $this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$record['applicationId'],$record['contactId']]);
                $this->run('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES(?,?,?,?,?)',[$record['applicationId'],$record['contactId'],$record['channel'],$record['lookupDigest'],$t['targetDigest']]);
            }
            return true;
        });}catch(\PDOException $e){if(self::duplicate($e))return false;throw $e;}
    }
    public function markContactVerified(string $applicationId,string $subjectId,string $contactId,int $verifiedAt):bool
    {
        return $this->transaction(function()use($applicationId,$subjectId,$contactId,$verifiedAt):bool{
            if($this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$applicationId,$subjectId])->fetchColumn()!=='active')return false;
            return $this->run("UPDATE shared_auth_contacts SET verified_at=?,updated_at=? WHERE application_id=? AND subject_id=? AND contact_id=? AND verified_at IS NULL AND EXISTS (SELECT 1 FROM shared_auth_accounts a WHERE a.application_id=shared_auth_contacts.application_id AND a.subject_id=shared_auth_contacts.subject_id AND a.status='active')",
            [$verifiedAt,$verifiedAt,$applicationId,$subjectId,$contactId])->rowCount()===1;
        });
    }
    public function deleteContact(string $applicationId,string $subjectId,string $contactId):bool
    {
        return $this->transaction(function()use($applicationId,$subjectId,$contactId):bool{
            if($this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$applicationId,$subjectId])->fetchColumn()!=='active')return false;
             $deleted=$this->run("DELETE FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND contact_id=? AND EXISTS (SELECT 1 FROM shared_auth_accounts a WHERE a.application_id=shared_auth_contacts.application_id AND a.subject_id=shared_auth_contacts.subject_id AND a.status='active')",
            [$applicationId,$subjectId,$contactId])->rowCount()===1;
            if($deleted)$this->run('DELETE FROM shared_auth_password_resets WHERE application_id=? AND subject_id=?',[$applicationId,$subjectId]);
            return $deleted;
        });
    }
    public function recordConsent(array $record):bool
    {
        return $this->transaction(function()use($record):bool{
            $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$record['applicationId'],$record['subjectId']])->fetchColumn();
            if(!in_array($status,['pending','active'],true))return false;
            $s=$this->run("INSERT INTO shared_auth_consents (application_id,subject_id,purpose,document_version,accepted_at) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE accepted_at=accepted_at",
            [$record['applicationId'],$record['subjectId'],$record['purpose'],$record['documentVersion'],$record['acceptedAt']]);
            return $s->rowCount()===1;
        });
    }
    public function withdrawConsent(array $record):bool
    {
        return $this->run("UPDATE shared_auth_consents SET withdrawn_at=? WHERE application_id=? AND subject_id=? AND purpose=? AND document_version=? AND withdrawn_at IS NULL",
            [$record['withdrawnAt'],$record['applicationId'],$record['subjectId'],$record['purpose'],$record['documentVersion']])->rowCount()===1;
    }
}
