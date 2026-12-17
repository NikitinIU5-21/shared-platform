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
    private function tx(array $c,bool $create,callable $fn,bool $restart=false):mixed
    {
        if(!ContactLookupStaging::validId($c['applicationId']??null)||!ContactLookupStaging::hex($c['sourceTag']??null)||!ContactLookupStaging::hex($c['targetTag']??null)||$c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid staging scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested staging transaction');
        $this->pdo->beginTransaction();try{
            if($create)$this->run('INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag) VALUES(?,?,?) ON DUPLICATE KEY UPDATE application_id=application_id',[$c['applicationId'],$c['sourceTag'],$c['targetTag']]);
            $m=$this->run('SELECT source_tag,target_tag,active_index,consolidation_state,consolidation_total,consolidation_moved FROM shared_auth_contact_lookup_campaigns WHERE application_id=? FOR UPDATE',[$c['applicationId']])->fetch(\PDO::FETCH_ASSOC);
            if(!$restart&&$m&&($m['source_tag']!==$c['sourceTag']||$m['target_tag']!==$c['targetTag']))throw new \RuntimeException('Contact lookup campaign mismatch');
            $r=$fn($c['applicationId'],$m?:null);$this->pdo->commit();return $r;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private const JOIN_SQL=' FROM shared_auth_contacts c LEFT JOIN shared_auth_contact_lookup_shadow s ON s.application_id=c.application_id AND s.contact_id=c.contact_id';
    private const VALID='s.contact_id IS NOT NULL AND s.channel=c.channel AND s.source_digest=c.lookup_digest';
    public function restartCampaign(array $c):array
    {
        return $this->tx($c,false,function($app,$m)use($c){
            if(!$m||$m['consolidation_state']!=='done'||$m['active_index']!=='target'||$m['target_tag']!==$c['sourceTag']||$m['source_tag']===$c['targetTag']||(string)$m['consolidation_moved']!==(string)$m['consolidation_total'])throw new \RuntimeException('Contact campaign restart mismatch');
            if($this->run('SELECT 1 FROM shared_auth_contact_lookup_shadow WHERE application_id=? LIMIT 1',[$app])->fetchColumn()!==false)throw new \RuntimeException('Contact campaign shadow not empty');
            $this->run("UPDATE shared_auth_contact_lookup_campaigns SET source_tag=?,target_tag=?,active_index='source',consolidation_state='none',consolidation_total=0,consolidation_moved=0,require_key_tag=1 WHERE application_id=?",[$c['sourceTag'],$c['targetTag'],$app]);
            return ['activeIndex'=>'source','state'=>'none'];
        },true);
    }
    public function count(array $c):array{return $this->tx($c,false,function($app){
        $r=$this->run('SELECT count(*) AS total,COALESCE(SUM(CASE WHEN '.self::VALID.' THEN 1 ELSE 0 END),0) AS prepared'.self::JOIN_SQL.' WHERE c.application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC);
        $total=(int)$r['total'];$prepared=(int)$r['prepared'];return ['total'=>$total,'prepared'=>$prepared,'remaining'=>$total-$prepared];
    });}
    public function onlineStatus(array $c):array{return $this->tx($c,false,static fn($app,$m)=>['activeIndex'=>$m['active_index']??null]);}
    public function consolidationStatus(array $c):array{return $this->tx($c,false,static fn($app,$m)=>['state'=>$m['consolidation_state']??null,'total'=>(int)($m['consolidation_total']??0),'moved'=>(int)($m['consolidation_moved']??0)]);}
    public function beginConsolidation(array $c):array
    {
        return $this->tx($c,false,function($app,$m){
            if(!$m||$m['active_index']!=='target'||$m['consolidation_state']!=='none')throw new \RuntimeException('Contact consolidation state mismatch');
            $r=$this->run('SELECT count(*) AS total,COALESCE(SUM(CASE WHEN '.self::VALID.' THEN 1 ELSE 0 END),0) AS prepared'.self::JOIN_SQL.' WHERE c.application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC);
            if((string)$r['total']!==(string)$r['prepared'])throw new \RuntimeException('Contact lookup staging incomplete');
            $total=(int)$r['total'];
            $this->run("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='running',consolidation_total=?,consolidation_moved=0 WHERE application_id=?",[$total,$app]);
            return ['state'=>'running','total'=>$total,'moved'=>0];
        });
    }
    public function consolidateOne(array $c,\Closure $transform):bool
    {
        return $this->tx($c,false,function($app,$m)use($transform){
            if(($m['consolidation_state']??null)!=='running')throw new \RuntimeException('Contact consolidation state mismatch');
            $r=$this->run('SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,s.source_digest,s.target_digest,s.channel AS shadow_channel FROM shared_auth_contacts c JOIN shared_auth_contact_lookup_shadow s ON s.application_id=c.application_id AND s.contact_id=c.contact_id WHERE c.application_id=? ORDER BY c.contact_id LIMIT 1 FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
            if(!$r)return false;
            if(!ContactLookupStaging::hex($r['target_digest'])||$r['lookup_digest']!==$r['source_digest']||$r['channel']!==$r['shadow_channel']||$transform(['contactId'=>$r['contact_id'],'subjectId'=>$r['subject_id'],'channel'=>$r['channel'],'lookupDigest'=>$r['lookup_digest'],'envelope'=>json_decode($r['contact_envelope'],true,16,JSON_THROW_ON_ERROR)])!==$r['target_digest'])throw new \RuntimeException('Contact consolidation digest mismatch');
            if($this->run('UPDATE shared_auth_contacts SET lookup_digest=? WHERE application_id=? AND contact_id=?',[$r['target_digest'],$app,$r['contact_id']])->rowCount()!==1)throw new \RuntimeException('Contact consolidation write failed');
            if($this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$app,$r['contact_id']])->rowCount()!==1)throw new \RuntimeException('Contact consolidation shadow missing');
            $this->run('UPDATE shared_auth_contact_lookup_campaigns SET consolidation_moved=consolidation_moved+1 WHERE application_id=?',[$app]);return true;
        });
    }
    public function finishConsolidation(array $c):array
    {
        return $this->tx($c,false,function($app,$m){
            if(($m['consolidation_state']??null)!=='running'||(string)$m['consolidation_moved']!==(string)$m['consolidation_total'])throw new \RuntimeException('Contact consolidation incomplete');
            $total=$this->run('SELECT count(*) FROM shared_auth_contacts WHERE application_id=?',[$app])->fetchColumn();
            if((string)$total!==(string)$m['consolidation_total']||$this->run('SELECT 1 FROM shared_auth_contact_lookup_shadow WHERE application_id=? LIMIT 1',[$app])->fetchColumn()!==false)throw new \RuntimeException('Contact consolidation incomplete');
            $this->run("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='done' WHERE application_id=?",[$app]);
            return ['state'=>'done','total'=>(int)$total,'moved'=>(int)$total];
        });
    }
    public function activateIndex(array $c):array
    {
        if(!in_array($c['expectedActiveIndex']??null,['source','target'],true)||!in_array($c['activeIndex']??null,['source','target'],true)||$c['activeIndex']===$c['expectedActiveIndex'])throw new \InvalidArgumentException('Invalid online cutover');
        return $this->tx($c,false,function($app,$m)use($c){
            if(!$m||$m['consolidation_state']!=='none'||$m['active_index']!==$c['expectedActiveIndex'])throw new \RuntimeException('Contact active index changed');
            if($c['activeIndex']==='target'){
                $r=$this->run('SELECT count(*) AS total,COALESCE(SUM(CASE WHEN '.self::VALID.' THEN 1 ELSE 0 END),0) AS prepared'.self::JOIN_SQL.' WHERE c.application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC);
                if((string)$r['total']!==(string)$r['prepared'])throw new \RuntimeException('Contact lookup staging incomplete');
            }
            $this->run('UPDATE shared_auth_contact_lookup_campaigns SET active_index=? WHERE application_id=?',[$c['activeIndex'],$app]);
            return ['activeIndex'=>$c['activeIndex']];
        });
    }
    public function switchIndex(array $c,\Closure $transform):array
    {
        if(!is_int($c['expectedCount']??null)||$c['expectedCount']<0||$c['expectedCount']>500)throw new \InvalidArgumentException('Invalid contact lookup cutover');
        return $this->tx($c,false,function($app,$campaign)use($c,$transform){
            if(!$campaign)throw new \RuntimeException('Contact lookup campaign missing');
            if($campaign['consolidation_state']!=='none'||$campaign['active_index']!=='source')throw new \RuntimeException('Online target index active');
            $rows=$this->run('SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,s.source_digest,s.target_digest,s.channel AS shadow_channel'.self::JOIN_SQL.' WHERE c.application_id=? ORDER BY c.contact_id LIMIT 501 FOR UPDATE',[$app])->fetchAll(\PDO::FETCH_ASSOC);
            if(count($rows)!==$c['expectedCount'])throw new \RuntimeException('Contact lookup cutover count mismatch');
            foreach($rows as $r){
                if(!ContactLookupStaging::hex($r['target_digest'])||$r['source_digest']!==$r['lookup_digest']||$r['shadow_channel']!==$r['channel'])throw new \RuntimeException('Contact lookup staging incomplete');
                $e=$this->run('SELECT contact_envelope FROM shared_auth_contacts WHERE application_id=? AND contact_id=? FOR UPDATE',[$app,$r['contact_id']])->fetchColumn();
                if($transform(['contactId'=>$r['contact_id'],'subjectId'=>$r['subject_id'],'channel'=>$r['channel'],'lookupDigest'=>$r['lookup_digest'],'envelope'=>json_decode($e,true,16,JSON_THROW_ON_ERROR)])!==$r['target_digest'])throw new \RuntimeException('Contact lookup target digest mismatch');
            }
            $this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=?',[$app]);
            foreach($rows as $r){
                if($this->run('UPDATE shared_auth_contacts SET lookup_digest=? WHERE application_id=? AND contact_id=? AND lookup_digest=?',[$r['target_digest'],$app,$r['contact_id'],$r['lookup_digest']])->rowCount()!==1)throw new \RuntimeException('Contact lookup cutover write failed');
                $this->run('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES(?,?,?,?,?)',[$app,$r['contact_id'],$r['channel'],$r['target_digest'],$r['lookup_digest']]);
            }
            $check=$this->run('SELECT count(*) AS total,COALESCE(SUM(CASE WHEN '.self::VALID.' THEN 1 ELSE 0 END),0) AS prepared'.self::JOIN_SQL.' WHERE c.application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC);
            if((int)$check['total']!==$c['expectedCount']||(int)$check['prepared']!==$c['expectedCount'])throw new \RuntimeException('Contact lookup changed during cutover');
            $this->run('UPDATE shared_auth_contact_lookup_campaigns SET source_tag=?,target_tag=? WHERE application_id=?',[$c['targetTag'],$c['sourceTag'],$app]);
            return ['switched'=>count($rows)];
        });
    }
    public function stageOne(array $c,\Closure $transform):bool{return $this->tx($c,true,function($app,$m)use($transform){
        if(($m['consolidation_state']??null)!=='none'||($m['active_index']??null)!=='source')throw new \RuntimeException('Online target index active');
        $r=$this->run('SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope'.self::JOIN_SQL.' WHERE c.application_id=? AND ('.self::VALID.') IS NOT TRUE ORDER BY c.contact_id LIMIT 1 FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
        if(!$r)return false;
        $d=$transform(['contactId'=>$r['contact_id'],'subjectId'=>$r['subject_id'],'channel'=>$r['channel'],'lookupDigest'=>$r['lookup_digest'],'envelope'=>json_decode($r['contact_envelope'],true,16,JSON_THROW_ON_ERROR)]);
        if(!ContactLookupStaging::hex($d))throw new \RuntimeException('Invalid target digest');
        $this->run('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?',[$app,$r['contact_id']]);
        $this->run('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES(?,?,?,?,?)',[$app,$r['contact_id'],$r['channel'],$r['lookup_digest'],$d]);return true;
    });}
}
