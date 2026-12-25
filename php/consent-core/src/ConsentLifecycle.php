<?php
declare(strict_types=1);
namespace SharedPlatform\Consent;

/** Trusted lifecycle worker only. Host must enforce legal retention and write barrier. */
final class ConsentLifecycle
{
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        new DocumentRegistry($pdo,$applicationId);
    }
    private function validate(string $subject,int $limit):void
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$subject)||$limit<1||$limit>500)
            throw new \InvalidArgumentException('Invalid lifecycle arguments');
    }
    public function exportPage(string $subject,int $after=0,int $limit=100):array
    {
        $this->validate($subject,$limit);
        if($after<0)throw new \InvalidArgumentException('Invalid cursor');
        $q=$this->pdo->prepare('SELECT e.event_id,e.document_type,e.document_version,e.event_type,e.occurred_at,v.document_digest FROM shared_consent_events e JOIN shared_consent_document_versions v ON v.application_id=e.application_id AND v.document_type=e.document_type AND v.document_version=e.document_version WHERE e.application_id=? AND e.subject_id=? AND e.event_id>? ORDER BY e.event_id LIMIT '. $limit);
        $q->execute([$this->applicationId,$subject,$after]);
        return $q->fetchAll(\PDO::FETCH_ASSOC);
    }
    public function eraseBatch(string $subject,\Closure $canErase,int $limit=100):int
    {
        $this->validate($subject,$limit);
        if(!$this->pdo->inTransaction())throw new \LogicException('Lifecycle transaction required');
        if($canErase($this->applicationId,$subject)!==true)throw new \RuntimeException('Erasure not authorized');
        $q=$this->pdo->prepare('DELETE FROM shared_consent_events WHERE application_id=? AND subject_id=? ORDER BY event_id LIMIT '.$limit);
        $q->execute([$this->applicationId,$subject]);
        return $q->rowCount();
    }
    public function isEmpty(string $subject):bool
    {
        $this->validate($subject,1);
        $q=$this->pdo->prepare('SELECT 1 FROM shared_consent_events WHERE application_id=? AND subject_id=? LIMIT 1');
        $q->execute([$this->applicationId,$subject]);
        return $q->fetchColumn()===false;
    }
}
