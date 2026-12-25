<?php
declare(strict_types=1);
namespace SharedPlatform\Consent;

final class DocumentRegistry
{
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))
            throw new \InvalidArgumentException('Invalid registry configuration');
    }
    private function run(string $sql,array $args):\PDOStatement
    {
        $stmt=$this->pdo->prepare($sql);$stmt->execute($args);return $stmt;
    }
    public function publish(string $type,string $version,string $digest,bool $required):void
    {
        foreach([$type,$version] as $id)if(!preg_match('/\A[a-zA-Z0-9._-]{1,64}\z/D',$id))throw new \InvalidArgumentException('Invalid document identifier');
        if(!preg_match('/\A[a-f0-9]{64}\z/D',$digest))throw new \InvalidArgumentException('Invalid digest');
        if($this->pdo->inTransaction())throw new \LogicException('Nested publication');
        $this->pdo->beginTransaction();
        try{
            $key=[$this->applicationId,$type];
            $this->run('INSERT INTO shared_consent_documents(application_id,document_type) VALUES (?,?) ON DUPLICATE KEY UPDATE document_type=document_type',$key);
            $this->run('SELECT document_type FROM shared_consent_documents WHERE application_id=? AND document_type=? FOR UPDATE',$key);
            $existing=$this->run('SELECT document_digest FROM shared_consent_document_versions WHERE application_id=? AND document_type=? AND document_version=?',[...$key,$version])->fetchColumn();
            if($existing!==false&&!hash_equals($existing,$digest))throw new \DomainException('Immutable document version');
            if($existing===false)$this->run('INSERT INTO shared_consent_document_versions(application_id,document_type,document_version,document_digest,published_at) VALUES (?,?,?,?,UNIX_TIMESTAMP())',[...$key,$version,$digest]);
            $this->run('UPDATE shared_consent_documents SET current_version=?,required_for_registration=? WHERE application_id=? AND document_type=?',[$version,(int)$required,...$key]);
            $this->pdo->commit();
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function current():array
    {
        return $this->run('SELECT d.document_type,d.required_for_registration,v.document_version,v.document_digest FROM shared_consent_documents d JOIN shared_consent_document_versions v ON v.application_id=d.application_id AND v.document_type=d.document_type AND v.document_version=d.current_version WHERE d.application_id=? ORDER BY d.document_type',[$this->applicationId])->fetchAll(\PDO::FETCH_ASSOC);
    }
}
