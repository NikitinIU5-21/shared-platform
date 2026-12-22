<?php
declare(strict_types=1);
foreach(['ContactStore','ContactService','PdoContactStore'] as $class)require __DIR__.'/../src/'.$class.'.php';
use SharedPlatform\Crm\ContactService;
use SharedPlatform\Crm\PdoContactStore;
function check(bool $ok):void{if(!$ok)throw new RuntimeException('CRM assertion failed');}
function denied(Closure $work):void{try{$work();}catch(RuntimeException $e){return;}throw new RuntimeException('Expected rejection');}
foreach(['PG','MYSQL'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');
 if(!$dsn)throw new RuntimeException('Missing test DSN '.$engine);
 $db=new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
 $schema=$engine==='PG'?'postgresql':'mysql';
 foreach(['.sql','-audit.sql'] as $suffix)$db->exec(file_get_contents(__DIR__.'/../../../packages/crm-core/schema/'.$schema.$suffix));
 $app='crm-php-'.bin2hex(random_bytes(12));$ctx=['workspaceId'=>'studio-a','actorId'=>'staff'];
 $store=new PdoContactStore($db);$crm=new ContactService($app,$store,fn($s)=>$s['actorId']==='staff');
 try{
  $c=$crm->create($ctx,['displayName'=>'Synthetic student']);
  check($crm->get(array_replace($ctx,['workspaceId'=>'studio-b']),$c['id'])===null);
  check((new ContactService('foreign-'.$app,$store,fn()=>true))->get($ctx,$c['id'])===null);
  denied(fn()=>$crm->get(array_replace($ctx,['actorId'=>'guest']),$c['id']));
  check($crm->update($ctx,$c['id'],1,['displayName'=>'Updated'])['revision']===2);
  denied(fn()=>$crm->update($ctx,$c['id'],1,['displayName'=>'Stale']));
  $q=$db->prepare("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES(?,?,?,?,'contact.update',3)");
  $q->execute([$app,$ctx['workspaceId'],$c['id'],$ctx['actorId']]);
  denied(fn()=>$crm->update($ctx,$c['id'],2,['displayName'=>'Rollback']));
  check($crm->get($ctx,$c['id'])['displayName']==='Updated');
  $db->prepare('DELETE FROM crm_contact_audit WHERE application_id=? AND revision=3')->execute([$app]);
  check($crm->archive($ctx,$c['id'],2)['status']==='archived');
  check(count($crm->list($ctx)['entries'])===1);
 }finally{foreach(['crm_contact_audit','crm_contacts'] as $table)$db->prepare("DELETE FROM $table WHERE application_id=?")->execute([$app]);}
 echo "CRM $engine passed\n";
}
