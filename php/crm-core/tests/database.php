<?php
declare(strict_types=1);
foreach(['ContactStore','ContactService','PdoContactStore','ContactPointCodec','DisplayNameCodec','ProtectedContactStore','PdoContactPointStore','ContactPointService','PdoAccountLinkStore','AccountLinkService','PdoAssignmentStore','AssignmentService','PdoPipelineStore','PipelineService','ActivityCodec','PdoActivityStore','ActivityService','TaskCodec','PdoTaskStore','TaskService','PdoTaskReminderStore'] as $class)require __DIR__.'/../src/'.$class.'.php';
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../../maintenance-barrier/src/PdoMysqlMaintenanceBarrier.php';
require __DIR__.'/../../maintenance-barrier/src/PdoMaintenanceScopeProvisioner.php';
require __DIR__.'/../../maintenance-barrier/src/PdoPostgresMaintenanceBarrier.php';
require __DIR__.'/../src/PdoDisplayNameMigration.php';
use SharedPlatform\Crm\ContactPointCodec;
use SharedPlatform\Crm\PdoContactPointStore;
use SharedPlatform\Crm\ContactPointService;
use SharedPlatform\Crm\ContactService;
use SharedPlatform\Crm\PdoContactStore;
function check(bool $ok):void{if(!$ok)throw new RuntimeException('CRM assertion failed');}
function denied(Closure $work):void{try{$work();}catch(RuntimeException $e){return;}throw new RuntimeException('Expected rejection');}
function rejected(Closure $work):void{try{$work();}catch(Throwable $e){return;}throw new RuntimeException('Expected lock rejection');}
foreach(['PG','MYSQL'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');
 if(!$dsn)throw new RuntimeException('Missing test DSN '.$engine);
 $db=new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
 $schema=$engine==='PG'?'postgresql':'mysql';
 if($engine==='MYSQL'){
  $db->exec(file_get_contents(__DIR__.'/../../../database/mysql/038_crm_core.sql'));
  $db->exec(file_get_contents(__DIR__.'/../../../database/mysql/039_maintenance_barrier_scope.sql'));
 }else{
  $db->exec(file_get_contents(__DIR__.'/../../../database/postgresql/039_crm_core.sql'));
  $db->exec(file_get_contents(__DIR__.'/../../../database/postgresql/040_maintenance_barrier_scope.sql'));
 }
 $app='crm-php-'.bin2hex(random_bytes(12));$ctx=['workspaceId'=>'studio-a','actorId'=>'staff'];
 $store=new PdoContactStore($db);$crm=new ContactService($app,$store,fn($s)=>$s['actorId']==='staff');
 try{
  $barrierScope=['applicationId'=>$app,'workspaceId'=>'barrier-studio'];
  $provisioner=new \SharedPlatform\MaintenanceBarrier\PdoMaintenanceScopeProvisioner($db);
  $provisioner->provision($app,'barrier-studio');
  $provisioner->provision($app,'barrier-studio');
  $provisioner->provision($app,$ctx['workspaceId']);
  $db->beginTransaction();
  $provisioner->provision($app,'rollback-studio');
  check($db->inTransaction());
  $db->rollBack();
  $q=$db->prepare('SELECT workspace_id FROM shared_maintenance_scope WHERE application_id=? AND workspace_id=?');
  $q->execute([$app,'rollback-studio']);check($q->fetchColumn()===false);
  $barrier=$engine==='MYSQL'
   ?new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($db,fn($s)=>true)
   :new \SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier($db,fn($s)=>true);
  check($barrier->withSharedTransaction($barrierScope,fn()=>$db->inTransaction())===true);
  check($barrier->withExclusiveTransaction($barrierScope,fn()=>$db->inTransaction())===true);
  try{$barrier->withSharedTransaction($barrierScope,function(){throw new RuntimeException('barrier rollback fixture');});throw new LogicException('Expected barrier rollback');}
  catch(RuntimeException $e){check($e->getMessage()==='barrier rollback fixture');}
  check(!$db->inTransaction());
  $deniedBarrier=$engine==='MYSQL'
   ?new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($db,fn($s)=>false)
   :new \SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier($db,fn($s)=>false);
  denied(fn()=>$deniedBarrier->withSharedTransaction($barrierScope,fn()=>true));
  // The chosen operation, not a caller-supplied action field, determines authorization.
  foreach([
   ['withSharedTransaction','maintenance.shared','withExclusiveTransaction','maintenance.exclusive'],
   ['withExclusiveTransaction','maintenance.exclusive','withSharedTransaction','maintenance.shared'],
  ] as [$allowMethod,$allowAction,$denyMethod,$denyAction]){
   $authorizedActions=[];
   $authorize=function(array $scope)use($db,$allowAction,&$authorizedActions):bool{
    check(!$db->inTransaction());
    $authorizedActions[]=$scope['action'];
    return $scope['action']===$allowAction;
   };
   $guard=$engine==='MYSQL'
    ?new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($db,$authorize)
    :new \SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier($db,$authorize);
   check($guard->$allowMethod($barrierScope+['action'=>$denyAction],fn()=>$db->inTransaction())===true);
   $entered=false;
   try{
    $guard->$denyMethod($barrierScope+['action'=>$allowAction],function()use(&$entered){$entered=true;return true;});
    throw new LogicException('Expected action-specific maintenance denial');
   }catch(RuntimeException $e){check($e->getMessage()==='Maintenance denied');}
   check(!$entered&&!$db->inTransaction()&&$authorizedActions===[$allowAction,$denyAction]);
  }
  echo "CRM $engine maintenance authorization action integrity passed\n";
  $db2=new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
  $barrier2=$engine==='MYSQL'
   ?new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($db2,fn($s)=>true)
   :new \SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier($db2,fn($s)=>true);
  check($barrier->withSharedTransaction($barrierScope,function()use($barrier2,$barrierScope){
   check($barrier2->withSharedTransaction($barrierScope,fn()=>true)===true);
   rejected(fn()=>$barrier2->withExclusiveTransaction($barrierScope,fn()=>true));
   return true;
  })===true);
  check($barrier->withExclusiveTransaction($barrierScope,function()use($barrier2,$barrierScope){
   rejected(fn()=>$barrier2->withSharedTransaction($barrierScope,fn()=>true));
   rejected(fn()=>$barrier2->withExclusiveTransaction($barrierScope,fn()=>true));
   return true;
  })===true);

  // Terminate only a dedicated synthetic session, after its CRM data and audit write.
  // Neither shared nor exclusive leases may report success after losing that session.
  foreach(['withSharedTransaction','withExclusiveTransaction'] as $mode){
   $lostDb=new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_PERSISTENT=>false]);
   $lostBarrier=$engine==='MYSQL'
    ?new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($lostDb,fn($s)=>true)
    :new \SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier($lostDb,fn($s)=>true);
   $sessionId=(int)$lostDb->query($engine==='MYSQL'?'SELECT CONNECTION_ID()':'SELECT pg_backend_pid()')->fetchColumn();
   check($sessionId>0);
   $lostCtx=array_replace($ctx,['workspaceId'=>$barrierScope['workspaceId']]);
   $lostCrm=new ContactService($app,new PdoContactStore($lostDb),fn($s)=>$s['actorId']==='staff');
   $contactId=null;$terminated=false;$failed=false;
   try{
    $lostBarrier->$mode($barrierScope,function()use($lostCrm,$lostCtx,$db2,$lostDb,$engine,$sessionId,&$contactId,&$terminated){
     $contactId=$lostCrm->create($lostCtx,['displayName'=>'Synthetic connection-loss probe'])['id'];
     check($lostDb->inTransaction());
     if($engine==='MYSQL'){
      $db2->exec('KILL CONNECTION '.$sessionId);
      $alive=$db2->prepare('SELECT COUNT(*) FROM information_schema.processlist WHERE id=?');
     }else{
      $kill=$db2->prepare('SELECT pg_terminate_backend(?)');
      $kill->execute([$sessionId]);
      check(in_array($kill->fetchColumn(),[true,1,'1','t'],true));
      $alive=$db2->prepare('SELECT COUNT(*) FROM pg_stat_activity WHERE pid=?');
     }
     // Wait until the backend has actually ended, not merely received the signal.
     for($attempt=0;$attempt<50;$attempt++){
      $alive->execute([$sessionId]);
      if((int)$alive->fetchColumn()===0){$terminated=true;break;}
      usleep(100000);
     }
     check($terminated);
     return true; // The adapter must reject its attempted commit, even if work returns.
    });
   }catch(PDOException $e){$failed=true;}
   if(!$failed||!$terminated||$contactId===null)throw new RuntimeException('Connection-loss fencing failed: '.$engine.' '.$mode);
   check($barrier2->withExclusiveTransaction($barrierScope,fn()=>true)===true);
   foreach(['crm_contacts','crm_contact_audit'] as $table){
    $probe=$db2->prepare('SELECT COUNT(*) FROM '.$table.' WHERE application_id=? AND workspace_id=? AND contact_id=?');
    $probe->execute([$app,$barrierScope['workspaceId'],$contactId]);
    check((int)$probe->fetchColumn()===0);
   }
   unset($lostCrm,$lostBarrier,$lostDb);
   echo "CRM $engine $mode connection-loss rollback passed\n";
  }

  $crmScope=['applicationId'=>$app,'workspaceId'=>$ctx['workspaceId']];
  $c=$barrier->withSharedTransaction($crmScope,fn()=>$crm->create($ctx,['displayName'=>'Synthetic student']));
  check($crm->get(array_replace($ctx,['workspaceId'=>'studio-b']),$c['id'])===null);
  check((new ContactService('foreign-'.$app,$store,fn()=>true))->get($ctx,$c['id'])===null);
  denied(fn()=>$crm->get(array_replace($ctx,['actorId'=>'guest']),$c['id']));
  check($barrier->withSharedTransaction($crmScope,fn()=>$crm->update($ctx,$c['id'],1,['displayName'=>'Updated'])['revision'])===2);
  denied(fn()=>$crm->update($ctx,$c['id'],1,['displayName'=>'Stale']));
  $q=$db->prepare("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES(?,?,?,?,'contact.update',3)");
  $q->execute([$app,$ctx['workspaceId'],$c['id'],$ctx['actorId']]);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$crm->update($ctx,$c['id'],2,['displayName'=>'Rollback'])));
  check($crm->get($ctx,$c['id'])['displayName']==='Updated');
  $db->prepare('DELETE FROM crm_contact_audit WHERE application_id=? AND revision=3')->execute([$app]);
  $key=random_bytes(32);$auth=fn($s)=>$s['actorId']==='staff';
  $points=new ContactPointService($app,new PdoContactPointStore($db),new ContactPointCodec($app,fn($id)=>$key,$auth),$auth,fn($s)=>'fixture-key');
  $p=$barrier->withSharedTransaction($crmScope,fn()=>$points->create($ctx,$c['id'],'email','fixture@example.invalid'));
  check($points->get($ctx,$c['id'],$p['pointId'],'email')['value']==='fixture@example.invalid');
  check($points->get(array_replace($ctx,['workspaceId'=>'other']),$c['id'],$p['pointId'],'email')===null);
  denied(fn()=>$points->get(array_replace($ctx,['actorId'=>'guest']),$c['id'],$p['pointId'],'email'));
  check($barrier->withSharedTransaction($crmScope,fn()=>$points->update($ctx,$c['id'],$p['pointId'],'email',1,'new@example.invalid')['revision'])===2);
  denied(fn()=>$points->update($ctx,$c['id'],$p['pointId'],'email',1,'stale@example.invalid'));
  $q=$db->prepare("INSERT INTO crm_contact_point_audit(application_id,workspace_id,point_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'contactPoint.update',3,CURRENT_TIMESTAMP)");
  $q->execute([$app,$ctx['workspaceId'],$p['pointId'],$ctx['actorId']]);
  try{$barrier->withSharedTransaction($crmScope,fn()=>$points->update($ctx,$c['id'],$p['pointId'],'email',2,'rollback@example.invalid'));throw new LogicException('Expected audit collision');}catch(PDOException $e){check(in_array((string)$e->getCode(),['23505','23000'],true));}
  check($points->get($ctx,$c['id'],$p['pointId'],'email')['value']==='new@example.invalid');
  $links=new \SharedPlatform\Crm\AccountLinkService($app,new \SharedPlatform\Crm\PdoAccountLinkStore($db),$auth,fn($s)=>$s+['verified'=>true]);
  $second=$barrier->withSharedTransaction($crmScope,fn()=>$crm->create($ctx,['displayName'=>'Second synthetic']));
  denied(fn()=>$links->link(array_replace($ctx,['actorId'=>'guest']),$c['id'],'account-a','proof-a'));
  check($barrier->withSharedTransaction($crmScope,fn()=>$links->link($ctx,$c['id'],'account-a','proof-a')['accountId'])==='account-a');
  foreach([['account-a','proof-b'],['account-b','proof-a']] as [$account,$proof]){
   try{$barrier->withSharedTransaction($crmScope,fn()=>$links->link($ctx,$second['id'],$account,$proof));throw new LogicException('Expected unique link collision');}catch(PDOException $e){check(in_array((string)$e->getCode(),['23505','23000'],true));}
  }
  check($barrier->withSharedTransaction($crmScope,fn()=>$links->link($ctx,$second['id'],'account-b','proof-b')['accountId'])==='account-b');
  $assign=new \SharedPlatform\Crm\AssignmentService($app,new \SharedPlatform\Crm\PdoAssignmentStore($db),$auth);
  $db->prepare('INSERT INTO crm_staff_memberships(application_id,workspace_id,staff_id,active) VALUES(?,?,?,true)')->execute([$app,'studio-a','teacher']);
  $db->prepare('INSERT INTO crm_staff_memberships(application_id,workspace_id,staff_id,active) VALUES(?,?,?,true)')->execute([$app,'studio-b','foreign-teacher']);
  denied(fn()=>$assign->set($ctx,$c['id'],'foreign-teacher',0));
  denied(fn()=>$assign->set(array_replace($ctx,['actorId'=>'guest']),$c['id'],'teacher',0));
  check($barrier->withSharedTransaction($crmScope,fn()=>$assign->set($ctx,$c['id'],'teacher',0)['revision'])===1);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$assign->set($ctx,$c['id'],null,0)));
  check($barrier->withSharedTransaction($crmScope,fn()=>$assign->set($ctx,$c['id'],null,1)['revision'])===2);
  $db->prepare('UPDATE crm_staff_memberships SET active=false WHERE application_id=? AND workspace_id=? AND staff_id=?')->execute([$app,'studio-a','teacher']);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$assign->set($ctx,$c['id'],'teacher',2)));
  $pipeline=new \SharedPlatform\Crm\PipelineService($app,new \SharedPlatform\Crm\PdoPipelineStore($db),$auth);
  $config=['title'=>'Synthetic pipeline','stages'=>[['title'=>'New','outcome'=>'open'],['title'=>'Won','outcome'=>'won']]];
  denied(fn()=>$pipeline->createPipeline(array_replace($ctx,['actorId'=>'guest']),$config));
  $pipe=$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->createPipeline($ctx,$config));$other=$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->createPipeline($ctx,$config));
  [$open,$won]=$pipe['stages'];
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->createDeal($ctx,$c['id'],$pipe['pipelineId'],$won['stageId'])));
  $deal=$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->createDeal($ctx,$c['id'],$pipe['pipelineId'],$open['stageId']));
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->moveDeal($ctx,$deal['dealId'],$other['stages'][0]['stageId'],1)));
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->moveDeal(array_replace($ctx,['workspaceId'=>'other']),$deal['dealId'],$won['stageId'],1)));
  check($barrier->withSharedTransaction($crmScope,fn()=>$pipeline->moveDeal($ctx,$deal['dealId'],$won['stageId'],1)['revision'])===2);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->moveDeal($ctx,$deal['dealId'],$open['stageId'],1)));
  $updated=['title'=>'Renamed','active'=>true,'stages'=>array_map(fn($st)=>$st+['active'=>true],$pipe['stages'])];
  check($barrier->withSharedTransaction($crmScope,fn()=>$pipeline->updatePipeline($ctx,$pipe['pipelineId'],1,$updated)['revision'])===2);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->updatePipeline($ctx,$pipe['pipelineId'],1,$updated)));
  $invalid=$updated;array_pop($invalid['stages']);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$pipeline->updatePipeline($ctx,$pipe['pipelineId'],2,$invalid)));
  $activities=new \SharedPlatform\Crm\ActivityService($app,new \SharedPlatform\Crm\PdoActivityStore($db),new \SharedPlatform\Crm\ActivityCodec($app,fn($id,$scope)=>$key,$auth),$auth,fn($s)=>'fixture-key');
  $note='Синтетическая заметка 🎵';
  $a=$barrier->withSharedTransaction($crmScope,fn()=>$activities->record($ctx,$c['id'],['kind'=>'note','content'=>$note]));
  $barrier->withSharedTransaction($crmScope,fn()=>$activities->record($ctx,$c['id'],['kind'=>'call','content'=>'Synthetic call']));
  check($activities->get($ctx,$c['id'],$a['activityId'],'note')['content']===$note);
  check($activities->get(array_replace($ctx,['workspaceId'=>'other']),$c['id'],$a['activityId'],'note')===null);
  check($activities->get($ctx,$second['id'],$a['activityId'],'note')===null);
  denied(fn()=>$activities->get(array_replace($ctx,['actorId'=>'guest']),$c['id'],$a['activityId'],'note'));
  $page=$activities->list($ctx,$c['id'],null,1);
  check(count($page['entries'])===1&&!$page['done']&&!isset($page['entries'][0]['envelope']));
  $page2=$activities->list($ctx,$c['id'],$page['nextAfter'],1);
  check($page2['done']&&count($page2['entries'])===1&&$page2['entries'][0]['activityId']!==$page['entries'][0]['activityId']);
  $q=$db->prepare('SELECT envelope FROM crm_activities WHERE application_id=?');$q->execute([$app]);
  check(!str_contains(json_encode($q->fetchAll(PDO::FETCH_COLUMN),JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR),$note));
  $tasks=new \SharedPlatform\Crm\TaskService($app,new \SharedPlatform\Crm\PdoTaskStore($db),new \SharedPlatform\Crm\TaskCodec($app,fn($id,$scope)=>$key,$auth),$auth,fn($s)=>'fixture-key');
  $input=['assigneeId'=>'teacher','dueAt'=>'2030-01-02T12:00:00.000Z','reminderAt'=>'2030-01-02T11:00:00.000Z','content'=>'Синтетическая задача 🎵'];
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$tasks->create($ctx,$c['id'],$input)));
  $db->prepare('UPDATE crm_staff_memberships SET active=true WHERE application_id=? AND workspace_id=? AND staff_id=?')->execute([$app,'studio-a','teacher']);
  denied(fn()=>$tasks->create(array_replace($ctx,['actorId'=>'guest']),$c['id'],$input));
  $task=$barrier->withSharedTransaction($crmScope,fn()=>$tasks->create($ctx,$c['id'],$input));
  $tid=$task['taskId'];
  check($task['revision']===1&&!isset($task['envelope']));
  check($tasks->get($ctx,$c['id'],$tid)['content']===$input['content']);
  check($tasks->get($ctx,$second['id'],$tid)===null);
  check($tasks->get(array_replace($ctx,['workspaceId'=>'studio-b']),$c['id'],$tid)===null);
  check($barrier->withSharedTransaction($crmScope,fn()=>$tasks->update($ctx,$c['id'],$tid,1,array_replace($input,['content'=>'Updated synthetic task']))['revision'])===2);
  denied(fn()=>$barrier->withSharedTransaction($crmScope,fn()=>$tasks->cancel($ctx,$c['id'],$tid,1)));
  $db->prepare("INSERT INTO crm_task_audit(application_id,workspace_id,task_id,actor_id,action,status,revision,occurred_at) VALUES(?,?,?,?,'task.complete','completed',3,CURRENT_TIMESTAMP)")->execute([$app,$ctx['workspaceId'],$tid,$ctx['actorId']]);
  try{$barrier->withSharedTransaction($crmScope,fn()=>$tasks->complete($ctx,$c['id'],$tid,2));throw new LogicException('Expected audit collision');}catch(PDOException $e){check(in_array((string)$e->getCode(),['23505','23000'],true));}
  $unchanged=$tasks->get($ctx,$c['id'],$tid);
  check($unchanged['revision']===2&&$unchanged['status']==='open'&&$unchanged['content']==='Updated synthetic task');
  $db->prepare('DELETE FROM crm_task_audit WHERE application_id=? AND task_id=? AND revision=3')->execute([$app,$tid]);
  $q=$db->prepare('SELECT task_revision,state FROM crm_task_reminders WHERE application_id=? AND task_id=? ORDER BY task_revision');
  $q->execute([$app,$tid]);$ledger=$q->fetchAll(PDO::FETCH_ASSOC);
  check(count($ledger)===2&&$ledger[0]['state']==='cancelled'&&$ledger[1]['state']==='pending');
  check($barrier->withSharedTransaction($crmScope,fn()=>$tasks->complete($ctx,$c['id'],$tid,2)['status'])==='completed');
  $q->execute([$app,$tid]);$ledger=$q->fetchAll(PDO::FETCH_ASSOC);
  check(count($ledger)===2&&$ledger[0]['state']==='cancelled'&&$ledger[1]['state']==='cancelled');
  denied(fn()=>$tasks->update($ctx,$c['id'],$tid,3,$input));
  $due=$barrier->withSharedTransaction($crmScope,fn()=>$tasks->create($ctx,$c['id'],array_replace($input,['dueAt'=>'2000-01-02T12:00:00.000Z','reminderAt'=>'2000-01-02T11:00:00.000Z'])));
  $reminders=new \SharedPlatform\Crm\PdoTaskReminderStore($db);
  $scope=['applicationId'=>$app,'workspaceId'=>$ctx['workspaceId']];
  $db->exec('CREATE TEMPORARY TABLE maintenance_dispatch_probe (task_id VARCHAR(128) NOT NULL)');
  try{$barrier->withSharedTransaction($crmScope,fn()=>$reminders->withDueReminder($scope,function($r)use($db){$q=$db->prepare('INSERT INTO maintenance_dispatch_probe(task_id) VALUES(?)');$q->execute([$r['taskId']]);throw new RuntimeException('fixture outage');}));throw new LogicException('Expected dispatch failure');}catch(RuntimeException $e){check($e->getMessage()==='fixture outage');}
  check((int)$db->query('SELECT COUNT(*) FROM maintenance_dispatch_probe')->fetchColumn()===0);
  $count=0;
  $dispatch=function($r)use(&$count,$due){check($r['taskId']===$due['taskId']);$count++;return true;};
  check($barrier->withSharedTransaction($crmScope,fn()=>$reminders->withDueReminder($scope,$dispatch)['processed'])===true);
  check($barrier->withSharedTransaction($crmScope,fn()=>$reminders->withDueReminder($scope,$dispatch)['processed'])===false);
  check($count===1);
  check($barrier->withSharedTransaction($crmScope,fn()=>$crm->archive($ctx,$c['id'],2)['status'])==='archived');
  check($points->get($ctx,$c['id'],$p['pointId'],'email')===null);
  check($activities->get($ctx,$c['id'],$a['activityId'],'note')===null);
  denied(fn()=>$activities->record($ctx,$c['id'],['kind'=>'note','content'=>$note]));
  check($barrier->withSharedTransaction($crmScope,fn()=>$crm->restore($ctx,$c['id'],3)['status'])==='active');
  check($crm->get($ctx,$c['id'])['revision']===4);
  denied(fn()=>$crm->restore($ctx,$c['id'],3));
  check($points->get($ctx,$c['id'],$p['pointId'],'email')['value']==='new@example.invalid');
  check($activities->get($ctx,$c['id'],$a['activityId'],'note')['content']===$note);
  check(count($crm->list($ctx)['entries'])===2);
  if($engine==='MYSQL'){
   $barrierCtx=array_replace($ctx,['workspaceId'=>'barrier-studio']);
   $barrier=new \SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier($db,fn($s)=>true);
   $nameCodec=new \SharedPlatform\Crm\DisplayNameCodec(new ContactPointCodec($app,fn($id)=>$key,$auth),fn($s)=>'fixture-key');
   $guarded=ContactService::production($app,new PdoContactStore($db),$auth,$nameCodec,fn($scope,$work)=>$barrier->withSharedTransaction($scope,$work));
   $guardedContact=$guarded->create($barrierCtx,['displayName'=>'Barrier protected fixture']);
   check($guarded->get($barrierCtx,$guardedContact['id'])['displayName']==='Barrier protected fixture');
   $raw=$db->prepare('SELECT display_name FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=?');
   $raw->execute([$app,$barrierCtx['workspaceId'],$guardedContact['id']]);
   check(!str_contains((string)$raw->fetchColumn(),'Barrier protected fixture'));
   $before=count($guarded->list($barrierCtx)['entries']);
   $rollbackGuard=ContactService::production($app,new PdoContactStore($db),$auth,$nameCodec,function($scope,$work)use($barrier){
    return $barrier->withSharedTransaction($scope,function()use($work){$work();throw new RuntimeException('synthetic rollback');});
   });
   try{$rollbackGuard->create($barrierCtx,['displayName'=>'Must rollback']);throw new LogicException('Expected barrier rollback');}
   catch(RuntimeException $e){check($e->getMessage()==='synthetic rollback');}
   check(count($guarded->list($barrierCtx)['entries'])===$before);
  }

  // A real exclusive migration batch must roll back earlier rows if a later audit write fails.
  $migrationCtx=array_replace($ctx,['workspaceId'=>'migration-studio']);
  $migrationScope=['applicationId'=>$app]+$migrationCtx;
  $provisioner->provision($app,$migrationCtx['workspaceId']);
  $rows=[];
  $rows[]=$barrier->withSharedTransaction($migrationScope,fn()=>$crm->create($migrationCtx,['displayName'=>'Migration fixture A']));
  $archived=$barrier->withSharedTransaction($migrationScope,fn()=>$crm->create($migrationCtx,['displayName'=>'Migration fixture B']));
  $rows[]=$barrier->withSharedTransaction($migrationScope,fn()=>$crm->archive($migrationCtx,$archived['id'],1));
  usort($rows,fn($a,$b)=>strcmp($a['id'],$b['id']));
  $migrationCodec=new \SharedPlatform\Crm\DisplayNameCodec(new ContactPointCodec($app,fn($id)=>$key,$auth),function($s)use($barrier2,$migrationScope){
   rejected(fn()=>$barrier2->withSharedTransaction($migrationScope,fn()=>true));
   return 'fixture-key';
  });
  $migration=new \SharedPlatform\Crm\PdoDisplayNameMigration($db,$migrationCodec,fn($s)=>$s['action']==='maintenance.exclusive'&&$s['purpose']==='crm.displayName.migration'&&$s['actorId']==='staff');
  $deniedMigration=new \SharedPlatform\Crm\PdoDisplayNameMigration($db,$migrationCodec,fn($s)=>false);
  denied(fn()=>$deniedMigration->runBatch($migrationScope));
  $last=$rows[1];$collision=$last['revision']+1;
  $audit=$db->prepare("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES(?,?,?,?,'contact.update',?)");
  $audit->execute([$app,$migrationCtx['workspaceId'],$last['id'],'staff',$collision]);
  try{$migration->runBatch($migrationScope);throw new LogicException('Expected migration audit collision');}
  catch(PDOException $e){check(in_array((string)$e->getCode(),['23505','23000'],true));}
  foreach($rows as $row)check($crm->get($migrationCtx,$row['id'])===$row);
  $auditCount=$db->prepare('SELECT COUNT(*) FROM crm_contact_audit WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=?');
  $auditCount->execute([$app,$migrationCtx['workspaceId'],$rows[0]['id'],$rows[0]['revision']+1]);
  check((int)$auditCount->fetchColumn()===0);
  $db->prepare('DELETE FROM crm_contact_audit WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=?')->execute([$app,$migrationCtx['workspaceId'],$last['id'],$collision]);
  $firstPage=$migration->runBatch($migrationScope,null,1);
  check($firstPage===['migrated'=>1,'verified'=>0,'done'=>false,'nextAfter'=>$rows[0]['id']]);
  check($migration->runBatch($migrationScope,null,1)['verified']===1);
  check($migration->runBatch($migrationScope,$firstPage['nextAfter'],1)===['migrated'=>1,'verified'=>0,'done'=>true,'nextAfter'=>null]);
  check($migration->runBatch($migrationScope)===['migrated'=>0,'verified'=>2,'done'=>true,'nextAfter'=>null]);
  foreach($rows as $row){
   $stored=$crm->get($migrationCtx,$row['id']);
   check($stored['revision']===$row['revision']+1&&$stored['status']===$row['status']&&$stored['updatedAt']===$row['updatedAt']);
   check(str_starts_with($stored['displayName'],'crm-name:v1:')&&!str_contains($stored['displayName'],$row['displayName']));
   check($migrationCodec->open($migrationScope,$row['id'],$stored['displayName'])===$row['displayName']);
   $auditCount->execute([$app,$migrationCtx['workspaceId'],$row['id'],$row['revision']+1]);check((int)$auditCount->fetchColumn()===1);
  }
  check($barrier2->withExclusiveTransaction($migrationScope,fn()=>true)===true);
  echo "CRM $engine exclusive display-name migration passed\n";
 }finally{$db->prepare('DELETE FROM shared_maintenance_scope WHERE application_id=?')->execute([$app]);foreach(['crm_task_reminders','crm_task_audit','crm_tasks','crm_activities','crm_pipeline_audit','crm_deal_audit','crm_deals','crm_pipeline_stages','crm_pipelines','crm_assignment_audit','crm_contact_assignments','crm_staff_memberships','crm_account_links','crm_contact_point_audit','crm_contact_points','crm_contact_audit','crm_contacts'] as $table)$db->prepare("DELETE FROM $table WHERE application_id=?")->execute([$app]);}
 echo "CRM $engine passed\n";
}
