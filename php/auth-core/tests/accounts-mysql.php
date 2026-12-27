<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/AccountStore.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
require __DIR__.'/../../security-core/src/EnvelopeRotation.php';
require __DIR__.'/../src/ProfileRotationStore.php';
require __DIR__.'/../src/ContactLookupStagingStore.php';
require __DIR__.'/../src/ContactLookupStaging.php';
require __DIR__.'/../src/PdoContactLookupStagingStore.php';
require __DIR__.'/../src/ProfileRotation.php';
require __DIR__.'/../src/PdoProfileRotationStore.php';
require __DIR__.'/../src/LoginStore.php';
require __DIR__.'/../src/PasswordResetStore.php';
require __DIR__.'/../src/ExternalIdentityStore.php';
require __DIR__.'/../src/ProfileStore.php';
require __DIR__.'/../src/RegistrationPolicy.php';
require __DIR__.'/../src/AccountRegistration.php';
require __DIR__.'/../src/PasswordLogin.php';
require __DIR__.'/../src/PasswordReset.php';
require __DIR__.'/../src/ExternalIdentityService.php';
require __DIR__.'/../src/PdoAccountStore.php';
require __DIR__.'/../src/ProfileService.php';
require __DIR__.'/../src/AccountRecovery.php';
require __DIR__.'/../src/DeferredRegistration.php';
require __DIR__.'/../src/RegistrationRateGuard.php';
require __DIR__.'/../src/PdoOnboardingSessionStore.php';
require __DIR__.'/../src/PendingContactPasswordLogin.php';
require __DIR__.'/../../security-core/src/RateLimitStore.php';
require __DIR__.'/../../security-core/src/RateLimiter.php';
require __DIR__.'/../../security-core/src/PdoRateLimitStore.php';
require __DIR__.'/../../notification-core/src/NotificationService.php';
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../src/SessionStore.php';
require __DIR__.'/../src/ExternalSessionStore.php';
require __DIR__.'/../src/SessionService.php';
require __DIR__.'/../src/PdoSessionStore.php';

require __DIR__.'/../src/AccountLifecycleStore.php';
require __DIR__.'/../src/AccountLifecycle.php';
require __DIR__.'/../src/PersonalSnapshotStore.php';
require __DIR__.'/../src/PdoAccountLifecycleStore.php';
require __DIR__.'/../src/PersonalDataExport.php';
require __DIR__.'/../src/RetentionStore.php';
require __DIR__.'/../src/RetentionRunner.php';
require __DIR__.'/../src/PdoRetentionStore.php';
use SharedPlatform\Auth\PersonalDataExport;
use SharedPlatform\Auth\RetentionRunner;
use SharedPlatform\Auth\PdoRetentionStore;
require __DIR__.'/../src/DeletionOrchestratorStore.php';
require __DIR__.'/../src/DeletionOrchestrator.php';
require __DIR__.'/../src/PdoDeletionOrchestratorStore.php';
use SharedPlatform\Auth\DeletionOrchestrator;
use SharedPlatform\Auth\PdoDeletionOrchestratorStore;
use SharedPlatform\Auth\AccountLifecycle;
require __DIR__.'/../src/AuthHoldStore.php';
require __DIR__.'/../src/AuthHolds.php';
require __DIR__.'/../src/PdoAuthHoldStore.php';
use SharedPlatform\Auth\AuthHolds;
use SharedPlatform\Auth\PdoAuthHoldStore;
use SharedPlatform\Auth\PdoAccountLifecycleStore;
use SharedPlatform\Auth\AccountRegistration;
use SharedPlatform\Auth\PasswordLogin;
use SharedPlatform\Auth\PasswordReset;
use SharedPlatform\Auth\ExternalIdentityService;
use SharedPlatform\Auth\PdoAccountStore;
use SharedPlatform\Auth\ProfileService;
use SharedPlatform\Auth\AccountRecovery;
use SharedPlatform\Notification\NotificationService;
use SharedPlatform\Auth\PdoSessionStore;
use SharedPlatform\Auth\SessionService;

function dbAccountCheck(bool $ok):void{if(!$ok)throw new RuntimeException('MySQL account integration failed');}
$dsn=getenv('TEST_MYSQL_DSN');
if(!$dsn)throw new RuntimeException('TEST_MYSQL_DSN required');
$connect=static fn()=>new PDO($dsn,getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),
    [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$pdo=$connect();
$accountExists=(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_accounts'")->fetchColumn()>0;
if(!$accountExists)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/002_accounts_profiles.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_contact_lookup_shadow'")->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/018_contact_lookup_staging.sql')) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='shared_auth_contact_lookup_campaigns' AND column_name='active_index'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/019_contact_lookup_active.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='shared_auth_contact_lookup_campaigns' AND column_name='consolidation_state'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/020_contact_lookup_consolidation.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='shared_auth_contact_lookup_campaigns' AND column_name='require_key_tag'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/021_contact_lookup_repeat.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_onboarding_sessions'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/035_registration_onboarding_sessions.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_rate_limit_buckets'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/007_request_security.sql'));
$store=new PdoAccountStore($pdo);
$sessionStore=new PdoSessionStore($pdo);
$app='it-'.bin2hex(random_bytes(8));
$login='teacher'.bin2hex(random_bytes(3));
$password='Synthetic integration passphrase 2026';
$registration=new AccountRegistration($store,$app,['mode'=>'open','allowAdminCreation'=>true]);
$created=$registration->register(['login'=>$login,'password'=>$password,'displayName'=>'Teacher alias'],['channel'=>'self']);
dbAccountCheck($created['created']&&$created['account']['status']==='pending');
dbAccountCheck($store->findByLogin($app,$login)['status']==='pending');
dbAccountCheck(!$registration->register(['login'=>strtoupper($login),'password'=>$password],['channel'=>'self'])['created']);

$options=['memory_cost'=>65536,'time_cost'=>3,'threads'=>1];
$dummy=password_hash(bin2hex(random_bytes(32)),PASSWORD_ARGON2ID,$options);
$auth=new PasswordLogin($store,$app,$dummy,3600);
dbAccountCheck($auth->activate($created['account']['subjectId'],['administratorAuthorized'=>true]));
$signed=$auth->login(['login'=>$login,'password'=>$password]);
dbAccountCheck($signed['authenticated']&&$sessionStore->find($app,hash('sha256',$signed['token']))!==null);

$reset=new PasswordReset($store,$app,600);
$resetToken=$reset->issue($created['account']['subjectId'],['recoveryAuthorized'=>true]);
dbAccountCheck($resetToken!==null);
dbAccountCheck($reset->redeem(['token'=>$resetToken['token'],'newPassword'=>'Another synthetic integration passphrase'])['reset']);
dbAccountCheck($sessionStore->find($app,hash('sha256',$signed['token']))===null);

