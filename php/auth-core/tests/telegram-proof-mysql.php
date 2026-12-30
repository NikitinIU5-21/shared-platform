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



// Profile changes use a separate purpose but share the existing phone rate limit.
$profileApp=$app.'-profile';
$profileStore=new Store($pdo,$profileApp,'123',$key);
$profileLimiter=new \SharedPlatform\Security\RateLimiter(new \SharedPlatform\Security\PdoRateLimitStore($pdo,$profileApp),$profileApp,random_bytes(32),static fn()=>1200);
$profileIssuer=new \SharedPlatform\Auth\TelegramProofIssuer($profileStore,new \SharedPlatform\Auth\TelegramProofRateGuard($profileLimiter),'SyntheticTestBot');
$profileProof=$profileIssuer->issue('profile-source',$b,$phone,'profile_change');
check(is_array($profileProof)&&$profileProof['ttlSeconds']===600&&$profileProof['url']==='https://t.me/SyntheticTestBot?start='.$profileProof['challenge'],'profile change issued');
$pt=$profileProof['challenge'];
check($profileStore->claim($pt,'12345'),'profile change claim');
$pdo->beginTransaction();
check($profileStore->consume($pt,$b,$phone,'profile_change')===null,'unproved profile change rejected');
$pdo->commit();
check($profileStore->proveContact($u),'profile change authenticated contact proved');
$pdo->beginTransaction();
check($profileStore->consume($pt,$b,$phone,'registration')===null,'profile proof cannot register');
check($profileStore->consume($pt,$b,$phone,'recovery')===null,'profile proof cannot recover');
check($profileStore->consume($pt,hash('sha256',$b),$phone,'profile_change')===null,'profile wrong binding rejected');
check($profileStore->consume($pt,$b,'+79991234568','profile_change')===null,'profile wrong phone rejected');
check($profileStore->consume($pt,$b,$phone,'profile_change')==='12345','profile proof consumed');
$pdo->rollBack();
$pdo->beginTransaction();
check($profileStore->consume($pt,$b,$phone,'profile_change')==='12345','profile transaction rollback restores proof');
$pdo->commit();
$pdo->beginTransaction();
check($profileStore->consume($pt,$b,$phone,'profile_change')===null,'profile proof replay rejected');
$pdo->commit();
foreach(['registration','recovery'] as $purpose){
    $legacy=$profileIssuer->issue('profile-source',$b,$phone,$purpose);
    check(is_array($legacy),'legacy purpose issued: '.$purpose);
    check($profileStore->claim($legacy['challenge'],'12345')&&$profileStore->proveContact($u),'legacy contact proved: '.$purpose);
    $pdo->beginTransaction();
    check($profileStore->consume($legacy['challenge'],$b,$phone,'profile_change')===null,'legacy proof cannot change profile: '.$purpose);
    check($profileStore->consume($legacy['challenge'],$b,$phone,$purpose)==='12345','legacy proof still consumable: '.$purpose);
    $pdo->commit();
}
check($profileIssuer->issue('another-source',$b,$phone,'profile_change')===null,'profile change shares phone rate limit');
$expiredProfile=$profileStore->begin($b,$phone,'profile_change');
check($profileStore->claim($expiredProfile,'12345')&&$profileStore->proveContact($u),'profile expiry fixture proved');
$pdo->prepare('UPDATE shared_auth_telegram_phone_proofs SET expires_at=0 WHERE application_id=?')->execute([$profileApp]);
$pdo->beginTransaction();
check($profileStore->consume($expiredProfile,$b,$phone,'profile_change')===null,'expired profile proof rejected');
$pdo->commit();

