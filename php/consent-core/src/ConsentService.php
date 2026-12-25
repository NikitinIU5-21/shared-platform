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
}