$identities=new ExternalIdentityService($store,$app,['yandex','vk','google','apple']);
$ctx=['authenticatedSubjectId'=>$created['account']['subjectId'],'sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true];
dbAccountCheck($identities->link('yandex','provider-subject-1',$ctx)['linked']);
dbAccountCheck($identities->resolve('yandex','provider-subject-1')===['subjectId'=>$created['account']['subjectId']]);
$externalSessions=new SessionService($sessionStore,$app);
$externalSession=$externalSessions->issueForExternalIdentity($created['account']['subjectId'],'yandex','provider-subject-1');
dbAccountCheck(is_array($externalSession)&&$sessionStore->find($app,hash('sha256',$externalSession['token']))['subjectId']===$created['account']['subjectId']);
dbAccountCheck($externalSessions->issueForExternalIdentity($created['account']['subjectId'],'apple','not-linked')===null);
$pdo->prepare("UPDATE shared_auth_accounts SET status='pending' WHERE application_id=? AND subject_id=?")
    ->execute([$app,$created['account']['subjectId']]);
dbAccountCheck($externalSessions->issueForExternalIdentity($created['account']['subjectId'],'yandex','provider-subject-1')===null);
$pdo->prepare("UPDATE shared_auth_accounts SET status='active' WHERE application_id=? AND subject_id=?")
    ->execute([$app,$created['account']['subjectId']]);

dbAccountCheck(!$identities->link('yandex','provider-subject-1',array_replace($ctx,['authenticatedSubjectId'=>'other-user']))['linked']);

$encKey=str_repeat("\x21",32);$lookupKey=str_repeat("\x42",32);
$profiles=new ProfileService($store,$app,'key-1',static fn(string $id)=>$id==='key-1'?$encKey:null,$lookupKey);
dbAccountCheck($profiles->saveProfile($created['account']['subjectId'],['firstName'=>'Synthetic','lastName'=>'Teacher','birthDate'=>'1990-02-28']));
dbAccountCheck($profiles->getProfile($created['account']['subjectId'])===['firstName'=>'Synthetic','lastName'=>'Teacher','birthDate'=>'1990-02-28']);
$raw=$pdo->query("SELECT profile_envelope FROM shared_auth_profiles WHERE application_id=".$pdo->quote($app))->fetchColumn();
dbAccountCheck(is_string($raw)&&!str_contains($raw,'Synthetic'));
$contactId=$profiles->setContact($created['account']['subjectId'],'email','Teacher@example.test',true);
dbAccountCheck(is_string($contactId));
dbAccountCheck($profiles->findVerifiedContact('email','teacher@example.test')===null);
dbAccountCheck($profiles->markContactVerified($created['account']['subjectId'],$contactId,['verificationAuthorized'=>true]));
dbAccountCheck($profiles->findVerifiedContact('email','TEACHER@example.test')['subjectId']===$created['account']['subjectId']);
$rawContact=$pdo->query("SELECT contact_envelope FROM shared_auth_contacts WHERE application_id=".$pdo->quote($app)." AND contact_id=".$pdo->quote($contactId))->fetchColumn();
dbAccountCheck(is_string($rawContact)&&!str_contains($rawContact,'teacher@example.test'));
dbAccountCheck($profiles->listContacts($created['account']['subjectId'])[0]['value']==='teacher@example.test');

dbAccountCheck($store->recordConsent(['applicationId'=>$app,'subjectId'=>$created['account']['subjectId'],'purpose'=>'privacy','documentVersion'=>'1.0','acceptedAt'=>time()]));
dbAccountCheck($store->withdrawConsent(['applicationId'=>$app,'subjectId'=>$created['account']['subjectId'],'purpose'=>'privacy','documentVersion'=>'1.0','withdrawnAt'=>time()]));

$inviteToken=bin2hex(random_bytes(32));$digest=hash('sha256',$inviteToken);
$pdo->prepare("INSERT INTO shared_auth_invitations(application_id,digest,created_at,expires_at) VALUES(?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+600)")->execute([$app,$digest]);
$inviteRegistration=new AccountRegistration($store,$app,['mode'=>'invitation','allowAdminCreation'=>true]);
$inviteLogin='invite'.bin2hex(random_bytes(3));
dbAccountCheck($inviteRegistration->register(['login'=>$inviteLogin,'password'=>$password,'invitationToken'=>$inviteToken],['channel'=>'self'])['created']);
dbAccountCheck(!$inviteRegistration->register(['login'=>'replay'.bin2hex(random_bytes(3)),'password'=>$password,'invitationToken'=>$inviteToken],['channel'=>'self'])['created']);

$otherApp='it-'.bin2hex(random_bytes(8));$otherLogin='other'.bin2hex(random_bytes(3));
$otherReg=new AccountRegistration($store,$otherApp,['mode'=>'open','allowAdminCreation'=>true]);
$other=$otherReg->register(['login'=>$otherLogin,'password'=>$password],['channel'=>'self']);
dbAccountCheck($other['created']);
$otherAuth=new PasswordLogin($store,$otherApp,$dummy,3600);
dbAccountCheck($otherAuth->activate($other['account']['subjectId'],['administratorAuthorized'=>true]));
$otherProfiles=new ProfileService($store,$otherApp,'key-1',static fn(string $id)=>$id==='key-1'?$encKey:null,$lookupKey);
$otherContact=$otherProfiles->setContact($other['account']['subjectId'],'email','teacher@example.test',true);
dbAccountCheck(is_string($otherContact));
dbAccountCheck($profiles->findVerifiedContact('email','teacher@example.test')['subjectId']===$created['account']['subjectId']);


$pendingApp=$app;
$pendingContact='pending-'.bin2hex(random_bytes(4)).'@example.test';
$pendingProfiles=$profiles;
$pendingRegistration=new \SharedPlatform\Auth\DeferredRegistration($store,$pendingApp,['mode'=>'open','allowAdminCreation'=>true],15,3600);
$pending=$pendingRegistration->begin(['password'=>$password,'displayName'=>'Pending Teacher']);
dbAccountCheck(($pending['created']??false)===true&&($pending['scope']??null)==='onboarding');
$atomicPendingContact='atomic-'.bin2hex(random_bytes(4)).'@example.test';
$pdo->beginTransaction();
$atomicPendingId=$pendingProfiles->setPendingContact($pending['subjectId'],'email',$atomicPendingContact,true);
dbAccountCheck(is_string($atomicPendingId)&&$pdo->inTransaction());
$pdo->rollBack();
dbAccountCheck($pendingProfiles->findPendingContact('email',$atomicPendingContact)===null);
dbAccountCheck(is_string($pendingProfiles->setPendingContact($pending['subjectId'],'email',$pendingContact,true)));
$onboardingStore=new \SharedPlatform\Auth\PdoOnboardingSessionStore($pdo);
$rateLimiter=new \SharedPlatform\Security\RateLimiter(new \SharedPlatform\Security\PdoRateLimitStore($pdo,$pendingApp),$pendingApp,str_repeat("\x77",32));
$pendingGuard=new \SharedPlatform\Auth\RegistrationRateGuard($rateLimiter);
$pendingLogin=new \SharedPlatform\Auth\PendingContactPasswordLogin($store,$onboardingStore,$pendingApp,'key-1',
    static fn(string $id)=>$id==='key-1'?$encKey:null,$lookupKey,$dummy,$pendingGuard,3600);
dbAccountCheck(($pendingLogin->login('127.0.0.1','email',$pendingContact,'wrong password')['onboarding']??false)===false);
$pendingSigned=$pendingLogin->login('127.0.0.1','email',strtoupper($pendingContact),$password);
dbAccountCheck(($pendingSigned['onboarding']??false)===true&&($pendingSigned['scope']??null)==='onboarding');
dbAccountCheck($onboardingStore->resolve($pendingApp,$pendingSigned['token'])['subjectId']===$pending['subjectId']);
dbAccountCheck($onboardingStore->revokeAll($pendingApp,$pendingSigned['token']));
$pendingSignedAgain=$pendingLogin->login('127.0.0.1','email',$pendingContact,$password);
dbAccountCheck(($pendingSignedAgain['onboarding']??false)===true);
$promotedContactId='promoted-'.bin2hex(random_bytes(8));
$promotedEnvelope=\SharedPlatform\Security\Envelope::encrypt(
    json_encode(['value'=>$pendingContact],JSON_THROW_ON_ERROR),$encKey,'key-1',
    ['applicationId'=>$pendingApp,'ownerId'=>$pending['subjectId'],'objectId'=>$promotedContactId]
);
$pendingLookupDigest=hash_hmac('sha256',$pendingApp."\0email\0".$pendingContact,$lookupKey);
$pendingLookupTag=hash_hmac('sha256',"contact-lookup-staging-v1\0".$pendingApp,$lookupKey);
$pdo->beginTransaction();
$promoted=$store->activatePendingWithContact([
    'applicationId'=>$pendingApp,'subjectId'=>$pending['subjectId'],'contactId'=>$promotedContactId,
    'channel'=>'email','lookupDigest'=>$pendingLookupDigest,'lookupKeyTag'=>$pendingLookupTag,
    'envelope'=>$promotedEnvelope
],$pendingSignedAgain['token']);
dbAccountCheck($pdo->inTransaction()&&$promoted);
$pdo->commit();
$pendingRows=$pdo->prepare("SELECT COUNT(*) FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND channel='email' AND lookup_digest=? AND verified_at IS NULL");
$pendingRows->execute([$pendingApp,$pending['subjectId'],$pendingLookupDigest]);
$verifiedRows=$pdo->prepare("SELECT COUNT(*) FROM shared_auth_contacts WHERE application_id=? AND subject_id=? AND channel='email' AND lookup_digest=? AND verified_at IS NOT NULL");
$verifiedRows->execute([$pendingApp,$pending['subjectId'],$pendingLookupDigest]);
dbAccountCheck((int)$pendingRows->fetchColumn()===0&&(int)$verifiedRows->fetchColumn()===1);
dbAccountCheck($pendingProfiles->getVerifiedContact('email',$pendingContact)['subjectId']===$pending['subjectId']);
dbAccountCheck(($pendingLogin->login('127.0.0.1','email',$pendingContact,$password)['onboarding']??false)===false);

echo "MySQL account/profile integration passed\n";


require __DIR__.'/../src/ContactVerificationStore.php';
require __DIR__.'/../src/PdoVerificationStore.php';
require __DIR__.'/../src/ContactVerification.php';
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/003_contact_verification.sql'));
$target=$profiles->setContact($created['account']['subjectId'],'email','verify@example.test');
$sent=[];
$verification=new \SharedPlatform\Auth\ContactVerification(new \SharedPlatform\Auth\PdoVerificationStore($pdo),$app,str_repeat("\x33",32),
    static fn(string $id)=>$id==='key-1'?$encKey:null,
    static function(array $message)use(&$sent):bool{$sent[]=$message;return true;});
$vctx=['subjectId'=>$created['account']['subjectId'],'sessionVerified'=>true,'reauthenticated'=>true];
dbAccountCheck(!$verification->issue($target,array_replace($vctx,['reauthenticated'=>false]))['issued']);
dbAccountCheck(!$verification->issue($target,array_replace($vctx,['subjectId'=>$other['account']['subjectId']]))['issued']);
$first=$verification->issue($target,$vctx);
dbAccountCheck($first['issued']&&!isset($first['code'])&&$sent[0]['destination']==='verify@example.test'&&strlen($sent[0]['code'])===6);
dbAccountCheck(!$verification->issue($target,$vctx)['issued']);
$read=$pdo->prepare('SELECT code_digest FROM shared_auth_contact_challenges WHERE application_id=? AND contact_id=?');
$read->execute([$app,$target]);$stored=$read->fetchColumn();
dbAccountCheck(strlen($stored)===64&&$stored!==$sent[0]['code']);
$input=['contactId'=>$target,'challengeId'=>$first['challengeId'],'code'=>$sent[0]['code']];
$wrong=$input['code']==='000000'?'111111':'000000';
foreach(['12345','12345678','12a456'] as $invalid)dbAccountCheck(!$verification->confirm(array_replace($input,['code'=>$invalid]),$vctx)['verified']);
for($i=0;$i<5;$i++)dbAccountCheck(!$verification->confirm(array_replace($input,['code'=>$wrong]),$vctx)['verified']);
dbAccountCheck(!$verification->confirm($input,$vctx)['verified']);
$age=$pdo->prepare('UPDATE shared_auth_contact_challenges SET issued_at=issued_at-601,expires_at=expires_at-601,window_started_at=window_started_at-601 WHERE application_id=? AND contact_id=?');
$age->execute([$app,$target]);
$second=$verification->issue($target,$vctx);dbAccountCheck($second['issued']);
dbAccountCheck(!$verification->confirm($input,$vctx)['verified']);
$current=['contactId'=>$target,'challengeId'=>$second['challengeId'],'code'=>$sent[1]['code']];
dbAccountCheck($verification->confirm($current,$vctx)['verified']);
dbAccountCheck(!$verification->confirm($current,$vctx)['verified']);
dbAccountCheck($profiles->findVerifiedContact('email','verify@example.test')['subjectId']===$created['account']['subjectId']);
dbAccountCheck($profiles->setContact($created['account']['subjectId'],'email','verify@example.test',true)===$target);
dbAccountCheck($profiles->findVerifiedContact('email','verify@example.test')!==null);
$recoveryMessages=[];
$recoveryNotices=[];
$recoveryNotification=new NotificationService('Demo',['email'=>static function(array $m)use(&$recoveryNotices):bool{$recoveryNotices[]=$m;return true;}],'ru');
$recovery=new AccountRecovery($profiles,$reset,
    static fn(array $p):string=>'https://app.example.test/reset?token='.rawurlencode($p['token']),
    static function(array $m)use(&$recoveryMessages,$recoveryNotification):bool{$recoveryMessages[]=$m;return $recoveryNotification->deliverPasswordReset($m);});
$recoveryKnown=$recovery->request(['channel'=>'email','contact'=>'VERIFY@example.test']);
$recoveryUnknown=$recovery->request(['channel'=>'email','contact'=>'unknown@example.test']);
dbAccountCheck($recoveryKnown===$recoveryUnknown&&$recoveryKnown===['requested'=>true]);
dbAccountCheck(count($recoveryMessages)===1&&$recoveryMessages[0]['destination']==='verify@example.test');
dbAccountCheck(count($recoveryNotices)===1&&$recoveryNotices[0]['kind']==='password_reset');
parse_str((string)parse_url($recoveryMessages[0]['resetUrl'],PHP_URL_QUERY),$recoveryQuery);
dbAccountCheck(is_string($recoveryQuery['token']??null)&&strlen($recoveryQuery['token'])===64);
dbAccountCheck($reset->redeem(['token'=>$recoveryQuery['token'],'newPassword'=>'Another synthetic recovery passphrase'])['reset']);
$exp=$profiles->setContact($created['account']['subjectId'],'phone','+12025550100');
$expIssue=$verification->issue($exp,$vctx);dbAccountCheck($expIssue['issued']);
$age->execute([$app,$exp]);
dbAccountCheck(!$verification->confirm(['contactId'=>$exp,'challengeId'=>$expIssue['challengeId'],'code'=>$sent[2]['code']],$vctx)['verified']);
dbAccountCheck($profiles->deleteContact($created['account']['subjectId'],$exp));
$read->execute([$app,$exp]);dbAccountCheck($read->fetchColumn()===false);
echo "MySQL contact verification integration passed\n";

require __DIR__.'/../../notification-core/src/TelegramLinkStore.php';
require __DIR__.'/../../notification-core/src/TelegramLink.php';
require __DIR__.'/../../notification-core/src/PdoTelegramStore.php';
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/004_telegram_links.sql'));
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/022_bot_lookup_rotation.sql'));
require __DIR__.'/../../notification-core/src/BotLookupRotationStore.php';
require __DIR__.'/../../notification-core/src/BotLookupRotation.php';
require __DIR__.'/../../notification-core/src/PdoBotLookupRotationStore.php';
$tKey=str_repeat("\x55",32);$tCodeKey=str_repeat("\x66",32);$tSecret=str_repeat('s',32);
$tResolver=static fn(string $id)=>$id==='key-1'?$encKey:null;
$tStore=new \SharedPlatform\Notification\PdoTelegramStore($pdo,$app,'123','key-1',$tResolver,$tKey);
$telegram=new \SharedPlatform\Notification\TelegramLink($tStore,$app,'DemoBot',123,$tSecret,$tCodeKey);
$tctx=['subjectId'=>$created['account']['subjectId'],'sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true,'sessionBinding'=>str_repeat('a',64)];
$tOther=$registration->register(['login'=>'telegram'.bin2hex(random_bytes(3)),'password'=>$password],['channel'=>'self']);
dbAccountCheck($tOther['created']&&$auth->activate($tOther['account']['subjectId'],['administratorAuthorized'=>true]));
$tctx2=array_replace($tctx,['subjectId'=>$tOther['account']['subjectId']]);
$updateFor=static function(array $issued,int $chat):array{
    parse_str(parse_url($issued['url'],PHP_URL_QUERY),$q);
    return ['message'=>['chat'=>['id'=>$chat,'type'=>'private'],'from'=>['id'=>$chat,'is_bot'=>false],'text'=>'/start '.$q['start']]];
};
$issuedLink=$telegram->begin($tctx);
dbAccountCheck($issuedLink['issued']&&!$telegram->begin($tctx)['issued']&&$tStore->getDestination($tctx['subjectId'])===null);
$claimLink=$telegram->claim($updateFor($issuedLink,123456789012),$tSecret);
dbAccountCheck($claimLink['claimed']);
$tQuery=$pdo->prepare('SELECT chat_envelope,chat_digest,code_digest FROM shared_telegram_attempts WHERE application_id=? AND bot_id=? AND subject_id=?');
$tQuery->execute([$app,'123',$tctx['subjectId']]);$tRow=$tQuery->fetch(PDO::FETCH_ASSOC);
dbAccountCheck(json_decode($tRow['chat_envelope'],true,16,JSON_THROW_ON_ERROR)['version']===1&&!str_contains(json_encode($tRow),'123456789012')&&$tRow['code_digest']!==$claimLink['code']);
$linkProof=['attemptId'=>$issuedLink['attemptId'],'code'=>$claimLink['code']];
dbAccountCheck(!$telegram->confirm($linkProof,array_replace($tctx,['sessionBinding'=>str_repeat('b',64)]))['linked']);
dbAccountCheck($telegram->confirm($linkProof,$tctx)['linked']&&!$telegram->confirm($linkProof,$tctx)['linked']);
$tFresh=new \SharedPlatform\Notification\PdoTelegramStore($connect(),$app,'123','key-1',$tResolver,$tKey);
dbAccountCheck($tFresh->getDestination($tctx['subjectId'])==='123456789012');
$tOtherBot=new \SharedPlatform\Notification\PdoTelegramStore($pdo,$app,'124','key-1',$tResolver,$tKey);
dbAccountCheck($tOtherBot->getDestination($tctx['subjectId'])===null);
$conflictIssue=$telegram->begin($tctx2);$conflictClaim=$telegram->claim($updateFor($conflictIssue,123456789012),$tSecret);
dbAccountCheck($conflictClaim['claimed']&&!$telegram->confirm(['attemptId'=>$conflictIssue['attemptId'],'code'=>$conflictClaim['code']],$tctx2)['linked']);
dbAccountCheck($tStore->getDestination($tctx2['subjectId'])===null&&$tStore->getDestination($tctx['subjectId'])==='123456789012');
dbAccountCheck(!$tStore->unlink(array_replace($tctx,['confirmed'=>false]))&&$tStore->unlink($tctx));
dbAccountCheck($tStore->getDestination($tctx['subjectId'])===null&&!$telegram->begin($tctx)['issued']);
$tAge=$pdo->prepare('UPDATE shared_telegram_attempts SET issued_at=issued_at-61,expires_at=expires_at-61,window_started_at=window_started_at-61 WHERE application_id=? AND bot_id=? AND subject_id=?');
$tAge->execute([$app,'123',$tctx['subjectId']]);
$exhaustedIssue=$telegram->begin($tctx);$exhaustedClaim=$telegram->claim($updateFor($exhaustedIssue,123456789013),$tSecret);
$wrongCode=$exhaustedClaim['code']==='000000'?'111111':'000000';
for($i=0;$i<5;$i++)dbAccountCheck(!$telegram->confirm(['attemptId'=>$exhaustedIssue['attemptId'],'code'=>$wrongCode],$tctx)['linked']);
dbAccountCheck(!$telegram->confirm(['attemptId'=>$exhaustedIssue['attemptId'],'code'=>$exhaustedClaim['code']],$tctx)['linked']);
$tAge->execute([$app,'123',$tctx['subjectId']]);
$pdo->prepare('UPDATE shared_telegram_attempts SET issue_count=5 WHERE application_id=? AND bot_id=? AND subject_id=?')->execute([$app,'123',$tctx['subjectId']]);
dbAccountCheck(!$telegram->begin($tctx)['issued']);
echo "MySQL Telegram binding integration passed\n";

require __DIR__.'/../../notification-core/src/MaxLinkStore.php';
require __DIR__.'/../../notification-core/src/MaxLink.php';
require __DIR__.'/../../notification-core/src/PdoMaxStore.php';
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/005_max_links.sql'));
$mKey=str_repeat("\x57",32);$mCodeKey=str_repeat("\x68",32);$mSecret=str_repeat('m',32);
$mStore=new \SharedPlatform\Notification\PdoMaxStore($pdo,$app,'456','key-1',$tResolver,$mKey);
$max=new \SharedPlatform\Notification\MaxLink($mStore,$app,'DemoMaxBot',456,$mSecret,$mCodeKey);
$mctx=$tctx;
$mIssue=$max->begin($mctx);
dbAccountCheck($mIssue['issued']);
parse_str(parse_url($mIssue['url'],PHP_URL_QUERY),$mq);
$mUpdate=['update_type'=>'bot_started','timestamp'=>1000000,'chat_id'=>234567890123,'user'=>['user_id'=>234567890123,'is_bot'=>false],'payload'=>$mq['start']];
dbAccountCheck(!$max->claim($mUpdate,str_repeat('z',32))['claimed']);
$mBad=$mUpdate;$mBad['update_type']='message_created';dbAccountCheck(!$max->claim($mBad,$mSecret)['claimed']);
$mClaim=$max->claim($mUpdate,$mSecret);dbAccountCheck($mClaim['claimed']);
$mQuery=$pdo->prepare('SELECT user_envelope,user_digest,code_digest FROM shared_max_attempts WHERE application_id=? AND bot_id=? AND subject_id=?');
$mQuery->execute([$app,'456',$mctx['subjectId']]);$mRow=$mQuery->fetch(PDO::FETCH_ASSOC);
dbAccountCheck(json_decode($mRow['user_envelope'],true,16,JSON_THROW_ON_ERROR)['version']===1&&!str_contains(json_encode($mRow),'234567890123')&&$mRow['code_digest']!==$mClaim['code']);
$mProof=['attemptId'=>$mIssue['attemptId'],'code'=>$mClaim['code']];
dbAccountCheck(!$max->confirm($mProof,array_replace($mctx,['sessionBinding'=>str_repeat('b',64)]))['linked']);
dbAccountCheck($max->confirm($mProof,$mctx)['linked']&&!$max->confirm($mProof,$mctx)['linked']);
$mFresh=new \SharedPlatform\Notification\PdoMaxStore($connect(),$app,'456','key-1',$tResolver,$mKey);
dbAccountCheck($mFresh->getDestination($mctx['subjectId'])==='234567890123');
dbAccountCheck($mStore->isDestinationActive('234567890123'));
$mOther=$max->begin($tctx2);parse_str(parse_url($mOther['url'],PHP_URL_QUERY),$mq2);
$mConflict=$max->claim(array_replace($mUpdate,['payload'=>$mq2['start']]),$mSecret);
dbAccountCheck($mConflict['claimed']&&!$max->confirm(['attemptId'=>$mOther['attemptId'],'code'=>$mConflict['code']],$tctx2)['linked']);
dbAccountCheck($mStore->getDestination($tctx2['subjectId'])===null&&$mStore->getDestination($mctx['subjectId'])==='234567890123');
$mStopped=['update_type'=>'bot_stopped','timestamp'=>1000001,'chat_id'=>234567890123,'user'=>['user_id'=>234567890123,'is_bot'=>false]];
dbAccountCheck(!$max->stop($mStopped,str_repeat('z',32))['processed']);
dbAccountCheck($max->stop($mStopped,$mSecret)['processed']);
dbAccountCheck(!$mStore->isDestinationActive('234567890123'));
dbAccountCheck($mStore->getDestination($mctx['subjectId'])===null&&$mStore->getDestination($tctx2['subjectId'])===null);
dbAccountCheck(!$max->confirm(['attemptId'=>$mOther['attemptId'],'code'=>$mConflict['code']],$tctx2)['linked']);
dbAccountCheck($max->stop($mStopped,$mSecret)['processed']);
$mAgeOther=$pdo->prepare('UPDATE shared_max_attempts SET issued_at=issued_at-61,expires_at=expires_at-61,window_started_at=window_started_at-61 WHERE application_id=? AND bot_id=? AND subject_id=?');
$mAgeOther->execute([$app,'456',$tctx2['subjectId']]);
$mReissue=$max->begin($tctx2);parse_str(parse_url($mReissue['url'],PHP_URL_QUERY),$mr);
$mReclaim=$max->claim(array_replace($mUpdate,['chat_id'=>234567890125,'payload'=>$mr['start'],'user'=>['user_id'=>234567890125,'is_bot'=>false]]),$mSecret);
dbAccountCheck($mReclaim['claimed']&&$max->confirm(['attemptId'=>$mReissue['attemptId'],'code'=>$mReclaim['code']],$tctx2)['linked']);
dbAccountCheck($mStore->isDestinationActive('234567890125'));
dbAccountCheck(!$mStore->unlink(array_replace($tctx2,['confirmed'=>false]))&&$mStore->unlink($tctx2));
dbAccountCheck(!$mStore->isDestinationActive('234567890125'));
$mAge=$pdo->prepare('UPDATE shared_max_attempts SET issued_at=issued_at-61,expires_at=expires_at-61,window_started_at=window_started_at-61 WHERE application_id=? AND bot_id=? AND subject_id=?');
$mAge->execute([$app,'456',$mctx['subjectId']]);
$mExhausted=$max->begin($mctx);parse_str(parse_url($mExhausted['url'],PHP_URL_QUERY),$me);
$mExhaustedUpdate=array_replace($mUpdate,['payload'=>$me['start'],'user'=>['user_id'=>234567890124,'is_bot'=>false]]);
$mExhaustedClaim=$max->claim($mExhaustedUpdate,$mSecret);
$mWrong=$mExhaustedClaim['code']==='000000'?'111111':'000000';
for($i=0;$i<5;$i++)dbAccountCheck(!$max->confirm(['attemptId'=>$mExhausted['attemptId'],'code'=>$mWrong],$mctx)['linked']);
dbAccountCheck(!$max->confirm(['attemptId'=>$mExhausted['attemptId'],'code'=>$mExhaustedClaim['code']],$mctx)['linked']);
$mAge->execute([$app,'456',$mctx['subjectId']]);
$pdo->prepare('UPDATE shared_max_attempts SET issue_count=5 WHERE application_id=? AND bot_id=? AND subject_id=?')->execute([$app,'456',$mctx['subjectId']]);
dbAccountCheck(!$max->begin($mctx)['issued']);
echo "MySQL MAX binding integration passed\n";

$lifeExists=(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_deletion_requests'")->fetchColumn();
if(!$lifeExists)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/010_account_lifecycle.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_preservation_holds'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/015_auth_holds.sql'));
$lifeSubject=bin2hex(random_bytes(16));$otherApp=$app.'-other';$lifeLogin='lifecycle'.bin2hex(random_bytes(3));
foreach([$app,$otherApp] as $a){
    $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES(?,?,?,'Lifecycle','synthetic-secret-hash','active',1,1)")->execute([$a,$lifeSubject,$lifeLogin]);
    $pdo->prepare("INSERT INTO shared_auth_sessions(application_id,digest,subject_id,created_at,expires_at) VALUES(?,?,?,1,100)")->execute([$a,str_repeat('a',64),$lifeSubject]);
    $pdo->prepare("INSERT INTO shared_auth_password_resets(application_id,digest,subject_id,created_at,expires_at) VALUES(?,?,?,1,100)")->execute([$a,str_repeat('b',64),$lifeSubject]);
    $pdo->prepare("INSERT INTO shared_auth_consents(application_id,subject_id,purpose,document_version,accepted_at) VALUES(?,?,'test','v1',1)")->execute([$a,$lifeSubject]);
}
dbAccountCheck($profiles->saveProfile($lifeSubject,['firstName'=>'Synthetic','birthDate'=>'1990-01-01']));
dbAccountCheck($profiles->setContact($lifeSubject,'email','lifecycle@example.test')!==null);
$lifeStore=new PdoAccountLifecycleStore($pdo);$ready=false;
$personal=new PersonalDataExport($app,$lifeStore,static fn($id)=>$id==='key-1'?$encKey:null,static fn($c)=>$c['context']==='trusted');
$denied=false;try{$personal->exportAuth($lifeSubject,'guest');}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}dbAccountCheck($denied);
$full=$personal->exportAuth($lifeSubject,'trusted');
dbAccountCheck($full['profile']->firstName==='Synthetic'&&$full['profile']->birthDate==='1990-01-01'&&$full['contacts'][0]['value']==='lifecycle@example.test');
dbAccountCheck(!str_contains(json_encode($full,JSON_THROW_ON_ERROR),'synthetic-secret-hash')&&!isset($full['contacts'][0]['envelope']));
$wrong=new PersonalDataExport($app,$lifeStore,static fn($id)=>null,static fn($c)=>true);
$missing=false;try{$wrong->exportAuth($lifeSubject,'trusted');}catch(RuntimeException $e){$missing=str_contains($e->getMessage(),'Missing export key');}dbAccountCheck($missing);
$ra=$app.'-retention';$held=true;
$ret=new RetentionRunner($ra,new PdoRetentionStore($pdo),['sessions'=>0],static fn($c)=>$c['context']==='trusted',static function($c)use(&$held):bool{return !$held;});
foreach([['1',100],['2',100],['3',time()+3600]] as [$d,$expires])$pdo->prepare('INSERT INTO shared_auth_sessions(application_id,digest,subject_id,created_at,expires_at) VALUES(?,?,?,?,?)')->execute([$ra,str_repeat($d,64),$lifeSubject,$expires-10,$expires]);
dbAccountCheck($ret->runBatch('sessions','trusted')['status']==='held');$held=false;
dbAccountCheck($ret->runBatch('invitations','trusted')['status']==='not_configured');
dbAccountCheck($ret->runBatch('sessions','trusted',1)['removed']===1&&$ret->runBatch('sessions','trusted')['removed']===1);
$s=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_sessions WHERE application_id=?');$s->execute([$ra]);dbAccountCheck((int)$s->fetchColumn()===1);
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_deletion_progress'")->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/016_deletion_orchestrator.sql')) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
$verified=false;$runCalls=0;$policy=false;$keys=[];
$orchStore=new PdoDeletionOrchestratorStore($pdo);
$steps=[
    ['name'=>'product','run'=>static function($c)use(&$keys,&$runCalls){$keys[]=$c['idempotencyKey'];$runCalls++;if($runCalls===1)throw new RuntimeException('sensitive error');return true;},'verify'=>static fn($c)=>true],
    ['name'=>'shared','run'=>static fn($c)=>true,'verify'=>static function($c)use(&$verified){return $verified;}]
];
$makeOrch=static function($version='v1')use($app,$orchStore,$steps,&$policy,&$ready){return new DeletionOrchestrator($app,$orchStore,static fn($c)=>$c['context']==='trusted',static function($c)use(&$policy){return $policy;},static function($c)use(&$ready){return $ready;},$version,$steps);};
$orch=$makeOrch();
$lifecycle=new AccountLifecycle($app,$lifeStore,static fn(array $c):bool=>$c['context']==='trusted',static function(array $c)use(&$orch):bool{return $orch->canErase($c);});
$denied=false;try{$lifecycle->exportMetadata($lifeSubject,'untrusted');}catch(RuntimeException $e){$denied=$e->getMessage()==='Account lifecycle forbidden';}
dbAccountCheck($denied);
$exported=$lifecycle->exportMetadata($lifeSubject,'trusted');
dbAccountCheck($exported['account']['status']==='active'&&$exported['consents'][0]['purpose']==='test'&&!str_contains(json_encode($exported,JSON_THROW_ON_ERROR),'synthetic-secret-hash'));
dbAccountCheck(!$lifecycle->finalizeDeletion($lifeSubject,str_repeat('c',64),'trusted')['erased']);
$holds=new AuthHolds($app,new PdoAuthHoldStore($pdo),static fn($c)=>$c['context']==='trusted');
$holdInput=['subjectId'=>$lifeSubject,'context'=>'trusted'];
$denied=false;try{$holds->place(array_replace($holdInput,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}dbAccountCheck($denied);
dbAccountCheck($holds->place($holdInput+['purpose'=>'missing','documentVersion'=>'v1'])===null);
$accountHold=$holds->place($holdInput);$consentHold=$holds->place($holdInput+['purpose'=>'test','documentVersion'=>'v1']);
dbAccountCheck(count($holds->list($holdInput))===2);
dbAccountCheck(!(new PdoAuthHoldStore($pdo))->release(['applicationId'=>$otherApp,'subjectId'=>$lifeSubject,'holdId'=>$accountHold['holdId']]));
foreach(['shared_auth_consents','shared_auth_accounts'] as $table){
    $blocked=false;try{$pdo->prepare('DELETE FROM '.$table.' WHERE application_id=? AND subject_id=?')->execute([$app,$lifeSubject]);}catch(PDOException $e){$blocked=str_starts_with($e->getCode(),'23');}dbAccountCheck($blocked);
}
$req=$lifecycle->beginDeletion($lifeSubject,'trusted');
$s=$pdo->prepare('SELECT contact_id FROM shared_auth_contacts WHERE application_id=? AND subject_id=?');$s->execute([$app,$lifeSubject]);$frozenContact=$s->fetchColumn();
dbAccountCheck(!$store->markContactVerified($app,$lifeSubject,$frozenContact,time()));
dbAccountCheck(!$store->deleteContact($app,$lifeSubject,$frozenContact));
dbAccountCheck(!$store->recordConsent(['applicationId'=>$app,'subjectId'=>$lifeSubject,'purpose'=>'new','documentVersion'=>'v1','acceptedAt'=>1]));
dbAccountCheck($store->withdrawConsent(['applicationId'=>$app,'subjectId'=>$lifeSubject,'purpose'=>'test','documentVersion'=>'v1','withdrawnAt'=>2]));
dbAccountCheck($personal->exportAuth($lifeSubject,'trusted')['contacts'][0]['value']==='lifecycle@example.test');
dbAccountCheck($req['accountStatus']==='disabled'&&$lifecycle->beginDeletion($lifeSubject,'trusted')['requestId']===$req['requestId']);
dbAccountCheck($lifecycle->getDeletion($lifeSubject,'trusted')['requestId']===$req['requestId']);
foreach(['shared_auth_sessions','shared_auth_password_resets'] as $table){
    $stmt=$pdo->prepare('SELECT COUNT(*) FROM '.$table.' WHERE application_id=? AND subject_id=?');
    $stmt->execute([$app,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===0);
    $stmt->execute([$otherApp,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===1);
}
dbAccountCheck($lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['reason']==='cleanup_or_retention_pending');
$oi=['subjectId'=>$lifeSubject,'requestId'=>$req['requestId'],'context'=>'trusted'];
dbAccountCheck($orch->status($oi)['status']==='not_started'&&$orch->runNext($oi)['status']==='held');
$policy=true;
$sc=['applicationId'=>$app,'subjectId'=>$lifeSubject,'requestId'=>$req['requestId'],'stepCount'=>2,'planHash'=>hash('sha256',json_encode(['v1','product','shared'],JSON_THROW_ON_ERROR))];
$guardSubject=bin2hex(random_bytes(16));$guardReq=str_repeat('e',64);
$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$app,$guardSubject]);
$lifeStore->freeze(['applicationId'=>$app,'subjectId'=>$guardSubject,'requestId'=>$guardReq]);
$gs=array_replace($sc,['subjectId'=>$guardSubject,'requestId'=>$guardReq]);
$orchStore->claim($gs+['token'=>str_repeat('f',64),'leaseSeconds'=>30]);
$permissive=new AccountLifecycle($app,$lifeStore,static fn($c)=>true,static fn($c)=>true);
dbAccountCheck(!$permissive->finalizeDeletion($guardSubject,$guardReq,'trusted')['erased']);
dbAccountCheck($lifeStore->getRequest($gs)['requestId']===$guardReq);
$orchStore->settle($gs+['token'=>str_repeat('f',64),'stepIndex'=>0,'done'=>true,'delaySeconds'=>0]);
dbAccountCheck(!$lifeStore->erase($gs));
$orchStore->claim($gs+['token'=>str_repeat('1',64),'leaseSeconds'=>30]);
$orchStore->settle($gs+['token'=>str_repeat('1',64),'stepIndex'=>1,'done'=>true,'delaySeconds'=>0]);
dbAccountCheck($lifeStore->erase($gs));
$token=str_repeat('d',64);
dbAccountCheck($orchStore->claim($sc+['token'=>$token,'leaseSeconds'=>30])['status']==='claimed'&&$orch->runNext($oi)['status']==='busy');
$pdo->prepare('UPDATE shared_auth_deletion_progress SET lease_until=1 WHERE application_id=? AND subject_id=?')->execute([$app,$lifeSubject]);
dbAccountCheck($orchStore->settle($sc+['token'=>$token,'stepIndex'=>0,'done'=>true,'delaySeconds'=>0])===null);
dbAccountCheck($orch->runNext($oi)['status']==='retry'&&$orch->runNext($oi)['status']==='backoff');
$mismatch=false;try{$makeOrch('v2')->status($oi);}catch(RuntimeException $e){$mismatch=str_contains($e->getMessage(),'plan mismatch');}dbAccountCheck($mismatch);
$pdo->prepare('UPDATE shared_auth_deletion_progress SET retry_after=0 WHERE application_id=? AND subject_id=?')->execute([$app,$lifeSubject]);
$orch=$makeOrch();
dbAccountCheck($orch->runNext($oi)['status']==='advanced'&&$keys[0]===$keys[1]);
dbAccountCheck($orch->runNext($oi)['status']==='complete');
$ready=true;dbAccountCheck(!$orch->canErase($oi));$verified=true;dbAccountCheck($orch->canErase($oi));
dbAccountCheck(!$lifecycle->finalizeDeletion($lifeSubject,str_repeat('c',64),'trusted')['erased']);
dbAccountCheck($lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['reason']==='request_changed_or_held');
dbAccountCheck($holds->release($holdInput+['holdId'=>$accountHold['holdId']]));
dbAccountCheck(!$lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['erased']);
dbAccountCheck($holds->release($holdInput+['holdId'=>$consentHold['holdId']]));
dbAccountCheck($lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['erased']);
$s=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_deletion_progress WHERE application_id=? AND subject_id=?');$s->execute([$app,$lifeSubject]);dbAccountCheck((int)$s->fetchColumn()===0);
dbAccountCheck($lifecycle->exportMetadata($lifeSubject,'trusted')===null&&$lifecycle->getDeletion($lifeSubject,'trusted')===null);
$stmt=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_consents WHERE application_id=? AND subject_id=?');
$stmt->execute([$app,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===0);
dbAccountCheck($lifeStore->exportMetadata(['applicationId'=>$otherApp,'subjectId'=>$lifeSubject])['account']['status']==='active');
echo "MySQL account lifecycle integration passed\n";

$ra=$app.'-rotate';$rb=$ra.'-other';$subject=bin2hex(random_bytes(16));$contact='a1234567-1234-4123-8123-123456789012';
$old=str_repeat(chr(31),32);$next=str_repeat(chr(32),32);$source='old-R';$target='new-R';
$keys=new \SharedPlatform\Security\KeyProvider($target,static fn($k)=>$k===$source?$old:($k===$target?$next:null));
$rotation=new \SharedPlatform\Auth\ProfileRotation($ra,new \SharedPlatform\Auth\PdoProfileRotationStore($pdo),$keys,static fn($c)=>$c['context']==='worker');
$ctx=static fn($a,$o)=>['applicationId'=>$a,'ownerId'=>$subject,'objectId'=>$o];
$seal=static fn($a,$o,$v)=>\SharedPlatform\Security\Envelope::encrypt($v,$old,$source,$ctx($a,$o));
foreach([$ra,$rb] as $a){
    $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'disabled',1,1)")->execute([$a,$subject]);
    $pdo->prepare('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES(?,?,1,?,7)')->execute([$a,$subject,json_encode($seal($a,'profile','{"firstName":"Synthetic"}'),JSON_THROW_ON_ERROR)]);
    $pdo->prepare("INSERT INTO shared_auth_contacts(application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES(?,?,?,'email',?,?,1,3,1,7)")->execute([$a,$contact,$subject,str_repeat('c',64),json_encode($seal($a,$contact,'{"value":"synthetic@example.test"}'),JSON_THROW_ON_ERROR)]);
}
$input=['kind'=>'profiles','sourceKeyId'=>$source,'context'=>'worker','limit'=>1];
$denied=false;try{$rotation->runBatch(array_replace($input,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}dbAccountCheck($denied);
dbAccountCheck($rotation->countRemaining($input)===1);
$badKeys=new \SharedPlatform\Security\KeyProvider($target,static fn($k)=>$k===$target?$next:null);
$bad=new \SharedPlatform\Auth\ProfileRotation($ra,new \SharedPlatform\Auth\PdoProfileRotationStore($pdo),$badKeys,static fn($c)=>true);
$missing=false;try{$bad->runBatch($input);}catch(RuntimeException $e){$missing=str_contains($e->getMessage(),'key unavailable');}dbAccountCheck($missing&&$rotation->countRemaining($input)===1);
dbAccountCheck($rotation->runBatch($input)===['rotated'=>1,'remaining'=>0]);
dbAccountCheck($rotation->runBatch($input)===['rotated'=>0,'remaining'=>0]);
$s=$pdo->prepare('SELECT profile_envelope,updated_at FROM shared_auth_profiles WHERE application_id=? AND subject_id=?');$s->execute([$ra,$subject]);$pr=$s->fetch(PDO::FETCH_ASSOC);
dbAccountCheck((int)$pr['updated_at']===7&&\SharedPlatform\Security\Envelope::decrypt(json_decode($pr['profile_envelope'],true,16,JSON_THROW_ON_ERROR),$next,$target,$ctx($ra,'profile'))==='{"firstName":"Synthetic"}');
dbAccountCheck($rotation->runBatch(array_replace($input,['kind'=>'contacts']))===['rotated'=>1,'remaining'=>0]);
$s=$pdo->prepare('SELECT contact_envelope,lookup_digest,verified_at,updated_at FROM shared_auth_contacts WHERE application_id=? AND contact_id=?');$s->execute([$ra,$contact]);$cr=$s->fetch(PDO::FETCH_ASSOC);
dbAccountCheck($cr['lookup_digest']===str_repeat('c',64)&&(int)$cr['verified_at']===3&&(int)$cr['updated_at']===7);
dbAccountCheck(\SharedPlatform\Security\Envelope::decrypt(json_decode($cr['contact_envelope'],true,16,JSON_THROW_ON_ERROR),$next,$target,$ctx($ra,$contact))==='{"value":"synthetic@example.test"}');
$s=$pdo->prepare('SELECT profile_envelope FROM shared_auth_profiles WHERE application_id=? AND subject_id=?');$s->execute([$rb,$subject]);
dbAccountCheck(json_decode($s->fetchColumn(),true,16,JSON_THROW_ON_ERROR)['keyId']===$source);
$corrupt=$seal($rb,'profile','{}');
$pdo->prepare('UPDATE shared_auth_profiles SET profile_envelope=? WHERE application_id=? AND subject_id=?')->execute([json_encode($corrupt,JSON_THROW_ON_ERROR),$ra,$subject]);
$failed=false;try{$rotation->runBatch($input);}catch(RuntimeException $e){$failed=true;}dbAccountCheck($failed);
$s->execute([$ra,$subject]);dbAccountCheck(json_decode($s->fetchColumn(),true,16,JSON_THROW_ON_ERROR)==$corrupt);
echo "MySQL profile rotation integration passed\n";

if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_contact_lookup_shadow'")->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/018_contact_lookup_staging.sql')) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
$a=$app.'-lookup-stage';$b=$a.'-other';$subject=bin2hex(random_bytes(16));$cid='b1234567-1234-4123-8123-123456789012';$second='b1234567-1234-4123-8123-123456789013';
$old=str_repeat(chr(91),32);$next=str_repeat(chr(92),32);$enc=str_repeat(chr(93),32);
$keys=new \SharedPlatform\Security\KeyProvider('enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null);
$digest=static fn($key,$app,$value)=>hash_hmac('sha256',$app."\0email\0".$value,$key);
$insert=static function($app,$contact,$value,$key)use($pdo,$subject,$enc,$digest){
    $e=\SharedPlatform\Security\Envelope::encrypt(json_encode(['value'=>$value],JSON_THROW_ON_ERROR),$enc,'enc-stage',['applicationId'=>$app,'ownerId'=>$subject,'objectId'=>$contact]);
    $pdo->prepare("INSERT INTO shared_auth_contacts(application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES(?,?,?,'email',?,?,1,3,1,7)")->execute([$app,$contact,$subject,$digest($key,$app,$value),json_encode($e,JSON_THROW_ON_ERROR)]);
};
foreach([$a,$b] as $scope){
    $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$scope,$subject]);
    $insert($scope,$cid,'synthetic@example.test',$old);
}
$stagingStore=new \SharedPlatform\Auth\PdoContactLookupStagingStore($pdo);$auth=static fn($c)=>$c['context']==='worker';
$staging=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$next,$keys,$auth);$input=['context'=>'worker','limit'=>1];
$denied=false;try{$staging->runBatch(array_replace($input,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}dbAccountCheck($denied);
dbAccountCheck($staging->status('worker')===['total'=>1,'prepared'=>0,'remaining'=>1]);
dbAccountCheck($staging->runBatch($input)===['staged'=>1,'total'=>1,'prepared'=>1,'remaining'=>0]);
$s=$pdo->prepare('SELECT c.lookup_digest,c.verified_at,c.updated_at,s.target_digest FROM shared_auth_contacts c JOIN shared_auth_contact_lookup_shadow s ON s.application_id=c.application_id AND s.contact_id=c.contact_id WHERE c.application_id=?');$s->execute([$a]);$row=$s->fetch(PDO::FETCH_ASSOC);
dbAccountCheck($row['lookup_digest']===$digest($old,$a,'synthetic@example.test')&&$row['target_digest']===$digest($next,$a,'synthetic@example.test')&&(int)$row['verified_at']===3&&(int)$row['updated_at']===7);
dbAccountCheck($store->findContact($a,'email',$row['lookup_digest'],true)['contactId']===$cid&&$store->findContact($a,'email',$row['target_digest'],true)===null);
$s=$pdo->prepare('SELECT count(*) FROM shared_auth_contact_lookup_shadow WHERE application_id=?');$s->execute([$b]);dbAccountCheck((int)$s->fetchColumn()===0);
$mismatch=false;try{(new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,str_repeat(chr(94),32),$keys,$auth))->runBatch($input);}catch(RuntimeException $e){$mismatch=str_contains($e->getMessage(),'campaign mismatch');}dbAccountCheck($mismatch);
$insert($a,$second,'second@example.test',$old);dbAccountCheck($staging->status('worker')===['total'=>2,'prepared'=>1,'remaining'=>1]);
dbAccountCheck($staging->runBatch($input)===['staged'=>1,'total'=>2,'prepared'=>2,'remaining'=>0]);
dbAccountCheck($store->deleteContact($a,$subject,$second));dbAccountCheck($staging->status('worker')===['total'=>1,'prepared'=>1,'remaining'=>0]);
$insert($a,$second,'bad@example.test',$next);$failed=false;try{$staging->runBatch($input);}catch(RuntimeException $e){$failed=str_contains($e->getMessage(),'source digest mismatch');}dbAccountCheck($failed);
dbAccountCheck($staging->status('worker')===['total'=>2,'prepared'=>1,'remaining'=>1]);
echo "MySQL contact lookup staging integration passed\n";

dbAccountCheck($store->deleteContact($a,$subject,$second));$maintenance=false;
$barrier=static function($c)use(&$maintenance){return $maintenance;};
$cutover=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$next,$keys,$auth,$barrier);
$sw=['context'=>'worker','expectedCount'=>1];
$reject=static function($fn,$message){$failed=false;try{$fn();}catch(RuntimeException|InvalidArgumentException $e){$failed=str_contains($e->getMessage(),$message);}dbAccountCheck($failed);};
$reject(static fn()=>$staging->switchIndex($sw),'maintenance barrier required');
$reject(static fn()=>$cutover->switchIndex($sw),'maintenance barrier required');
$maintenance=true;
$reject(static fn()=>$cutover->switchIndex(array_replace($sw,['context'=>'guest'])),'forbidden');
$reject(static fn()=>$cutover->switchIndex(array_replace($sw,['expectedCount'=>501])),'maximum 500');
$reject(static fn()=>$cutover->switchIndex(array_replace($sw,['expectedCount'=>2])),'count mismatch');
$insert($a,$second,'second@example.test',$old);
$reject(static fn()=>$cutover->switchIndex(array_replace($sw,['expectedCount'=>2])),'staging incomplete');
dbAccountCheck($store->deleteContact($a,$subject,$second));
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([str_repeat('a',64),$a,$cid]);
$reject(static fn()=>$cutover->switchIndex($sw),'target digest mismatch');
dbAccountCheck($store->findContact($a,'email',$row['lookup_digest'],true)['contactId']===$cid);
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([$row['target_digest'],$a,$cid]);
dbAccountCheck($cutover->switchIndex($sw)===['switched'=>1]);
dbAccountCheck($store->findContact($a,'email',$row['lookup_digest'],true)===null);
$switched=$store->findContact($a,'email',$row['target_digest'],true);
dbAccountCheck($switched['contactId']===$cid&&$switched['verifiedAt']===3&&$switched['updatedAt']===7);
dbAccountCheck($store->findContact($b,'email',$digest($old,$b,'synthetic@example.test'),true)['contactId']===$cid);
$reject(static fn()=>$cutover->switchIndex($sw),'campaign mismatch');
$rollback=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$next,$old,$keys,$auth,$barrier);
dbAccountCheck($rollback->status('worker')===['total'=>1,'prepared'=>1,'remaining'=>0]);
$insert($a,$second,'second@example.test',$next);
$reject(static fn()=>$rollback->switchIndex(array_replace($sw,['expectedCount'=>2])),'staging incomplete');
dbAccountCheck($rollback->runBatch($input)===['staged'=>1,'total'=>2,'prepared'=>2,'remaining'=>0]);
dbAccountCheck($rollback->switchIndex(array_replace($sw,['expectedCount'=>2]))===['switched'=>2]);
dbAccountCheck($store->findContact($a,'email',$row['lookup_digest'],true)['contactId']===$cid);
dbAccountCheck($store->findContact($a,'email',$digest($old,$a,'second@example.test'),true)['contactId']===$second);
dbAccountCheck($store->findContact($a,'email',$row['target_digest'],true)===null);
dbAccountCheck($cutover->status('worker')===['total'=>2,'prepared'=>2,'remaining'=>0]);
echo "MySQL contact lookup cutover and rollback passed\n";

