<?php
declare(strict_types=1);
namespace SharedPlatform\Consent;

final class ConsentService
{
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        new DocumentRegistry($pdo,$applicationId);
    }
    private function run(string $sql,array $args):\PDOStatement
    {
        $stmt=$this->pdo->prepare($sql);$stmt->execute($args);return $stmt;
    }
    /** Trusted caller owns the registration transaction and subject authorization. */
    public function acceptRegistration(string $subjectId,array $input):void
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Registration transaction required');
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$subjectId))throw new \InvalidArgumentException('Invalid subject');
        $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$this->applicationId,$subjectId])->fetchColumn();
        if(!in_array($status,['pending','active'],true))throw new \RuntimeException('Account unavailable for consent acceptance');
        $rows=$this->run('SELECT document_type,current_version,required_for_registration FROM shared_consent_documents WHERE application_id=? ORDER BY document_type FOR UPDATE',[$this->applicationId])->fetchAll(\PDO::FETCH_ASSOC);
        if(!$rows)throw new \RuntimeException('Documents not configured');
        $accepted=[];
        foreach($rows as $row){
            $type=$row['document_type'];$version=$row['current_version'];$choice=$input[$type]??null;
            if($version===null)throw new \RuntimeException('Document not published');
            if(!is_array($choice)||($choice['accepted']??null)!==true){
                if((int)$row['required_for_registration']===1)throw new \InvalidArgumentException('Required consent missing');
                continue;
            }
            if(($choice['version']??null)!==$version)throw new \InvalidArgumentException('Document version changed');
            $accepted[]=[$type,$version];
        }
        foreach($accepted as [$type,$version]){
            $last=$this->run('SELECT event_type,document_version FROM shared_consent_events WHERE application_id=? AND subject_id=? AND document_type=? ORDER BY event_id DESC LIMIT 1 FOR UPDATE',[$this->applicationId,$subjectId,$type])->fetch(\PDO::FETCH_ASSOC);
            if($last&&$last['event_type']==='accepted'&&$last['document_version']===$version)continue;
            $this->run("INSERT INTO shared_consent_events(application_id,subject_id,document_type,document_version,event_type,occurred_at) VALUES (?,?,?,?,'accepted',UNIX_TIMESTAMP())",[$this->applicationId,$subjectId,$type,$version]);
        }
    }
    /** Trusted caller must authorize the subject and own the transaction. */
    public function withdraw(string $subjectId,string $type):bool
    {
        if(!$this->pdo->inTransaction())throw new \LogicException('Transaction required');
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$subjectId))throw new \InvalidArgumentException('Invalid subject');
        $status=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$this->applicationId,$subjectId])->fetchColumn();
        if(!in_array($status,['pending','active','disabled'],true))return false;
        $doc=$this->run('SELECT document_type FROM shared_consent_documents WHERE application_id=? AND document_type=? FOR UPDATE',[$this->applicationId,$type])->fetchColumn();
        if($doc===false)return false;
        $last=$this->run('SELECT event_type,document_version FROM shared_consent_events WHERE application_id=? AND subject_id=? AND document_type=? ORDER BY event_id DESC LIMIT 1 FOR UPDATE',[$this->applicationId,$subjectId,$type])->fetch(\PDO::FETCH_ASSOC);
        if(!$last||$last['event_type']!=='accepted')return false;
        $this->run("INSERT INTO shared_consent_events(application_id,subject_id,document_type,document_version,event_type,occurred_at) VALUES (?,?,?,?,'withdrawn',UNIX_TIMESTAMP())",[$this->applicationId,$subjectId,$type,$last['document_version']]);
        return true;
    }
    public function status(string $subjectId):array
    {
        $rows=$this->run('SELECT d.document_type,d.current_version,d.required_for_registration,e.event_type,e.document_version AS accepted_version FROM shared_consent_documents d LEFT JOIN shared_consent_events e ON e.event_id=(SELECT MAX(x.event_id) FROM shared_consent_events x WHERE x.application_id=d.application_id AND x.document_type=d.document_type AND x.subject_id=?) WHERE d.application_id=? ORDER BY d.document_type',[$subjectId,$this->applicationId])->fetchAll(\PDO::FETCH_ASSOC);
        foreach($rows as &$row)$row['current_accepted']=$row['current_version']!==null&&$row['event_type']==='accepted'&&$row['accepted_version']===$row['current_version'];
        return $rows;
    }
    public function history(string $subjectId,int $before=PHP_INT_MAX,int $limit=100):array
    {
        if($limit<1||$limit>500||$before<1)throw new \InvalidArgumentException('Invalid pagination');
        return $this->run('SELECT event_id,document_type,document_version,event_type,occurred_at FROM shared_consent_events WHERE application_id=? AND subject_id=? AND event_id<? ORDER BY event_id DESC LIMIT '.(int)$limit,[$this->applicationId,$subjectId,$before])->fetchAll(\PDO::FETCH_ASSOC);
    }
}
