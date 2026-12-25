<?php
declare(strict_types=1);
require __DIR__.'/../src/TelegramContactProof.php';
require __DIR__.'/../src/PdoTelegramPhoneProofStore.php';
use SharedPlatform\Auth\PdoTelegramPhoneProofStore as Store;
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException($label);echo "OK $label\n";}
$pdo=new PDO(getenv('TEST_MYSQL_DSN'),getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/037_telegram_phone_proof.sql'));
$key=random_bytes(32);$app='test-'.bin2hex(random_bytes(8));$s=new Store($pdo,$app,'123',$key);
$other=new Store($pdo,$app.'-other','123',$key);$otherBot=new Store($pdo,$app,'124',$key);
$b=bin2hex(random_bytes(32));$phone='+79991234567';$t=$s->begin($b,$phone);
$u=['message'=>['chat'=>['type'=>'private','id'=>12345],'from'=>['id'=>12345,'is_bot'=>false],'contact'=>['user_id'=>12345,'phone_number'=>'79991234567']]];
check(!$other->claim($t,'12345'),'app isolation');
check(!$otherBot->claim($t,'12345'),'bot isolation');
check($s->claim($t,'12345'),'claim');
check(!$s->claim($t,'12346'),'claim replay');
$pdo->beginTransaction();check($s->consume($t,$b,$phone)===null,'unproved');$pdo->commit();
check(!$s->prove($t,'+79991234568',$u),'wrong phone');
check($s->prove($t,$phone,$u),'proof');
check(!$s->prove($t,$phone,$u),'proof replay');
$pdo->beginTransaction();
check($s->consume($t,str_repeat('a',64),$phone)===null,'wrong binding');
check($s->consume($t,$b,$phone)==='12345','consume');
$pdo->rollBack();
$pdo->beginTransaction();check($s->consume($t,$b,$phone)==='12345','rollback restores proof');$pdo->commit();
$pdo->beginTransaction();check($s->consume($t,$b,$phone)===null,'consume replay');$pdo->commit();
$expired=$s->begin($b,$phone);
$q=$pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET expires_at=0 WHERE application_id=?');$q->execute([$app]);
check(!$s->claim($expired,'12345'),'expired');

$otherToken=$other->begin($b,$phone);
check($s->purgeExpired(1)===1,'bounded cleanup');
check($other->claim($otherToken,'12345'),'cleanup preserves other app');

require __DIR__.'/../../../vendor/autoload.php';
foreach(['001_sessions.sql','002_accounts_profiles.sql','018_contact_lookup_staging.sql','019_contact_lookup_active.sql','020_contact_lookup_consolidation.sql','021_contact_lookup_repeat.sql','035_registration_onboarding_sessions.sql'] as $migration){
    $pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/'.$migration));
}
$policy=['mode'=>'open','allowAdminCreation'=>false];
$accounts=new \SharedPlatform\Auth\PdoAccountStore($pdo);
$deferred=new \SharedPlatform\Auth\DeferredRegistration($accounts,$app,$policy,8);
$pending=$deferred->begin(['displayName'=>'Telegram test','password'=>'Synthetic-pass-123']);
check($pending['created'],'pending account');
$binding=hash('sha256',$pending['token']);
$challenge=$s->begin($binding,$phone);
check($s->claim($challenge,'12345')&&$s->proveContact($u),'activation proof');
$encryptionKey=random_bytes(32);
$lookupKey=random_bytes(32);
$verified=new \SharedPlatform\Auth\VerifiedRegistration($pdo,$app,random_bytes(32),$lookupKey,'test-key',static fn($id)=>$encryptionKey,$policy,8);
$result=$verified->activateTelegram($pending['token'],$challenge,$phone,$s);
check($result['activated']===true,'Telegram account activation');
check($accounts->findBySubject($app,$pending['subjectId'])['status']==='active','active account');
check((new \SharedPlatform\Auth\PdoOnboardingSessionStore($pdo))->resolve($app,$pending['token'])===null,'onboarding revoked');
check(!$verified->activateTelegram($pending['token'],$challenge,$phone,$s)['activated'],'activation replay');

$a=$s->begin($b,$phone);$c=$s->begin($b,$phone);
check($s->claim($a,'12345')&&$s->claim($c,'12345'),'parallel challenges');
check(!$s->proveContact($u),'ambiguous webhook fails closed');

$webApp=$app.'-webhook';$ws=new Store($pdo,$webApp,'123',$key);
$wt=$ws->begin($b,$phone);$secret=str_repeat('s',32);$sent=[];
$webhook=new \SharedPlatform\Auth\TelegramPhoneWebhook($ws,$secret,static function($chat)use(&$sent){$sent[]=$chat;return true;},static fn($chat)=>$chat==='12345');
$start=['update_id'=>100,'message'=>['date'=>time(),'chat'=>['type'=>'private','id'=>12345],'from'=>['id'=>12345,'is_bot'=>false],'text'=>'/start '.$wt]];
check(!$webhook->handle('invalid',$start)&&$sent===[],'webhook secret rejected');
check($webhook->handle($secret,$start)&&$sent===['12345'],'contact requested');
check(!$webhook->handle($secret,$start),'start replay rejected');
$u['update_id']=101;$u['message']['date']=time();
$stale=$u;$stale['message']['date']=time()-601;
check(!$webhook->handle($secret,$stale),'stale contact rejected');
check(!$webhook->handle('invalid',$u),'unauthenticated contact rejected');
check($webhook->handle($secret,$u),'authenticated contact accepted');
check(!$webhook->handle($secret,$u),'duplicate contact update rejected');
check($other->reserveUpdate(101),'update deduplication isolated by app');
$pdo->beginTransaction();check($ws->consume($wt,$b,$phone)==='12345','webhook proof consumed');$pdo->commit();
$blocked=new \SharedPlatform\Auth\TelegramPhoneWebhook($ws,$secret,static fn($chat)=>true,static fn($chat)=>false);
check(!$blocked->handle($secret,$u),'rate guard denies webhook');

$recoveryStore=new Store($pdo,$app,'123',$key);
$profiles=new \SharedPlatform\Auth\ProfileService($accounts,$app,'test-key',static fn($id)=>$encryptionKey,$lookupKey);
$recovery=new \SharedPlatform\Auth\TelegramPasswordRecovery($pdo,$app,$recoveryStore,$profiles,static fn()=>true);
$rb=hash('sha256','recovery:'.bin2hex(random_bytes(32)));
$rt=$recoveryStore->begin($rb,$phone,'recovery');
check($recoveryStore->claim($rt,'54321'),'recovery claim');
$ru=['message'=>['chat'=>['type'=>'private','id'=>54321],'from'=>['id'=>54321,'is_bot'=>false],'contact'=>['user_id'=>54321,'phone_number'=>'79991234567']]];
check($recoveryStore->proveContact($ru),'recovery proof');
check($recovery->issue($rt,$binding,$phone)===null,'recovery wrong binding');
$pdo->beginTransaction();check($recoveryStore->consume($rt,$rb,$phone)===null,'recovery proof cannot activate registration');$pdo->rollBack();
$reset=$recovery->issue($rt,$rb,$phone);
check(is_array($reset),'recovery reset issued');
check($recovery->issue($rt,$rb,$phone)===null,'recovery replay rejected');
$resetService=new \SharedPlatform\Auth\PasswordReset($accounts,$app,900,null,8);
check($resetService->redeem(['token'=>$reset['token'],'newPassword'=>'New-synthetic-123'])['reset'],'recovery password reset');
check(!$resetService->redeem(['token'=>$reset['token'],'newPassword'=>'New-synthetic-456'])['reset'],'reset replay rejected');

$retryToken=$ws->begin($b,$phone);$attempts=0;
$retry=new \SharedPlatform\Auth\TelegramPhoneWebhook($ws,$secret,static function($chat)use(&$attempts){return ++$attempts===2;},static fn()=>true);
$retryUpdate=$start;$retryUpdate['update_id']=102;$retryUpdate['message']['text']='/start '.$retryToken;
check(!$retry->handle($secret,$retryUpdate),'temporary delivery failure');
check($retry->handle($secret,$retryUpdate),'retry after delivery failure');
check(!$retry->handle($secret,$retryUpdate)&&$attempts===2,'successful delivery not repeated');

$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/007_request_security.sql'));
$limiter=new \SharedPlatform\Security\RateLimiter(new \SharedPlatform\Security\PdoRateLimitStore($pdo,$app),$app,random_bytes(32),static fn()=>1200);
$guard=new \SharedPlatform\Auth\TelegramProofRateGuard($limiter);
$issuer=new \SharedPlatform\Auth\TelegramProofIssuer($s,$guard,'SyntheticTestBot');
for($i=0;$i<3;$i++){
    $issued=$issuer->issue('source-test',$b,$phone,'registration');
    check(is_array($issued)&&$issued['url']==='https://t.me/SyntheticTestBot?start='.$issued['challenge']&&$issued['ttlSeconds']===600,'rate limited deep link');
}
check($issuer->issue('other-source',$b,$phone,'recovery')===null,'phone limit shared across purposes');
for($i=0;$i<20;$i++)check($guard->allowChat('12345'),'webhook within limit');
check(!$guard->allowChat('12345'),'webhook limit exceeded');