$dual=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$old,['firstName','lastName','middleName','birthDate'],[],$next);
dbAccountCheck($dual->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
$pdo->prepare('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?')->execute([$a,$cid]);
dbAccountCheck($dual->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
dbAccountCheck($dual->setContact($subject,'email','synthetic@example.test')===$cid);
dbAccountCheck($cutover->status('worker')===['total'=>2,'prepared'=>2,'remaining'=>0]);
$newContact=$dual->setContact($subject,'email','dual@example.test');
dbAccountCheck(is_string($newContact)&&$cutover->status('worker')===['total'=>3,'prepared'=>3,'remaining'=>0]);
dbAccountCheck($dual->findVerifiedContact('email','dual@example.test')===null);
dbAccountCheck($dual->markContactVerified($subject,$newContact,['verificationAuthorized'=>true]));
dbAccountCheck($dual->getVerifiedContact('email','dual@example.test')['contactId']===$newContact);
$otherSubject=bin2hex(random_bytes(16));
$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$a,$otherSubject]);
dbAccountCheck($dual->setContact($otherSubject,'email','dual@example.test')===null);
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([str_repeat('a',64),$a,$cid]);
$reject(static fn()=>$dual->findVerifiedContact('email','synthetic@example.test'),'indexes disagree');
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([$row['target_digest'],$a,$cid]);
$wrong=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$next,['firstName','lastName','middleName','birthDate'],[],$old);
$reject(static fn()=>$wrong->findVerifiedContact('email','synthetic@example.test'),'campaign mismatch');
dbAccountCheck($dual->deleteContact($subject,$newContact)&&$cutover->status('worker')===['total'=>2,'prepared'=>2,'remaining'=>0]);
echo "MySQL contact lookup dual-index preparation passed\n";

