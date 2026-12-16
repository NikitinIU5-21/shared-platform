<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/CsrfProtection.php';
require __DIR__.'/../src/RequestOrigin.php';
require __DIR__.'/../src/RateLimitStore.php';
require __DIR__.'/../src/RateLimiter.php';
require __DIR__.'/../src/AuditStore.php';
require __DIR__.'/../src/AuditLogger.php';
use SharedPlatform\Security\CsrfProtection;
use SharedPlatform\Security\RequestOrigin;
use SharedPlatform\Security\RateLimitStore;
use SharedPlatform\Security\RateLimiter;
use SharedPlatform\Security\AuditStore;
use SharedPlatform\Security\AuditLogger;
function requestSecurityCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Request security test failed');}
function requestSecurityReject(callable $fn):void{$rejected=false;try{$fn();}catch(InvalidArgumentException|RuntimeException){$rejected=true;}requestSecurityCheck($rejected);}
$now=1700000000;$key=str_repeat("\x31",32);
$csrf=new CsrfProtection('app-a',$key,60,static function()use(&$now):int{return $now;});
$token=$csrf->issue('session-1');
requestSecurityCheck($csrf->verify($token,'session-1'));
requestSecurityCheck(!$csrf->verify($token,'session-2'));
requestSecurityCheck(!$csrf->verify($token.'x','session-1'));
requestSecurityCheck($csrf->verifyDoubleSubmit($token,$token,'session-1'));
requestSecurityCheck(!$csrf->verifyDoubleSubmit($token,$token.'x','session-1'));
requestSecurityCheck(!(new CsrfProtection('app-b',$key,60,static fn():int=>$now))->verify($token,'session-1'));
$now+=60;requestSecurityCheck(!$csrf->verify($token,'session-1'));
requestSecurityReject(fn()=>new CsrfProtection('app',str_repeat('x',16)));
$allowed=['https://app.example.test','https://admin.example.test'];
requestSecurityCheck(RequestOrigin::allows('POST','https://app.example.test',$allowed));
requestSecurityCheck(!RequestOrigin::allows('POST','https://evil.example.test',$allowed));
requestSecurityCheck(!RequestOrigin::allows('POST','https://app.example.test/path',$allowed));
requestSecurityCheck(!RequestOrigin::allows('POST','https://app.example.test',$allowed,'cross-site'));
requestSecurityCheck(!RequestOrigin::allows('POST',null,$allowed));
requestSecurityCheck(RequestOrigin::allows('GET',null,$allowed));
$now=1700000000;
$store=new class implements RateLimitStore{
    public array $buckets=[];public array $seen=[];
    public function increment(string $applicationId,string $bucketDigest,int $windowStart,int $expiresAt,int $maxCount):int{
        $this->seen[]=['applicationId'=>$applicationId,'bucketDigest'=>$bucketDigest,'windowStart'=>$windowStart,'expiresAt'=>$expiresAt,'maxCount'=>$maxCount];
        $k=$applicationId.':'.$bucketDigest.':'.$windowStart;$this->buckets[$k]=min(($this->buckets[$k]??0)+1,$maxCount);return $this->buckets[$k];
    }
};
$limiter=new RateLimiter($store,'app-a',str_repeat("\x52",32),static function()use(&$now):int{return $now;});
$results=[];for($i=0;$i<4;$i++)$results[]=$limiter->consume('login','person@example.test',3,60);
requestSecurityCheck(array_column($results,'allowed')===[true,true,true,false]);
requestSecurityCheck($results[3]['remaining']===0&&$results[3]['retryAfterSeconds']>=1);
requestSecurityCheck(!str_contains(json_encode($store->seen,JSON_THROW_ON_ERROR),'person@example.test'));
$limiter->consume('login','other@example.test',3,60);
requestSecurityCheck($store->seen[0]['bucketDigest']!==$store->seen[4]['bucketDigest']);
$now+=60;requestSecurityCheck($limiter->consume('login','person@example.test',3,60)['allowed']);
requestSecurityReject(fn()=>$limiter->consume('login','x',0,60));
$auditStore=new class implements AuditStore{public array $events=[];public function append(array $event):bool{$this->events[]=$event;return true;}};
$audit=new AuditLogger($auditStore,'app-a',static fn():int=>1700000000);
$eventId=$audit->record(['action'=>'auth.login','outcome'=>'denied','reason'=>'invalid_credentials','actorId'=>'~account-42','requestId'=>'req-123','method'=>'POST','route'=>'/api/login','statusCode'=>401]);
$event=$auditStore->events[0];
requestSecurityCheck($eventId===$event['eventId']&&$event['applicationId']==='app-a'&&$event['occurredAt']===1700000000);
requestSecurityCheck(!isset($event['password'])&&!isset($event['email'])&&!isset($event['ip']));
requestSecurityReject(fn()=>$audit->record(['action'=>'auth.login','outcome'=>'failure','password'=>'secret']));
requestSecurityReject(fn()=>$audit->record(['action'=>'auth.login','outcome'=>'failure','email'=>'person@example.test']));
requestSecurityReject(fn()=>$audit->record(['action'=>'auth.login','outcome'=>'failure','actorId'=>'person@example.test']));
requestSecurityReject(fn()=>$audit->record(['action'=>'auth.login','outcome'=>'failure','route'=>'/api/login?token=secret']));
$failing=new class implements AuditStore{public function append(array $event):bool{return false;}};
requestSecurityReject(fn()=>(new AuditLogger($failing,'app-a'))->record(['action'=>'auth.logout','outcome'=>'success']));
echo "PHP request security tests passed\n";