// The continuation uses the same deferred account and schema; only a password-bound
// continuation credential can rotate the short onboarding session.
$resumeApp=$app.'-resume';
$resumeLimiter=new \SharedPlatform\Security\RateLimiter(new \SharedPlatform\Security\PdoRateLimitStore($pdo,$resumeApp),$resumeApp,random_bytes(32),static fn()=>1200);
$resumeGuard=new \SharedPlatform\Auth\RegistrationRateGuard($resumeLimiter);
$dummy=password_hash(bin2hex(random_bytes(32)),PASSWORD_ARGON2ID,['memory_cost'=>65536,'time_cost'=>3,'threads'=>1]);
$deferredResume=new \SharedPlatform\Auth\DeferredRegistration($accounts,$resumeApp,$policy,8,3600,$resumeGuard,86400);
$onboarding=new \SharedPlatform\Auth\PdoOnboardingSessionStore($pdo);
$resumer=new \SharedPlatform\Auth\OnboardingResume($onboarding,$resumeApp,$resumeGuard,$dummy);
$pw='Synthetic-resume-123';
$input=['displayName'=>'Resume test','password'=>$pw];
$pending=$deferredResume->begin($input,'create');
check($pending['created']&&isset($pending['resumeCredential']),'opt-in continuation issued');
check($onboarding->resolve($resumeApp,$pending['resumeCredential'])===null,'continuation cannot authorize cabinet');
check(!$resumer->resume('resume',$pending['resumeCredential'],'wrong')['onboarding'],'wrong password rejected');
$otherResumer=new \SharedPlatform\Auth\OnboardingResume($onboarding,$resumeApp.'-other',$resumeGuard,$dummy);
check(!$otherResumer->resume('other',$pending['resumeCredential'],$pw)['onboarding'],'continuation app isolation');
$resumed=$resumer->resume('resume',$pending['resumeCredential'],$pw);
check($resumed['onboarding']&&!$resumed['authenticated']&&$resumed['subjectId']===$pending['subjectId'],'same subject restricted continuation');
check($resumed['resumeTtlSeconds']<=$pending['resumeTtlSeconds'],'absolute continuation expiry not extended');
check($onboarding->resolve($resumeApp,$pending['token'])===null,'old cabinet token revoked');
check(!$resumer->resume('resume',$pending['resumeCredential'],$pw)['onboarding'],'old continuation replay rejected');
check($onboarding->resolve($resumeApp,$resumed['token'])['subjectId']===$pending['subjectId'],'new cabinet token valid');
check((new \SharedPlatform\Auth\PdoSessionStore($pdo))->find($resumeApp,hash('sha256',$resumed['token']))===null,'no ordinary session issued');

// Existing email claim mechanism permits multiple pending claims for one destination;
// the verified owner alone gets a normal session.
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/034_registration_claims.sql'));
$second=$deferredResume->begin($input,'create');
$email='resume@example.invalid';
$proofKey=random_bytes(32);$codes=[];
$claimIssuer=new \SharedPlatform\Auth\RegistrationClaimIssuer(new \SharedPlatform\Auth\PdoRegistrationClaimStore($pdo),$resumeApp,$proofKey,$lookupKey,$encryptionKey,'test-key',static function($message)use(&$codes){$codes[]=$message['code'];return true;});
$one=$claimIssuer->issueForOnboarding($onboarding,$resumed['token'],'email',$email);
$two=$claimIssuer->issueForOnboarding($onboarding,$second['token'],'email',$email);
check($one['issued']&&$two['issued'],'unverified claims remain nonexclusive');
$contactLogin=new \SharedPlatform\Auth\ContactPasswordLogin($accounts,$resumeApp,'test-key',static fn($id)=>$encryptionKey,$lookupKey,$dummy);
check(!$contactLogin->login(['channel'=>'email','contact'=>$email,'password'=>$pw])['authenticated'],'unverified contact login denied');
$activation=new \SharedPlatform\Auth\VerifiedRegistration($pdo,$resumeApp,$proofKey,$lookupKey,'test-key',static fn($id)=>$encryptionKey,$policy,8);
$done=$activation->activate($resumed['token'],$one['claimId'],$one['credential'],$codes[0]);
check($done['activated']&&$done['subjectId']===$pending['subjectId'],'existing email activation preserves subject');
check(!$activation->activate($second['token'],$two['claimId'],$two['credential'],$codes[1])['activated'],'verified owner cannot be displaced');
check(!$resumer->resume('after-activation',$resumed['resumeCredential'],$pw)['onboarding'],'activation revokes continuation');
check($contactLogin->login(['channel'=>'email','contact'=>$email,'password'=>$pw])['authenticated'],'verified contact login unchanged');
check($accounts->findBySubject($resumeApp,$second['subjectId'])['status']==='pending','other account not merged or activated');
check($onboarding->revokeAll($resumeApp,$second['token']),'explicit sign-out revokes all onboarding credentials');
check(!$resumer->resume('sign-out',$second['resumeCredential'],$pw)['onboarding'],'signed out continuation denied');
$expired=$deferredResume->begin($input,'create');
$pdo->prepare('UPDATE shared_auth_onboarding_sessions SET created_at=1,expires_at=2 WHERE application_id=? AND subject_id=?')->execute([$resumeApp,$expired['subjectId']]);
check(!$resumer->resume('expired',$expired['resumeCredential'],$pw)['onboarding'],'expired continuation denied');
$limited=$deferredResume->begin($input,'create');
for($i=0;$i<5;$i++)check(!$resumer->resume('wrong-'.$i,$limited['resumeCredential'],'wrong')['onboarding'],'wrong password generic denial');
check(!$resumer->resume('new-source',$limited['resumeCredential'],$pw)['onboarding'],'continuation rate limit across sources');