$deployed=false;$deployGate=static function($c)use(&$deployed){return $deployed;};
$online=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$next,$keys,$auth,null,$deployGate);
$activation=['context'=>'worker','expectedActiveIndex'=>'source','activeIndex'=>'target'];
dbAccountCheck($online->onlineStatus('worker')===['activeIndex'=>'source']);
$reject(static fn()=>$online->activateIndex($activation),'deployment gate required');$deployed=true;
$reject(static fn()=>$online->activateIndex(array_replace($activation,['context'=>'guest'])),'forbidden');
$pdo->prepare('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?')->execute([$a,$cid]);
$reject(static fn()=>$online->activateIndex($activation),'staging incomplete');
dbAccountCheck($online->runBatch($input)['staged']===1);
$oldReader=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$old);
dbAccountCheck($online->activateIndex($activation)===['activeIndex'=>'target']&&$online->onlineStatus('worker')===['activeIndex'=>'target']);
$reject(static fn()=>$online->activateIndex($activation),'active index changed');
$reject(static fn()=>$oldReader->findVerifiedContact('email','synthetic@example.test'),'Dual contact lookup required');
$reject(static fn()=>$oldReader->setContact($subject,'email','legacy@example.test'),'Dual contact lookup required');
dbAccountCheck($dual->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
dbAccountCheck($store->findContact($b,'email',$digest($old,$b,'synthetic@example.test'),true)['contactId']===$cid);
$reject(static fn()=>$online->runBatch($input),'Online target index active');
$reject(static fn()=>$cutover->switchIndex(array_replace($sw,['expectedCount'=>2])),'Online target index active');
$added=$dual->setContact($subject,'email','active@example.test');dbAccountCheck(is_string($added)&&$dual->markContactVerified($subject,$added,['verificationAuthorized'=>true]));
dbAccountCheck($dual->findVerifiedContact('email','active@example.test')['contactId']===$added);
$pdo->prepare('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=? AND contact_id=?')->execute([$a,$cid]);
$reject(static fn()=>$dual->findVerifiedContact('email','synthetic@example.test'),'Active contact index incomplete');
dbAccountCheck($online->activateIndex(array_replace($activation,['expectedActiveIndex'=>'target','activeIndex'=>'source']))===['activeIndex'=>'source']);
dbAccountCheck($oldReader->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid&&$oldReader->findVerifiedContact('email','active@example.test')['contactId']===$added);
dbAccountCheck($online->runBatch($input)['staged']===1&&$online->status('worker')===['total'=>3,'prepared'=>3,'remaining'=>0]);
echo "MySQL logical contact index activation passed\n";

$maintenance=false;$gate=static function($c)use(&$maintenance){return $maintenance;};
$compact=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$next,$keys,$auth,$gate);
$reject(static fn()=>$compact->beginConsolidation('worker'),'maintenance barrier required');$maintenance=true;
$reject(static fn()=>$compact->beginConsolidation('worker'),'state mismatch');
$online->activateIndex($activation);
dbAccountCheck($compact->beginConsolidation('worker')===['state'=>'running','total'=>3,'moved'=>0]);
$reject(static fn()=>$compact->finishConsolidation('worker'),'incomplete');
$reject(static fn()=>$dual->findVerifiedContact('email','synthetic@example.test'),'transition unavailable');
$reject(static fn()=>$oldReader->setContact($subject,'email','blocked@example.test'),'maintenance active');
dbAccountCheck($compact->consolidateBatch(['context'=>'worker','limit'=>1])===['batchMoved'=>1,'state'=>'running','total'=>3,'moved'=>1]);
$resumed=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$next,$keys,$auth,$gate);
dbAccountCheck($resumed->consolidationStatus('worker')===['state'=>'running','total'=>3,'moved'=>1]);
$s=$pdo->prepare('SELECT contact_id,target_digest FROM shared_auth_contact_lookup_shadow WHERE application_id=? ORDER BY contact_id LIMIT 1');$s->execute([$a]);$remaining=$s->fetch(PDO::FETCH_ASSOC);
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([str_repeat('d',64),$a,$remaining['contact_id']]);
$reject(static fn()=>$resumed->consolidateBatch(['context'=>'worker','limit'=>1]),'digest mismatch');
dbAccountCheck($resumed->consolidationStatus('worker')['moved']===1);
$pdo->prepare('UPDATE shared_auth_contact_lookup_shadow SET target_digest=? WHERE application_id=? AND contact_id=?')->execute([$remaining['target_digest'],$a,$remaining['contact_id']]);
dbAccountCheck($resumed->consolidateBatch(['context'=>'worker','limit'=>50])===['batchMoved'=>2,'state'=>'running','total'=>3,'moved'=>3]);
dbAccountCheck($resumed->finishConsolidation('worker')===['state'=>'done','total'=>3,'moved'=>3]);
$newReader=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$next);
dbAccountCheck($newReader->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid&&$newReader->findVerifiedContact('email','active@example.test')['contactId']===$added);
dbAccountCheck(is_string($newReader->setContact($subject,'email','fresh@example.test')));
dbAccountCheck($newReader->setContact($otherSubject,'email','synthetic@example.test')===null);
$reject(static fn()=>$oldReader->findVerifiedContact('email','synthetic@example.test'),'key mismatch');
$reject(static fn()=>$oldReader->setContact($subject,'email','obsolete@example.test'),'key mismatch');
$reject(static fn()=>$dual->findVerifiedContact('email','synthetic@example.test'),'transition unavailable');
$s=$pdo->prepare('SELECT count(*) FROM shared_auth_contact_lookup_shadow WHERE application_id=?');$s->execute([$a]);dbAccountCheck((int)$s->fetchColumn()===0);
dbAccountCheck($store->findContact($b,'email',$digest($old,$b,'synthetic@example.test'),true)['contactId']===$cid);
echo "MySQL contact consolidation passed\n";

