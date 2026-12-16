<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/RateLimitStore.php';
require __DIR__.'/../src/AuditStore.php';
require __DIR__.'/../src/PdoRateLimitStore.php';
require __DIR__.'/../src/PdoAuditStore.php';
require __DIR__.'/../src/RateLimiter.php';
require __DIR__.'/../src/AuditLogger.php';
use SharedPlatform\Security\PdoRateLimitStore;
use SharedPlatform\Security\PdoAuditStore;
use SharedPlatform\Security\AuditLogger;
function mysqlSecurityCheck(bool $ok):void{if(!$ok)throw new RuntimeException('MySQL security adapter test failed');}
$dsn=getenv('TEST_MYSQL_DSN');$user=getenv('TEST_MYSQL_USER');$password=getenv('TEST_MYSQL_PASSWORD');
if(!is_string($dsn)||!is_string($user)||!is_string($password))throw new RuntimeException('MySQL test configuration missing');
$pdo=new PDO($dsn,$user,$password,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
foreach(array_filter(array_map('trim',explode(';',file_get_contents(__DIR__.'/../../../database/mysql/007_request_security.sql')))) as $sql)$pdo->exec($sql);
$app='ci-security-'.bin2hex(random_bytes(8));$other='ci-security-other-'.bin2hex(random_bytes(8));
$store=new PdoRateLimitStore($pdo,$app);$digest=hash('sha256',random_bytes(32));$start=intdiv(time(),60)*60;$expires=$start+60;
try{
    $counts=[];for($i=0;$i<5;$i++)$counts[]=$store->increment($app,$digest,$start,$expires,4);
    mysqlSecurityCheck($counts===[1,2,3,4,4]);
    mysqlSecurityCheck($store->increment($app,hash('sha256','other'),$start,$expires,4)===1);
    mysqlSecurityCheck((new PdoRateLimitStore($pdo,$other))->increment($other,$digest,$start,$expires,4)===1);
    try{$store->increment($other,$digest,$start,$expires,4);throw new RuntimeException('Cross-app rate-limit write accepted');}
    catch(InvalidArgumentException){}
    $auditStore=new PdoAuditStore($pdo,$app);
    $logger=new AuditLogger($auditStore,$app,static fn():int=>$start+1);
    $id=$logger->record(['action'=>'auth.login','outcome'=>'denied','reason'=>'invalid_credentials','actorId'=>'~user-42','requestId'=>'req-42','method'=>'POST','route'=>'/api/login','statusCode'=>401]);
    $json=$pdo->prepare('SELECT event_json FROM shared_audit_events WHERE application_id=? AND event_id=?');$json->execute([$app,$id]);
    $event=json_decode((string)$json->fetchColumn(),true,16,JSON_THROW_ON_ERROR);
    mysqlSecurityCheck(($event['eventId']??null)===$id&&($event['applicationId']??null)===$app&&!isset($event['password'])&&!isset($event['email'])&&!isset($event['ip']));
    mysqlSecurityCheck($auditStore->append($event)===false);
    try{(new PdoAuditStore($pdo,$other))->append($event);throw new RuntimeException('Cross-app audit write accepted');}
    catch(InvalidArgumentException){}
    echo "MySQL request security PDO adapters passed\n";
}finally{
    $pdo->prepare('DELETE FROM shared_audit_events WHERE application_id IN (?,?)')->execute([$app,$other]);
    $pdo->prepare('DELETE FROM shared_rate_limit_buckets WHERE application_id IN (?,?)')->execute([$app,$other]);
}
