<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoContactLookupStagingStore implements ContactLookupStagingStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,bool $create,callable $fn):mixed
    {
        if(!ContactLookupStaging::validId($c['applicationId']??null)||!ContactLookupStaging::hex($c['sourceTag']??null)||!ContactLookupStaging::hex($c['targetTag']??null)||$c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid staging scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested staging transaction');
        $this->pdo->beginTransaction();try{
            if($create)$this->run('INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag) VALUES(?,?,?) ON DUPLICATE KEY UPDATE application_id=application_id',[$c['applicationId'],$c['sourceTag'],$c['targetTag']]);
            $m=$this->run('SELECT source_tag,target_tag FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR UPDATE',[$c['applicationId']])->fetch(\PDO::FETCH_ASSOC);
            if($m&&($m['source_tag']!==$c['sourceTag']||$m['target_tag']!==$c['targetTag']))throw new \RuntimeException('Contact lookup campaign mismatch');
            $r=$fn($c['applicationId']);$this->pdo->commit();return $r;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private const JOIN_SQL=' FROM shared_auth_contacts c LEFT JOIN shared_auth_contact_lookup_shadow s ON s.application_id=c.application_id AND s.contact_id=c.contact_id';
    private const VALID='s.contact_id IS NOT NULL AND s.channel=c.channel AND s.source_digest=c.lookup_digest';
    public function count(array $c):array{return $this->tx($c,false,function($app){
        $r=$this->run('SELECT count(*) AS total,COALESCE(SUM(CASE WHEN '.self::VALID.' THEN 1 ELSE 0 END),0) AS prepared'.self::JOIN_SQL.' WHERE c.application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC);
        $total=(int)$r['total'];$prepared=(int)$r['prepared'];return ['total'=>$total,'prepared'=>$prepared,'remaining'=>$total-$prepared];
    });}
    public function stageOne(array $c,\Closure $transform):bool{return $this->tx($c,true,function($app)use($transform){
        $r=$this->run('SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope'.self::JOIN_SQL.' WHERE c.application_id=? AND ('.self::VALID.') IS NOT TRUE ORDER BY c.contact_id LIMIT 1 FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
        if(!$r)return false;
        $d=$transform(['contactId'=>$r['contact_id'],'subjectId'=>$r['subject_id'],'channel'=>$r['channel'],'lookupDigest'=>$r['lookup_digest'],'envelope'=>json_decode($r['contact_envelope'],true,16,JSON_THROW_ON_ERROR)]);
        if(!ContactLookupStaging::hex($d))throw new \RuntimeException('Invalid target digest');
        $this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$app,$r['contact_id']]);
        $this->run('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES(?,?,?,?,?)',[$app,$r['contact_id'],$r['channel'],$r['lookup_digest'],$d]);return true;
    });}
}