$third=str_repeat(chr(95),32);$restartAllowed=false;
$restartGate=static function($c)use(&$restartAllowed){return $restartAllowed;};
$cycle=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$next,$third,$keys,$auth,$gate,$restartGate);
$reject(static fn()=>$cycle->restartCampaign('worker'),'deployment gate required');$restartAllowed=true;
$reject(static fn()=>$cycle->restartCampaign('guest'),'forbidden');
$wrongCycle=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$old,$third,$keys,$auth,$gate,$restartGate);
$reject(static fn()=>$wrongCycle->restartCampaign('worker'),'restart mismatch');
$reused=new \SharedPlatform\Auth\ContactLookupStaging($a,$stagingStore,$next,$old,$keys,$auth,$gate,$restartGate);
$reject(static fn()=>$reused->restartCampaign('worker'),'restart mismatch');
$reject(static fn()=>$cycle->runBatch($input),'campaign mismatch');
dbAccountCheck($cycle->restartCampaign('worker')===['activeIndex'=>'source','state'=>'none']);
$reject(static fn()=>$cycle->restartCampaign('worker'),'restart mismatch');
$reject(static fn()=>$resumed->consolidationStatus('worker'),'campaign mismatch');
dbAccountCheck($newReader->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
$reject(static fn()=>$oldReader->findVerifiedContact('email','synthetic@example.test'),'key mismatch');
$reject(static fn()=>$store->findContact($a,'email',$digest($next,$a,'synthetic@example.test'),true),'key mismatch');
$dual2=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$next,['firstName','lastName','middleName','birthDate'],[],$third);
dbAccountCheck($dual2->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
dbAccountCheck(is_string($dual2->setContact($subject,'email','cycle2@example.test')));
dbAccountCheck($cycle->runBatch(['context'=>'worker','limit'=>50])===['staged'=>4,'total'=>5,'prepared'=>5,'remaining'=>0]);
dbAccountCheck($cycle->activateIndex($activation)===['activeIndex'=>'target']);
dbAccountCheck($cycle->beginConsolidation('worker')===['state'=>'running','total'=>5,'moved'=>0]);
dbAccountCheck($cycle->consolidateBatch(['context'=>'worker','limit'=>50])===['batchMoved'=>5,'state'=>'running','total'=>5,'moved'=>5]);
dbAccountCheck($cycle->finishConsolidation('worker')===['state'=>'done','total'=>5,'moved'=>5]);
$finalReader=new ProfileService($store,$a,'enc-stage',static fn($k)=>$k==='enc-stage'?$enc:null,$third);
dbAccountCheck($finalReader->findVerifiedContact('email','synthetic@example.test')['contactId']===$cid);
$reject(static fn()=>$newReader->findVerifiedContact('email','synthetic@example.test'),'key mismatch');
dbAccountCheck($store->findContact($b,'email',$digest($old,$b,'synthetic@example.test'),true)['contactId']===$cid);
echo "MySQL repeat contact rotation passed\n";

$a=$app.'-bot-rotate';$subject=bin2hex(random_bytes(16));$pending=bin2hex(random_bytes(16));$enc=str_repeat(chr(101),32);$source=str_repeat(chr(102),32);$target=str_repeat(chr(103),32);
$resolver=static fn($k)=>$k==='bot-k'?$enc:null;
$keys=new \SharedPlatform\Security\KeyProvider('bot-k',$resolver);
foreach([$subject,$pending] as $s)$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$a,$s]);
foreach(['telegram','max'] as $channel){
    $class=$channel==='telegram'?\SharedPlatform\Notification\PdoTelegramStore::class:\SharedPlatform\Notification\PdoMaxStore::class;
    $old=new $class($pdo,$a,'789','bot-k',$resolver,$source);$next=new $class($pdo,$a,'789','bot-k',$resolver,$target);$other=new $class($pdo,$a,'790','bot-k',$resolver,$source);
    $issue=static function($store,$subjectId,$botId,$destination,$attemptId)use($a,$channel){
        $c=['applicationId'=>$a,'botId'=>$botId,'subjectId'=>$subjectId,'attemptId'=>$attemptId,'sessionDigest'=>str_repeat('b',64),'codeDigest'=>str_repeat('c',64)];
        dbAccountCheck($store->begin($c+['ttlSeconds'=>600])!==null);
        dbAccountCheck($store->claim($c+[($channel==='telegram'?'chatId':'userId')=>$destination]));
        return $c;
    };
    $first=$issue($old,$subject,'789','111111',str_repeat('1',64));dbAccountCheck($old->confirm($first));
    $second=$issue($old,$pending,'789','222222',str_repeat('2',64));
    $otherProof=$issue($other,$subject,'790','333333',str_repeat('3',64));dbAccountCheck($other->confirm($otherProof));
    $gate=false;$allow=static fn($c)=>$c['context']==='worker';$maintain=static function($c)use(&$gate){return $gate;};
    $store=new \SharedPlatform\Notification\PdoBotLookupRotationStore($pdo);
    $rot=new \SharedPlatform\Notification\BotLookupRotation($a,$channel,'789',$source,$target,$keys,$store,$allow,$maintain);
    $reject(static fn()=>$rot->begin('worker'),'maintenance barrier required');$gate=true;
    $reject(static fn()=>$rot->begin('guest'),'forbidden');
    dbAccountCheck($rot->begin('worker')===['state'=>'running','phase'=>'bindings','total'=>2,'moved'=>0]);
    $reject(static fn()=>$old->getDestination($subject),'rotation blocked');
    $reject(static fn()=>$next->confirm($second),'rotation blocked');
    if($channel==='max')$reject(static fn()=>$old->revokeByUserId('111111'),'rotation blocked');
    dbAccountCheck($other->getDestination($subject)==='333333');
    dbAccountCheck($rot->runBatch(['context'=>'worker','limit'=>1])['moved']===1);
    $reject(static fn()=>$rot->finish('worker'),'incomplete');
    $resumed=new \SharedPlatform\Notification\BotLookupRotation($a,$channel,'789',$source,$target,$keys,$store,$allow,$maintain);
    dbAccountCheck($resumed->status('worker')['moved']===1);
    $col=$channel==='telegram'?'chat':'user';$table='shared_'.$channel.'_attempts';
    $s=$pdo->prepare("SELECT {$col}_digest FROM $table WHERE application_id=? AND bot_id='789' AND subject_id=?");$s->execute([$a,$pending]);$digest=$s->fetchColumn();
    $s=$pdo->prepare("UPDATE $table SET {$col}_digest=? WHERE application_id=? AND bot_id='789' AND subject_id=?");$s->execute([str_repeat('d',64),$a,$pending]);
    $reject(static fn()=>$resumed->runBatch(['context'=>'worker']),'source digest mismatch');dbAccountCheck($resumed->status('worker')['moved']===1);
    $s->execute([$digest,$a,$pending]);
    dbAccountCheck($resumed->runBatch(['context'=>'worker'])===['batchMoved'=>1,'state'=>'running','phase'=>'complete','total'=>2,'moved'=>2]);
    dbAccountCheck($resumed->finish('worker')===['state'=>'done','phase'=>'complete','total'=>2,'moved'=>2]);
    $reject(static fn()=>$old->getDestination($subject),'key mismatch');
    dbAccountCheck($next->getDestination($subject)==='111111'&&$next->confirm($second)&&$next->getDestination($pending)==='222222');
    if($channel==='max')dbAccountCheck($next->isDestinationActive('111111')&&$next->revokeByUserId('111111')&&!$next->isDestinationActive('111111'));
    dbAccountCheck($other->getDestination($subject)==='333333');
}
echo "MySQL bot lookup rotation passed\n";

