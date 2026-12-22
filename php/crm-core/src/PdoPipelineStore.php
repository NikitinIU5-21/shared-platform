<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use RuntimeException;
use Throwable;
final class PdoPipelineStore {
 private string $clock;
 public function __construct(private PDO $db){
  $driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($driver,['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported CRM PDO configuration');
  $this->clock=$driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
 }
 private function q(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 private function tx(\Closure $work):array{
  if($this->db->inTransaction())throw new RuntimeException('CRM requires independent transaction');
  $this->db->beginTransaction();
  try{$r=$work();$this->db->commit();return $r;}catch(Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 private function scope(array $s):array{return [$s['applicationId'],$s['workspaceId']];}
 private function contact(array $s,string $id):void{
  if($this->q("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",[...$this->scope($s),$id])->fetchColumn()===false)throw new RuntimeException('CRM active contact required');
 }
 private function stage(array $s,string $pipeline,bool $initial):void{
  $r=$this->q('SELECT st.outcome FROM crm_pipeline_stages st JOIN crm_pipelines p USING(application_id,workspace_id,pipeline_id) WHERE st.application_id=? AND st.workspace_id=? AND st.pipeline_id=? AND st.stage_id=? AND st.active=true AND p.active=true FOR UPDATE',[...$this->scope($s),$pipeline,$s['stageId']])->fetchColumn();
  if($r===false||($initial&&$r!=='open'))throw new RuntimeException('CRM active eligible stage required');
 }
 private function audit(array $s,string $pipeline,?string $previous,int $revision):void{
  $this->q("INSERT INTO crm_deal_audit(application_id,workspace_id,deal_id,pipeline_id,actor_id,previous_stage_id,stage_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,{$this->clock})",[...$this->scope($s),$s['dealId'],$pipeline,$s['actorId'],$previous,$s['stageId'],$s['action'],$revision]);
 }
 public function createPipeline(array $s):array{return $this->tx(function()use($s){
  $this->q('INSERT INTO crm_pipelines(application_id,workspace_id,pipeline_id,title,active,revision) VALUES(?,?,?,?,true,1)',[...$this->scope($s),$s['pipelineId'],$s['title']]);
  foreach($s['stages'] as $st)$this->q('INSERT INTO crm_pipeline_stages(application_id,workspace_id,pipeline_id,stage_id,title,position,outcome,active) VALUES(?,?,?,?,?,?,?,true)',[...$this->scope($s),$s['pipelineId'],$st['stageId'],$st['title'],$st['position'],$st['outcome']]);
  return ['pipelineId'=>$s['pipelineId'],'title'=>$s['title'],'stages'=>$s['stages'],'revision'=>1];
 });}
 public function createDeal(array $s):array{return $this->tx(function()use($s){
  $this->contact($s,$s['contactId']);$this->stage($s,$s['pipelineId'],true);
  $this->q("INSERT INTO crm_deals(application_id,workspace_id,deal_id,contact_id,pipeline_id,stage_id,revision,updated_at) VALUES(?,?,?,?,?,?,1,{$this->clock})",[...$this->scope($s),$s['dealId'],$s['contactId'],$s['pipelineId'],$s['stageId']]);
  $this->audit($s,$s['pipelineId'],null,1);
  return ['dealId'=>$s['dealId'],'contactId'=>$s['contactId'],'pipelineId'=>$s['pipelineId'],'stageId'=>$s['stageId'],'revision'=>1];
 });}
 public function moveDeal(array $s):array{return $this->tx(function()use($s){
  $d=$this->q('SELECT contact_id,pipeline_id,stage_id,revision FROM crm_deals WHERE application_id=? AND workspace_id=? AND deal_id=? FOR UPDATE',[...$this->scope($s),$s['dealId']])->fetch(PDO::FETCH_ASSOC);
  if(!$d||(int)$d['revision']!==$s['expectedRevision'])throw new RuntimeException('CRM deal revision conflict');
  $this->contact($s,$d['contact_id']);$this->stage($s,$d['pipeline_id'],false);
  if($d['stage_id']===$s['stageId'])throw new RuntimeException('CRM stage unchanged');
  $next=$s['expectedRevision']+1;
  $this->q("UPDATE crm_deals SET stage_id=?,revision=?,updated_at={$this->clock} WHERE application_id=? AND workspace_id=? AND deal_id=?",[$s['stageId'],$next,...$this->scope($s),$s['dealId']]);
  $this->audit($s,$d['pipeline_id'],$d['stage_id'],$next);
  return ['dealId'=>$s['dealId'],'contactId'=>$d['contact_id'],'pipelineId'=>$d['pipeline_id'],'stageId'=>$s['stageId'],'revision'=>$next];
 });}
}