$cleanupApp=$app.'-cleanup';
$cleanupRegistration=new \SharedPlatform\Auth\DeferredRegistration($accounts,$cleanupApp,$policy,8);
$abandoned=$cleanupRegistration->begin(['displayName'=>'Abandoned','password'=>'Synthetic-cleanup-123']);
$active=$cleanupRegistration->begin(['displayName'=>'Active','password'=>'Synthetic-active-123']);
check($abandoned['created']&&$active['created'],'cleanup fixtures created');
$pdo->prepare("UPDATE shared_auth_accounts SET created_at=UNIX_TIMESTAMP()-2678400 WHERE application_id=? AND subject_id=?")->execute([$cleanupApp,$abandoned['subjectId']]);
$pdo->prepare("UPDATE shared_auth_accounts SET created_at=UNIX_TIMESTAMP()-2678400,status='active' WHERE application_id=? AND subject_id=?")->execute([$cleanupApp,$active['subjectId']]);
$pdo->exec('CREATE TABLE IF NOT EXISTS test_registration_cleanup_profiles(application_id VARBINARY(256) NOT NULL,subject_id VARBINARY(256) NOT NULL,PRIMARY KEY(application_id,subject_id)) ENGINE=InnoDB');
$pdo->prepare('INSERT INTO test_registration_cleanup_profiles VALUES(?,?)')->execute([$cleanupApp,$abandoned['subjectId']]);
$cleanup=new \SharedPlatform\Auth\PdoRegistrationCleanup($pdo);
$purged=$cleanup->purgeAbandonedPending($cleanupApp,2592000,100,static function(\PDO $db,string $appId,string $subjectId):bool{
    $q=$db->prepare('DELETE FROM test_registration_cleanup_profiles WHERE application_id=? AND subject_id=?');
    $q->execute([$appId,$subjectId]);return true;
});
check($purged['accounts']===1,'30-day pending account cleanup');
check($accounts->findBySubject($cleanupApp,$abandoned['subjectId'])===null,'abandoned account removed');
check($accounts->findBySubject($cleanupApp,$active['subjectId'])['status']==='active','active account preserved');
check($onboarding->resolve($cleanupApp,$abandoned['token'])===null,'abandoned onboarding session removed');
$q=$pdo->prepare('SELECT 1 FROM test_registration_cleanup_profiles WHERE application_id=? AND subject_id=?');
$q->execute([$cleanupApp,$abandoned['subjectId']]);
check($q->fetchColumn()===false,'application profile cleanup callback');