foreach(['RegistrationClaimCode','PdoRegistrationClaimStore','RegistrationClaimIssuer','VerifiedRegistration'] as $class)require_once __DIR__.'/../src/'.$class.'.php';
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/034_registration_claims.sql'));
$claimApp='claim-it-'.bin2hex(random_bytes(8));
$codeKey=random_bytes(32);$lookupKey=random_bytes(32);$encKey=random_bytes(32);
$delivered=null;
$issuer=new \SharedPlatform\Auth\RegistrationClaimIssuer(new \SharedPlatform\Auth\PdoRegistrationClaimStore($pdo),$claimApp,$codeKey,$lookupKey,$encKey,'test-key',
    static function(array $message)use(&$delivered):bool{$delivered=$message['code'];return true;});
$verifier=new \SharedPlatform\Auth\VerifiedRegistration($pdo,$claimApp,$codeKey,$lookupKey,'test-key',static fn($id)=>$encKey,['mode'=>'open','allowAdminCreation'=>false],8);
$input=['displayName'=>'Synthetic student','password'=>'test-passphrase'];
$first=$issuer->issue('email','student@example.test');$firstCode=$delivered;
$second=$issuer->issue('email','student@example.test');$secondCode=$delivered;
dbAccountCheck($first['issued']&&$second['issued']);
$wrong=$firstCode==='000000'?'111111':'000000';
dbAccountCheck(!$verifier->confirm($first['claimId'],$first['credential'],$wrong,$input)['created']);
$createdClaim=$verifier->confirm($first['claimId'],$first['credential'],$firstCode,$input);
dbAccountCheck($createdClaim['created']);
dbAccountCheck(!$verifier->confirm($first['claimId'],$first['credential'],$firstCode,$input)['created']);
dbAccountCheck(!$verifier->confirm($second['claimId'],$second['credential'],$secondCode,$input)['created']);
$count=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_accounts WHERE application_id=?');$count->execute([$claimApp]);dbAccountCheck((int)$count->fetchColumn()===1);
$profile=new ProfileService(new PdoAccountStore($pdo),$claimApp,'test-key',static fn($id)=>$encKey,$lookupKey);
dbAccountCheck($profile->findVerifiedContact('email','student@example.test')['subjectId']===$createdClaim['subjectId']);
$expired=$issuer->issue('email','expired@example.test');$expiredCode=$delivered;
$s=$pdo->prepare('UPDATE shared_auth_registration_claims SET expires_at=UNIX_TIMESTAMP()-1 WHERE application_id=? AND claim_id=?');$s->execute([$claimApp,$expired['claimId']]);
dbAccountCheck(!$verifier->confirm($expired['claimId'],$expired['credential'],$expiredCode,$input)['created']);
echo "MySQL verified registration passed\n";

