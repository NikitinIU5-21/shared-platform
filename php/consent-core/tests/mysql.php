<?php
declare(strict_types=1);
require_once __DIR__.'/../src/DocumentRegistry.php';
require_once __DIR__.'/../src/ConsentService.php';
use SharedPlatform\Consent\{DocumentRegistry,ConsentService};
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Consent assertion failed');}
$pdo=new PDO(getenv('TEST_MYSQL_DSN'),getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/002_accounts_profiles.sql'));
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/036_consent.sql'));
$seed=$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES (?,?,'pending',UNIX_TIMESTAMP(),UNIX_TIMESTAMP())");
foreach([['consent-test-a','user'],['consent-test-a','concurrent-user'],['consent-test-b','user']] as $pair)$seed->execute($pair);
$r=new DocumentRegistry($pdo,'consent-test-a');$s=new ConsentService($pdo,'consent-test-a');
$r->publish('terms','v1',hash('sha256','terms1'),true);
$r->publish('marketing','v1',hash('sha256','marketing'),false);
try{$r->publish('terms','v1',hash('sha256','changed'),true);throw new RuntimeException('Expected immutable version');}catch(DomainException){}
$input=['terms'=>['accepted'=>true,'version'=>'v1']];
$pdo->beginTransaction();
try{$s->acceptRegistration('user',[]);throw new RuntimeException('Expected missing consent');}catch(InvalidArgumentException){$pdo->rollBack();}
$pdo->beginTransaction();$s->acceptRegistration('user',$input);$pdo->rollBack();
check(count($s->history('user'))===0);
$pdo->beginTransaction();$s->acceptRegistration('user',$input);$s->acceptRegistration('user',$input);$pdo->commit();
check(count($s->history('user'))===1);
check(count((new ConsentService($pdo,'consent-test-b'))->history('user'))===0);
$r->publish('terms','v2',hash('sha256','terms2'),true);
check($s->status('user')[1]['current_accepted']===false);
$pdo->beginTransaction();
try{$s->acceptRegistration('user',$input);throw new RuntimeException('Expected stale version');}catch(InvalidArgumentException){$pdo->rollBack();}
$pdo->beginTransaction();$s->acceptRegistration('user',['terms'=>['accepted'=>true,'version'=>'v2']]);$pdo->commit();
check($s->status('user')[1]['current_accepted']===true);
$pdo->beginTransaction();check($s->withdraw('user','terms'));check(!$s->withdraw('user','terms'));$pdo->commit();
check($s->status('user')[1]['current_accepted']===false);
check(count($s->history('user'))===3);
echo "Consent MySQL tests passed\n";

$other=new PDO(getenv('TEST_MYSQL_DSN'),getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$other->exec('SET SESSION innodb_lock_wait_timeout=1');
$otherRegistry=new DocumentRegistry($other,'consent-test-a');
$otherService=new ConsentService($other,'consent-test-a');
$pdo->beginTransaction();
$s->acceptRegistration('concurrent-user',['terms'=>['accepted'=>true,'version'=>'v2']]);
try{
    $otherRegistry->publish('terms','v3',hash('sha256','terms3'),true);
    throw new RuntimeException('Publication must wait for registration');
}catch(PDOException $e){check((int)($e->errorInfo[1]??0)===1205);}
$other->beginTransaction();
try{
    $otherService->acceptRegistration('concurrent-user',['terms'=>['accepted'=>true,'version'=>'v2']]);
    throw new RuntimeException('Concurrent acceptance must wait');
}catch(PDOException $e){check((int)($e->errorInfo[1]??0)===1205);}
finally{if($other->inTransaction())$other->rollBack();}
$pdo->commit();
$other->beginTransaction();
$otherService->acceptRegistration('concurrent-user',['terms'=>['accepted'=>true,'version'=>'v2']]);
$other->commit();
check(count($s->history('concurrent-user'))===1);
$otherRegistry->publish('terms','v3',hash('sha256','terms3'),true);
check($s->status('concurrent-user')[1]['current_accepted']===false);
echo "Consent locking tests passed\n";

require_once __DIR__.'/../src/ConsentLifecycle.php';
$l=new \SharedPlatform\Consent\ConsentLifecycle($pdo,'consent-test-a');
$b=new \SharedPlatform\Consent\ConsentLifecycle($pdo,'consent-test-b');
$br=new DocumentRegistry($pdo,'consent-test-b');
$br->publish('terms','v1',hash('sha256','other'),true);
$pdo->beginTransaction();
(new ConsentService($pdo,'consent-test-b'))->acceptRegistration('user',$input);
$pdo->commit();
$page=$l->exportPage('user',0,1);
check(count($page)===1&&$page[0]['document_digest']===hash('sha256','terms1'));
check(count($l->exportPage('user',(int)$page[0]['event_id'],500))===2);
check(count($b->exportPage('user'))===1);
try{$l->eraseBatch('user',fn()=>true);check(false);}catch(LogicException){}
$pdo->beginTransaction();
$denied=false;
try{$l->eraseBatch('user',fn()=>false);}catch(RuntimeException){$denied=true;}
check($denied);$pdo->rollBack();
check(count($l->exportPage('user'))===3);
$pdo->beginTransaction();check($l->eraseBatch('user',fn()=>true,1)===1);$pdo->rollBack();
check(count($l->exportPage('user'))===3);
$pdo->beginTransaction();check($l->eraseBatch('user',fn($app,$subject)=>$app==='consent-test-a'&&$subject==='user',2)===2);$pdo->commit();
check(!$l->isEmpty('user'));
$pdo->beginTransaction();check($l->eraseBatch('user',fn()=>true)===1);check($l->eraseBatch('user',fn()=>true)===0);$pdo->commit();
check($l->isEmpty('user')&&!$b->isEmpty('user')&&!$l->isEmpty('concurrent-user'));
check(count($r->current())===2);
echo "Consent lifecycle tests passed\n";

require_once __DIR__.'/../src/ConsentDeletionStep.php';
$scope=['applicationId'=>'consent-test-a','subjectId'=>'concurrent-user'];
$adapter=new \SharedPlatform\Consent\ConsentDeletionStep($pdo,'consent-test-a',fn()=>true,1);
$step=$adapter->definition();
$guard=$adapter->finalEraseGuard();
check(!$guard($scope,$pdo));
$pdo->beginTransaction();check(!$guard($scope,$pdo));$pdo->rollBack();
check(!$step['run']($scope));
$pdo->exec("UPDATE shared_auth_accounts SET status='disabled' WHERE application_id='consent-test-a' AND subject_id='concurrent-user'");
$pdo->beginTransaction();$blocked=false;
try{$s->acceptRegistration('concurrent-user',['terms'=>['accepted'=>true,'version'=>'v3']]);}catch(RuntimeException){$blocked=true;}
$pdo->rollBack();check($blocked);
$denied=(new \SharedPlatform\Consent\ConsentDeletionStep($pdo,'consent-test-a',fn()=>false))->definition();
check(!$denied['run']($scope)&&!$denied['verify']($scope));
$pdo->beginTransaction();
check($s->withdraw('concurrent-user','terms'));
$pdo->commit();
check(!$step['run']($scope));
check($step['run']($scope)&&$step['verify']($scope));
$pdo->beginTransaction();check($guard($scope,$pdo));check(!$guard($scope,$other));$pdo->rollBack();
$pdo->exec("DELETE FROM shared_auth_accounts WHERE application_id='consent-test-a' AND subject_id='concurrent-user'");
$pdo->beginTransaction();
check(!$s->withdraw('concurrent-user','terms'));
$pdo->commit();
check($l->isEmpty('concurrent-user'));
check(!$b->isEmpty('user'));
echo "Consent deletion step tests passed\n";

foreach(['001_sessions.sql','010_account_lifecycle.sql','015_auth_holds.sql','016_deletion_orchestrator.sql'] as $migration)
    $pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/'.$migration));
foreach(['AccountLifecycleStore','PersonalSnapshotStore','AccountLifecycle','PdoAccountLifecycleStore'] as $class)
    require_once __DIR__.'/../../auth-core/src/'.$class.'.php';
$seed->execute(['consent-test-a','final-user']);
$pdo->beginTransaction();$s->acceptRegistration('final-user',['terms'=>['accepted'=>true,'version'=>'v3']]);$pdo->commit();
$finalScope=['applicationId'=>'consent-test-a','subjectId'=>'final-user','requestId'=>str_repeat('a',64)];
$store=new \SharedPlatform\Auth\PdoAccountLifecycleStore($pdo,$guard);
check($store->freeze($finalScope)!==null);
check(!$store->erase($finalScope));
check($step['run']($finalScope));
check($store->erase($finalScope));
check($l->isEmpty('final-user'));
echo "Consent final erasure integration passed\n";
