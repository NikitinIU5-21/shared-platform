<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
final class PipelineService {
 public function __construct(private string $applicationId,private PdoPipelineStore $store,private Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/',$v))throw new RuntimeException('Invalid CRM identifier');return $v;
 }
 private static function title(mixed $v):string{
  if(!is_string($v)||!preg_match('//u',$v)||trim($v)===''||strlen(iconv('UTF-8','UTF-16LE',trim($v)))>400)throw new RuntimeException('Invalid CRM title');return trim($v);
 }
 private static function uuid():string{
  $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);return vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));
 }
 private function scope(array $ctx,string $action,array $fields):array{
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'action'=>$action]+$fields;
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM pipeline denied');return $s;
 }
 public function createPipeline(array $ctx,array $input):array{
  $stages=$input['stages']??null;
  if(!is_array($stages)||!array_is_list($stages)||count($stages)<1||count($stages)>100)throw new RuntimeException('Invalid CRM stages');
  $rows=[];$open=false;
  foreach($stages as $position=>$s){
   if(!is_array($s)||!in_array($s['outcome']??null,['open','won','lost'],true))throw new RuntimeException('Invalid CRM outcome');
   $open=$open||$s['outcome']==='open';
   $rows[]=['stageId'=>self::uuid(),'title'=>self::title($s['title']??null),'position'=>$position,'outcome'=>$s['outcome']];
  }
  if(!$open)throw new RuntimeException('CRM open stage required');
  return $this->store->createPipeline($this->scope($ctx,'pipeline.create',['pipelineId'=>self::uuid(),'title'=>self::title($input['title']??null),'stages'=>$rows]));
 }
 public function updatePipeline(array $ctx,string $pipelineId,int $expectedRevision,array $input):array{
  if($expectedRevision<1||$expectedRevision>=9007199254740991)throw new RuntimeException('Invalid CRM pipeline revision');
  $stages=$input['stages']??null;
  if(!is_bool($input['active']??null)||!is_array($stages)||!array_is_list($stages)||count($stages)<1||count($stages)>100)throw new RuntimeException('Invalid CRM pipeline configuration');
  $rows=[];$seen=[];$open=false;
  foreach($stages as $position=>$s){
   if(!is_array($s)||!is_bool($s['active']??null)||!in_array($s['outcome']??null,['open','won','lost'],true)||!array_key_exists('stageId',$s))throw new RuntimeException('Invalid CRM stage configuration');
   $id=$s['stageId']===null?self::uuid():self::id($s['stageId']);
   if(isset($seen[$id]))throw new RuntimeException('Duplicate CRM stage');
   $seen[$id]=true;$open=$open||($s['active']&&$s['outcome']==='open');
   $rows[]=['stageId'=>$id,'title'=>self::title($s['title']??null),'position'=>$position,'outcome'=>$s['outcome'],'active'=>$s['active']];
  }
  if($input['active']&&!$open)throw new RuntimeException('CRM active open stage required');
  return $this->store->updatePipeline($this->scope($ctx,'pipeline.update',['pipelineId'=>self::id($pipelineId),'expectedRevision'=>$expectedRevision,'title'=>self::title($input['title']??null),'active'=>$input['active'],'stages'=>$rows]));
 }
 public function createDeal(array $ctx,string $contactId,string $pipelineId,string $stageId):array{
  return $this->store->createDeal($this->scope($ctx,'deal.create',['dealId'=>self::uuid(),'contactId'=>self::id($contactId),'pipelineId'=>self::id($pipelineId),'stageId'=>self::id($stageId)]));
 }
 public function moveDeal(array $ctx,string $dealId,string $stageId,int $expectedRevision):array{
  if($expectedRevision<1||$expectedRevision>=9007199254740991)throw new RuntimeException('Invalid CRM deal revision');
  return $this->store->moveDeal($this->scope($ctx,'deal.move',['dealId'=>self::id($dealId),'stageId'=>self::id($stageId),'expectedRevision'=>$expectedRevision]));
 }
}