$limited=$issuer->issue('email','limited@example.test');$limitedCode=$delivered;
$wrong=$limitedCode==='000000'?'111111':'000000';
$attempts=$pdo->prepare('SELECT attempts_remaining FROM shared_auth_registration_claims WHERE application_id=? AND claim_id=?');
dbAccountCheck(!$verifier->confirm($limited['claimId'],str_repeat('0',64),$wrong,$input)['created']);
$attempts->execute([$claimApp,$limited['claimId']]);dbAccountCheck((int)$attempts->fetchColumn()===5);
for($i=0;$i<5;$i++){
    dbAccountCheck(!$verifier->confirm($limited['claimId'],$limited['credential'],$wrong,$input)['created']);
    $attempts->execute([$claimApp,$limited['claimId']]);dbAccountCheck((int)$attempts->fetchColumn()===4-$i);
}
dbAccountCheck(!$verifier->confirm($limited['claimId'],$limited['credential'],$limitedCode,$input)['created']);
echo "MySQL registration attempt limits passed\n";

$retry=$issuer->issue('email','retry@example.test');$retryCode=$delivered;
$claimStore=new \SharedPlatform\Auth\PdoRegistrationClaimStore($pdo);
$proof=new \SharedPlatform\Auth\RegistrationClaimCode($claimApp,$codeKey);
dbAccountCheck(!$claimStore->confirm($claimApp,$retry['claimId'],$retry['credential'],$retryCode,$proof,
    static function(PDO $db,array $row):bool{
        $s=$db->prepare('UPDATE shared_auth_registration_claims SET attempts_remaining=0 WHERE application_id=? AND claim_id=?');
        $s->execute([$row['application_id'],$row['claim_id']]);return false;
    }));
$attempts->execute([$claimApp,$retry['claimId']]);dbAccountCheck((int)$attempts->fetchColumn()===5);
dbAccountCheck($verifier->confirm($retry['claimId'],$retry['credential'],$retryCode,$input)['created']);
echo "MySQL registration finalizer rollback passed\n";

$locked=$issuer->issue('email','locked@example.test');$lockedCode=$delivered;
$otherPdo=$connect();
$otherPdo->exec('SET SESSION innodb_lock_wait_timeout=1');
$otherStore=new \SharedPlatform\Auth\PdoRegistrationClaimStore($otherPdo);
$blocked=false;
dbAccountCheck($claimStore->confirm($claimApp,$locked['claimId'],$locked['credential'],$lockedCode,$proof,
    static function(PDO $db,array $row)use($otherStore,$claimApp,$locked,$lockedCode,$proof,&$blocked):bool{
        try{
            $otherStore->confirm($claimApp,$locked['claimId'],$locked['credential'],$lockedCode,$proof,
                static function():bool{throw new RuntimeException('Concurrent finalizer reached locked claim');});
        }catch(PDOException $e){
            if((int)($e->errorInfo[1]??0)!==1205)throw $e;
            $blocked=true;
        }
        return $blocked;
    }));
dbAccountCheck($blocked&&!$otherPdo->inTransaction());
dbAccountCheck(!$otherStore->confirm($claimApp,$locked['claimId'],$locked['credential'],$lockedCode,$proof,
    static function():bool{throw new RuntimeException('Consumed claim reached finalizer');}));
echo "MySQL registration claim lock isolation passed\n";

require_once __DIR__.'/../src/ContactPasswordLogin.php';
$dummyContactHash=password_hash('synthetic-dummy',PASSWORD_ARGON2ID,['memory_cost'=>65536,'time_cost'=>3,'threads'=>1]);
$contactLogin=new \SharedPlatform\Auth\ContactPasswordLogin(new PdoAccountStore($pdo),$claimApp,'test-key',static fn($id)=>$encKey,$lookupKey,$dummyContactHash);
$emailInput=['channel'=>'email','contact'=>' STUDENT@example.test ','password'=>$input['password']];
$logged=$contactLogin->login($emailInput);
dbAccountCheck($logged['authenticated']&&$logged['subjectId']===$createdClaim['subjectId']);
dbAccountCheck(!$contactLogin->login(array_replace($emailInput,['password'=>'wrong-password']))['authenticated']);
dbAccountCheck(!$contactLogin->login(array_replace($emailInput,['contact'=>'missing@example.test']))['authenticated']);
$phone=$issuer->issue('phone','+12025550123');$phoneCode=$delivered;
$phoneAccount=$verifier->confirm($phone['claimId'],$phone['credential'],$phoneCode,$input);
dbAccountCheck($phoneAccount['created']);
$phoneLogin=$contactLogin->login(['channel'=>'phone','contact'=>'+1 (202) 555-0123','password'=>$input['password']]);
dbAccountCheck($phoneLogin['authenticated']&&$phoneLogin['subjectId']===$phoneAccount['subjectId']);
$unverified=$profile->setContact($createdClaim['subjectId'],'email','unverified@example.test');
dbAccountCheck(is_string($unverified));
dbAccountCheck(!$contactLogin->login(array_replace($emailInput,['contact'=>'unverified@example.test']))['authenticated']);
echo "MySQL contact password login passed\n";

