<?php
declare(strict_types=1);
require_once __DIR__.'/../src/DocumentRegistry.php';
require_once __DIR__.'/../src/ConsentService.php';
use SharedPlatform\Consent\{DocumentRegistry,ConsentService};
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Consent assertion failed');}
$pdo=new PDO(getenv('TEST_MYSQL_DSN'),getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/036_consent.sql'));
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
