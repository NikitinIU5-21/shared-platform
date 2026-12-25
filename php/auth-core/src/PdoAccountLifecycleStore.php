<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoAccountLifecycleStore implements AccountLifecycleStore, PersonalSnapshotStore
{
    public function __construct(private \PDO $pdo,private ?\Closure $finalEraseGuard=null)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function args(array $c,bool $withRequest=false):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||($withRequest&&!AccountLifecycle::validRequest($c['requestId']??null)))throw new \InvalidArgumentException('Invalid lifecycle scope');
        return [$c['applicationId'],$c['subjectId']];
    }
    private function run(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function tx(callable $fn,bool $readOnly=false):mixed
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested lifecycle transaction');
        if($readOnly)$this->pdo->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        $this->pdo->beginTransaction();try{$r=$fn();$this->pdo->commit();return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function request(array|false $r):?array{return $r?['requestId'=>$r['request_id'],'requestedAt'=>(int)$r['requested_at'],'accountStatus'=>$r['status']]:null;}
    public function exportMetadata(array $scope):?array{return $this->snapshot($scope,false);}
    public function exportPersonalSnapshot(array $scope):?array{return $this->snapshot($scope,true);}
    private function snapshot(array $scope,bool $personal):?array
    {
        $a=self::args($scope);
        return $this->tx(function()use($a,$personal):?array{
            $r=$this->run('SELECT subject_id,login,display_name,status,created_at,updated_at FROM shared_auth_accounts WHERE application_id=? AND subject_id=?',$a)->fetch(\PDO::FETCH_ASSOC);
            if(!$r)return null;
            $providers=$this->run('SELECT provider,created_at FROM shared_auth_external_identities WHERE application_id=? AND subject_id=? ORDER BY provider',$a)->fetchAll(\PDO::FETCH_ASSOC);
            $contacts=$this->run('SELECT channel,is_primary,verified_at,created_at,updated_at'.($personal?',contact_id,contact_envelope':'').' FROM shared_auth_contacts WHERE application_id=? AND subject_id=? ORDER BY channel,contact_id LIMIT 10001',$a)->fetchAll(\PDO::FETCH_ASSOC);
            if(count($contacts)>10000)throw new \RuntimeException('Account export limit exceeded');
            $profile=$personal?$this->run('SELECT schema_version,profile_envelope FROM shared_auth_profiles WHERE application_id=? AND subject_id=?',$a)->fetch(\PDO::FETCH_ASSOC):false;
            $consents=$this->run('SELECT purpose,document_version,accepted_at,withdrawn_at FROM shared_auth_consents WHERE application_id=? AND subject_id=? ORDER BY purpose,document_version',$a)->fetchAll(\PDO::FETCH_ASSOC);
            return ['schemaVersion'=>1,'scope'=>'auth_metadata',...($personal?['profileRecord'=>$profile?['schemaVersion'=>(int)$profile['schema_version'],'envelope'=>json_decode($profile['profile_envelope'],true,16,JSON_THROW_ON_ERROR)]:null]:[]),'account'=>['subjectId'=>$r['subject_id'],'login'=>$r['login'],'displayName'=>$r['display_name'],'status'=>$r['status'],'createdAt'=>(int)$r['created_at'],'updatedAt'=>(int)$r['updated_at']],
                'providers'=>array_map(static fn($x)=>['provider'=>$x['provider'],'createdAt'=>(int)$x['created_at']],$providers),
                'contacts'=>array_map(static fn($x)=>['channel'=>$x['channel'],'isPrimary'=>(bool)$x['is_primary'],'verifiedAt'=>$x['verified_at']===null?null:(int)$x['verified_at'],'createdAt'=>(int)$x['created_at'],'updatedAt'=>(int)$x['updated_at'],...($personal?['contactId'=>$x['contact_id'],'envelope'=>json_decode($x['contact_envelope'],true,16,JSON_THROW_ON_ERROR)]:[])],$contacts),
                'consents'=>array_map(static fn($x)=>['purpose'=>$x['purpose'],'documentVersion'=>$x['document_version'],'acceptedAt'=>(int)$x['accepted_at'],'withdrawnAt'=>$x['withdrawn_at']===null?null:(int)$x['withdrawn_at']],$consents)];
        },true);
    }
    public function freeze(array $scope):?array
    {
        $a=self::args($scope,true);
        return $this->tx(function()use($a,$scope):?array{
            $row=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',$a)->fetch(\PDO::FETCH_ASSOC);
            if(!$row)return null;
            $this->run("UPDATE shared_auth_accounts SET status='disabled',updated_at=GREATEST(updated_at,UNIX_TIMESTAMP()) WHERE application_id=? AND subject_id=?",$a);
            $this->run('DELETE FROM shared_auth_sessions WHERE application_id=? AND subject_id=?',$a);
            $this->run('DELETE FROM shared_auth_password_resets WHERE application_id=? AND subject_id=?',$a);
            $this->run('INSERT INTO shared_auth_deletion_requests(application_id,subject_id,request_id,requested_at) VALUES(?,?,?,UNIX_TIMESTAMP()) ON DUPLICATE KEY UPDATE request_id=request_id',[...$a,$scope['requestId']]);
            return self::request($this->run("SELECT request_id,requested_at,'disabled' AS status FROM shared_auth_deletion_requests WHERE application_id=? AND subject_id=?",$a)->fetch(\PDO::FETCH_ASSOC));
        });
    }
    public function getRequest(array $scope):?array
    {
        return self::request($this->run('SELECT d.request_id,d.requested_at,a.status FROM shared_auth_deletion_requests d JOIN shared_auth_accounts a ON a.application_id=d.application_id AND a.subject_id=d.subject_id WHERE d.application_id=? AND d.subject_id=?',self::args($scope))->fetch(\PDO::FETCH_ASSOC));
    }
    public function erase(array $scope):bool
    {
        $a=self::args($scope,true);
        return $this->tx(function()use($a,$scope):bool{
            $row=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',$a)->fetch(\PDO::FETCH_ASSOC);
            if(($row['status']??null)!=='disabled')return false;
            $d=$this->run('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=? AND subject_id=?',$a)->fetch(\PDO::FETCH_ASSOC);
            if(($d['request_id']??null)!==$scope['requestId'])return false;
            if($this->run('SELECT 1 FROM shared_auth_preservation_holds WHERE application_id=? AND subject_id=? LIMIT 1',$a)->fetchColumn()!==false)return false;
            $progress=$this->run('SELECT step_index,step_count FROM shared_auth_deletion_progress WHERE application_id=? AND subject_id=? AND request_id=? FOR UPDATE',[...$a,$scope['requestId']])->fetch(\PDO::FETCH_ASSOC);
            if($progress&&(int)$progress['step_index']!==(int)$progress['step_count'])return false;
            if($this->finalEraseGuard!==null&&($this->finalEraseGuard)($scope,$this->pdo)!==true)return false;
            $this->run('DELETE FROM shared_auth_sessions WHERE application_id=? AND subject_id=?',$a);
            return $this->run('DELETE FROM shared_auth_accounts WHERE application_id=? AND subject_id=?',$a)->rowCount()===1;
        });
    }
}