$authStore=new PdoAccountStore($pdo);
$verified=$profile->getVerifiedContact('email','student@example.test');
$account=$authStore->findBySubject($claimApp,$createdClaim['subjectId']);
$contactSnapshot=['subjectId'=>$account['subjectId'],'contactId'=>$verified['contactId'],'channel'=>'email',
    'lookupDigest'=>hash_hmac('sha256',$claimApp."\0email\0".$verified['value'],$lookupKey),
    'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$claimApp,$lookupKey)];
$trustedLogin=new \SharedPlatform\Auth\PasswordLogin($authStore,$claimApp,$dummyContactHash);
dbAccountCheck($profile->deleteContact($account['subjectId'],$verified['contactId']));
dbAccountCheck(!$trustedLogin->loginWithVerifiedContact(['login'=>$account['login'],'password'=>$input['password']],$contactSnapshot)['authenticated']);
dbAccountCheck(!$contactLogin->login($emailInput)['authenticated']);
echo "MySQL stale contact snapshot rejection passed\n";

require_once __DIR__.'/../src/AccountRecovery.php';
$resetService=new \SharedPlatform\Auth\PasswordReset($authStore,$claimApp,900,null,8);
$recoveryMessage=null;$recoveryToken=null;
$recovery=new \SharedPlatform\Auth\AccountRecovery($profile,$resetService,
    static function(array $proof)use(&$recoveryToken):string{$recoveryToken=$proof['token'];return 'https://example.test/reset?token='.$proof['token'];},
    static function(array $message)use(&$recoveryMessage):void{$recoveryMessage=$message;});
dbAccountCheck($recovery->request(['channel'=>'email','contact'=>'unverified@example.test'])===['requested'=>true]);
dbAccountCheck($recoveryMessage===null);
dbAccountCheck($recovery->request(['channel'=>'phone','contact'=>'+12025550123'])===['requested'=>true]);
dbAccountCheck($recoveryMessage['destination']==='+12025550123'&&is_string($recoveryToken));
dbAccountCheck($resetService->redeem(['token'=>$recoveryToken,'newPassword'=>'new-passphrase'])['reset']);
dbAccountCheck(!$resetService->redeem(['token'=>$recoveryToken,'newPassword'=>'other-passphrase'])['reset']);
dbAccountCheck(!$contactLogin->login(['channel'=>'phone','contact'=>'+12025550123','password'=>$input['password']])['authenticated']);
dbAccountCheck($contactLogin->login(['channel'=>'phone','contact'=>'+12025550123','password'=>'new-passphrase'])['authenticated']);
echo "MySQL registered contact recovery passed\n";

$phoneVerified=$profile->getVerifiedContact('phone','+12025550123');
dbAccountCheck(is_array($phoneVerified));
$recoveryContext=$profile->recoveryContext($phoneVerified);
$issuedBeforeRemoval=$resetService->issue($phoneVerified['subjectId'],['recoveryAuthorized'=>true]+$recoveryContext);
dbAccountCheck(is_array($issuedBeforeRemoval));
dbAccountCheck($profile->deleteContact($phoneVerified['subjectId'],$phoneVerified['contactId']));
dbAccountCheck(!$resetService->redeem(['token'=>$issuedBeforeRemoval['token'],'newPassword'=>'another-passphrase'])['reset']);
dbAccountCheck($resetService->issue($phoneVerified['subjectId'],['recoveryAuthorized'=>true]+$recoveryContext)===null);
echo "MySQL stale recovery contact and reset revocation passed\n";

require_once __DIR__.'/../src/PdoOnboardingSessionStore.php';
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/035_registration_onboarding_sessions.sql'));
$onboarding=new \SharedPlatform\Auth\PdoOnboardingSessionStore($pdo);
$pendingRegistration=new \SharedPlatform\Auth\AccountRegistration($authStore,$claimApp,['mode'=>'open','allowAdminCreation'=>false],true,8);
$pendingRecord=$pendingRegistration->prepareAccount(['login'=>bin2hex(random_bytes(24)),'displayName'=>'Pending synthetic','password'=>'test-passphrase']);
dbAccountCheck($authStore->create($pendingRecord,null));
$pendingSubject=$pendingRecord['subjectId'];
$restricted=$onboarding->issue($claimApp,$pendingSubject);
dbAccountCheck(is_array($restricted)&&$restricted['scope']==='onboarding');
dbAccountCheck($onboarding->resolve($claimApp,$restricted['token'])===['subjectId'=>$pendingSubject,'scope'=>'onboarding']);
dbAccountCheck($onboarding->resolve('other-app',$restricted['token'])===null);
dbAccountCheck($onboarding->issue($claimApp,$createdClaim['subjectId'])===null);
$onboarding->revoke($claimApp,$restricted['token']);
dbAccountCheck($onboarding->resolve($claimApp,$restricted['token'])===null);
$expiredOnboarding=$onboarding->issue($claimApp,$pendingSubject);
$expireSession=$pdo->prepare('UPDATE shared_auth_onboarding_sessions SET created_at=UNIX_TIMESTAMP()-120,expires_at=UNIX_TIMESTAMP()-1 WHERE application_id=? AND credential_digest=?');
$expireSession->execute([$claimApp,hash('sha256',$expiredOnboarding['token'])]);
dbAccountCheck($onboarding->resolve($claimApp,$expiredOnboarding['token'])===null);
echo "MySQL restricted onboarding sessions passed\n";

require_once __DIR__.'/../src/DeferredRegistration.php';
$deferred=new \SharedPlatform\Auth\DeferredRegistration($authStore,$claimApp,['mode'=>'open','allowAdminCreation'=>false],8);
$deferredResult=$deferred->begin(['displayName'=>'Deferred synthetic','password'=>'test-passphrase']);
dbAccountCheck($deferredResult['created']&&$deferredResult['scope']==='onboarding');
$deferredAccount=$authStore->findBySubject($claimApp,$deferredResult['subjectId']);
dbAccountCheck($deferredAccount['status']==='pending');
dbAccountCheck($onboarding->resolve($claimApp,$deferredResult['token'])['subjectId']===$deferredResult['subjectId']);
dbAccountCheck(!$trustedLogin->login(['login'=>$deferredAccount['login'],'password'=>'test-passphrase'])['authenticated']);
$closedDeferred=new \SharedPlatform\Auth\DeferredRegistration($authStore,$claimApp,['mode'=>'closed','allowAdminCreation'=>false],8);
dbAccountCheck($closedDeferred->begin(['displayName'=>'Denied synthetic','password'=>'test-passphrase'])===['created'=>false]);
echo "MySQL deferred registration passed\n";

$activationClaim=$issuer->issueForOnboarding($onboarding,$deferredResult['token'],'email','deferred@example.test');$activationCode=$delivered;
$otherPending=$deferred->begin(['displayName'=>'Other synthetic','password'=>'test-passphrase']);
dbAccountCheck(!$issuer->issueForOnboarding($onboarding,str_repeat('0',64),'email','deferred@example.test')['issued']);
dbAccountCheck(!$verifier->activate($otherPending['token'],$activationClaim['claimId'],$activationClaim['credential'],$activationCode)['activated']);
dbAccountCheck(!$verifier->confirm($activationClaim['claimId'],$activationClaim['credential'],$activationCode,['displayName'=>'Other synthetic','password'=>'test-passphrase'])['created']);
$wrong=$activationCode==='000000'?'111111':'000000';
dbAccountCheck(!$verifier->activate($deferredResult['token'],$activationClaim['claimId'],$activationClaim['credential'],$wrong)['activated']);
$activated=$verifier->activate($deferredResult['token'],$activationClaim['claimId'],$activationClaim['credential'],$activationCode);
dbAccountCheck($activated['activated']&&$activated['subjectId']===$deferredResult['subjectId']);
dbAccountCheck(preg_match('/\A[a-f0-9]{64}\z/D',$activated['token'])===1);
$activationSession=$pdo->prepare('SELECT subject_id,expires_at-created_at AS ttl FROM shared_auth_sessions WHERE application_id=? AND digest=?');
$activationSession->execute([$claimApp,hash('sha256',$activated['token'])]);
$sessionRow=$activationSession->fetch(\PDO::FETCH_ASSOC);
dbAccountCheck($sessionRow['subject_id']===$deferredResult['subjectId']&&(int)$sessionRow['ttl']===86400);

dbAccountCheck($onboarding->resolve($claimApp,$deferredResult['token'])===null);
dbAccountCheck(!$verifier->activate($deferredResult['token'],$activationClaim['claimId'],$activationClaim['credential'],$activationCode)['activated']);
dbAccountCheck($contactLogin->login(['channel'=>'email','contact'=>'deferred@example.test','password'=>'test-passphrase'])['subjectId']===$deferredResult['subjectId']);
$duplicatePending=$deferred->begin(['displayName'=>'Duplicate synthetic','password'=>'test-passphrase']);
$duplicateClaim=$issuer->issueForOnboarding($onboarding,$duplicatePending['token'],'email','deferred@example.test');$duplicateCode=$delivered;
dbAccountCheck(!$verifier->activate($duplicatePending['token'],$duplicateClaim['claimId'],$duplicateClaim['credential'],$duplicateCode)['activated']);
dbAccountCheck($authStore->findBySubject($claimApp,$duplicatePending['subjectId'])['status']==='pending');
dbAccountCheck($onboarding->resolve($claimApp,$duplicatePending['token'])!==null);
echo "MySQL deferred activation passed\n";

require_once __DIR__.'/../../security-core/src/RateLimitStore.php';
require_once __DIR__.'/../../security-core/src/PdoRateLimitStore.php';
require_once __DIR__.'/../../security-core/src/RateLimiter.php';
require_once __DIR__.'/../src/RegistrationRateGuard.php';
$pdo->exec(str_replace('CREATE TABLE ','CREATE TABLE IF NOT EXISTS ',file_get_contents(__DIR__.'/../../../database/mysql/007_request_security.sql')));
$rateLimiter=new \SharedPlatform\Security\RateLimiter(new \SharedPlatform\Security\PdoRateLimitStore($pdo,$claimApp),$claimApp,random_bytes(32),static fn():int=>1800000000);
$guard=new \SharedPlatform\Auth\RegistrationRateGuard($rateLimiter);
$guardedIssuer=new \SharedPlatform\Auth\RegistrationClaimIssuer(new \SharedPlatform\Auth\PdoRegistrationClaimStore($pdo),$claimApp,$codeKey,$lookupKey,$encKey,'test-key',static fn(array $message):bool=>true,$guard);
dbAccountCheck(!$guardedIssuer->issue('email','limit@example.test')['issued']);
foreach(['LIMIT@example.test','limit@example.test',' limit@example.test '] as $destination){
    dbAccountCheck($guardedIssuer->issue('email',$destination,'source-a')['issued']);
}
dbAccountCheck(!$guardedIssuer->issue('email','limit@example.test','source-b')['issued']);
for($i=0;$i<10;$i++)dbAccountCheck($guard->allowBegin('source-c'));
dbAccountCheck(!$guard->allowBegin('source-c'));
for($i=0;$i<30;$i++)dbAccountCheck($guard->allowConfirm('source-d'));
dbAccountCheck(!$guard->allowConfirm('source-d'));
echo "MySQL registration rate limits passed\n";

$linkPending=$deferred->begin(['displayName'=>'Email link synthetic','password'=>'test-passphrase']);
$linkMessage=null;
$linkIssuer=new \SharedPlatform\Auth\RegistrationClaimIssuer(new \SharedPlatform\Auth\PdoRegistrationClaimStore($pdo),$claimApp,$codeKey,$lookupKey,$encKey,'test-key',static function(array $message)use(&$linkMessage):bool{$linkMessage=$message;return true;},$guard,true);
$linkVerifier=new \SharedPlatform\Auth\VerifiedRegistration($pdo,$claimApp,$codeKey,$lookupKey,'test-key',static fn($id)=>$encKey,['mode'=>'open','allowAdminCreation'=>false],8,$guard,true);
dbAccountCheck(!$linkIssuer->issue('email','link@example.test','link-source')['issued']);
dbAccountCheck(!$linkIssuer->issueForOnboarding($onboarding,$linkPending['token'],'phone','+15551230000','link-source')['issued']);
$linkResult=$linkIssuer->issueForOnboarding($onboarding,$linkPending['token'],'email','LINK@example.test','link-source');
dbAccountCheck($linkResult===['issued'=>true,'ttlSeconds'=>86400]&&$linkMessage['destination']==='link@example.test');
$linkFirst=$linkMessage;
dbAccountCheck(!$linkIssuer->issueForOnboarding($onboarding,$linkPending['token'],'email','link@example.test','link-source')['issued']);
$remaining=$pdo->prepare('SELECT expires_at-UNIX_TIMESTAMP() FROM shared_auth_registration_claims WHERE application_id=? AND claim_id=?');
$remaining->execute([$claimApp,$linkFirst['claimId']]);dbAccountCheck((int)$remaining->fetchColumn()>=86390);
dbAccountCheck(!$verifier->activate($linkPending['token'],$linkFirst['claimId'],$linkFirst['credential'],$linkFirst['code'])['activated']);
dbAccountCheck(!$linkVerifier->activate($otherPending['token'],$linkFirst['claimId'],$linkFirst['credential'],$linkFirst['code'],'link-source')['activated']);
dbAccountCheck($linkVerifier->activate($linkPending['token'],$linkFirst['claimId'],$linkFirst['credential'],$linkFirst['code'],'link-source')['activated']);
dbAccountCheck(!$linkVerifier->activate($linkPending['token'],$linkFirst['claimId'],$linkFirst['credential'],$linkFirst['code'],'link-source')['activated']);
$linkExpired=$linkIssuer->issueForOnboarding($onboarding,$otherPending['token'],'email','expired-link@example.test','link-source');
dbAccountCheck($linkExpired['issued']);
$pdo->prepare('UPDATE shared_auth_registration_claims SET expires_at=UNIX_TIMESTAMP()-1 WHERE application_id=? AND claim_id=?')->execute([$claimApp,$linkMessage['claimId']]);
dbAccountCheck(!$linkVerifier->activate($otherPending['token'],$linkMessage['claimId'],$linkMessage['credential'],$linkMessage['code'],'link-source')['activated']);
echo "MySQL email link activation passed\n";

require_once __DIR__.'/../src/PdoRegistrationCleanup.php';
$cleanup=new \SharedPlatform\Auth\PdoRegistrationCleanup($pdo);
$cleanupClaim=$issuer->issue('email','cleanup@example.test');
$cleanupSession=$onboarding->issue($claimApp,$pendingSubject);
$expireClaim=$pdo->prepare('UPDATE shared_auth_registration_claims SET expires_at=UNIX_TIMESTAMP()-1 WHERE application_id=? AND claim_id=?');
$expireClaim->execute([$claimApp,$cleanupClaim['claimId']]);
$expireSession->execute([$claimApp,hash('sha256',$cleanupSession['token'])]);
$counts=$cleanup->purgeExpired($claimApp);
dbAccountCheck($counts['claims']>=1&&$counts['onboarding']>=1);
$checkClaim=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_registration_claims WHERE application_id=? AND claim_id=?');
$checkClaim->execute([$claimApp,$cleanupClaim['claimId']]);
dbAccountCheck((int)$checkClaim->fetchColumn()===0);
$checkClaim->execute([$claimApp,$duplicateClaim['claimId']]);
dbAccountCheck((int)$checkClaim->fetchColumn()===1);
dbAccountCheck($onboarding->resolve($claimApp,$duplicatePending['token'])!==null);
dbAccountCheck($authStore->findBySubject($claimApp,$deferredResult['subjectId'])['status']==='active');
echo "MySQL expired registration cleanup passed\n";

$pdo->exec('CREATE TABLE test_registration_extension (application_id VARCHAR(256) NOT NULL,subject_id VARCHAR(256) NOT NULL,PRIMARY KEY(application_id,subject_id)) ENGINE=InnoDB');
$persist=static function(\PDO $db,string $app,string $subject):void{
    dbAccountCheck($db->inTransaction());
    $db->prepare('INSERT INTO test_registration_extension VALUES (?,?)')->execute([$app,$subject]);
};
$extended=$deferred->begin(['displayName'=>'Extended synthetic','password'=>'test-passphrase'],null,$persist);
dbAccountCheck($extended['created']);
$check=$pdo->prepare('SELECT COUNT(*) FROM test_registration_extension WHERE application_id=? AND subject_id=?');
$check->execute([$claimApp,$extended['subjectId']]);
dbAccountCheck((int)$check->fetchColumn()===1);
$failedSubject=null;
try{
    $deferred->begin(['displayName'=>'Rollback synthetic','password'=>'test-passphrase'],null,
        static function(\PDO $db,string $app,string $subject)use($persist,&$failedSubject):void{
            $failedSubject=$subject;$persist($db,$app,$subject);
            throw new \RuntimeException('synthetic product failure');
        });
    throw new \LogicException('Expected rollback');
}catch(\RuntimeException $e){dbAccountCheck($e->getMessage()==='synthetic product failure');}
dbAccountCheck(is_string($failedSubject));
foreach(['shared_auth_accounts','shared_auth_onboarding_sessions','test_registration_extension'] as $table){
    $check=$pdo->prepare("SELECT COUNT(*) FROM $table WHERE application_id=? AND subject_id=?");
    $check->execute([$claimApp,$failedSubject]);
    dbAccountCheck((int)$check->fetchColumn()===0);
}
echo "MySQL registration product extension atomicity passed\n";

require_once __DIR__.'/../src/DisplayNameService.php';
$names=new \SharedPlatform\Auth\DisplayNameService($pdo,$claimApp);
dbAccountCheck($names->get($extended['subjectId'])['displayName']==='Extended synthetic');
dbAccountCheck($names->update($extended['subjectId'],' Новое имя '));
dbAccountCheck($names->get($extended['subjectId'])['displayName']==='Новое имя');
dbAccountCheck($names->update($deferredResult['subjectId'],'Active synthetic'));
dbAccountCheck($names->update($deferredResult['subjectId'],'Active synthetic'));
$otherNames=new \SharedPlatform\Auth\DisplayNameService($pdo,'other-display-name-app');
dbAccountCheck($otherNames->get($extended['subjectId'])===null);
dbAccountCheck(!$otherNames->update($extended['subjectId'],'Forbidden'));
foreach(['',str_repeat('a',161),"bad\nname"] as $invalid){
    try{$names->update($extended['subjectId'],$invalid);throw new \LogicException('Expected validation');}
    catch(\InvalidArgumentException $e){}
}
$pdo->prepare("UPDATE shared_auth_accounts SET status='disabled' WHERE application_id=? AND subject_id=?")->execute([$claimApp,$extended['subjectId']]);
dbAccountCheck($names->get($extended['subjectId'])===null);
dbAccountCheck(!$names->update($extended['subjectId'],'Forbidden'));
echo "MySQL display name checks passed\n";
