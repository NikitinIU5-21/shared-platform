<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/AccountStore.php';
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
require __DIR__.'/../../notification-core/src/NotificationService.php';
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../src/SessionStore.php';
require __DIR__.'/../src/ExternalSessionStore.php';
require __DIR__.'/../src/SessionService.php';
require __DIR__.'/../src/PdoSessionStore.php';

require __DIR__.'/../src/AccountLifecycleStore.php';
require __DIR__.'/../src/AccountLifecycle.php';
require __DIR__.'/../src/PdoAccountLifecycleStore.php';
use SharedPlatform\Auth\AccountLifecycle;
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
$lifeSubject=bin2hex(random_bytes(16));$otherApp=$app.'-other';$lifeLogin='lifecycle'.bin2hex(random_bytes(3));
foreach([$app,$otherApp] as $a){
    $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES(?,?,?,'Lifecycle','synthetic-secret-hash','active',1,1)")->execute([$a,$lifeSubject,$lifeLogin]);
    $pdo->prepare("INSERT INTO shared_auth_sessions(application_id,digest,subject_id,created_at,expires_at) VALUES(?,?,?,1,100)")->execute([$a,str_repeat('a',64),$lifeSubject]);
    $pdo->prepare("INSERT INTO shared_auth_password_resets(application_id,digest,subject_id,created_at,expires_at) VALUES(?,?,?,1,100)")->execute([$a,str_repeat('b',64),$lifeSubject]);
    $pdo->prepare("INSERT INTO shared_auth_consents(application_id,subject_id,purpose,document_version,accepted_at) VALUES(?,?,'test','v1',1)")->execute([$a,$lifeSubject]);
}
$lifeStore=new PdoAccountLifecycleStore($pdo);$ready=false;
$lifecycle=new AccountLifecycle($app,$lifeStore,static fn(array $c):bool=>$c['context']==='trusted',static function(array $c)use(&$ready):bool{return $ready;});
$denied=false;try{$lifecycle->exportMetadata($lifeSubject,'untrusted');}catch(RuntimeException $e){$denied=$e->getMessage()==='Account lifecycle forbidden';}
dbAccountCheck($denied);
$exported=$lifecycle->exportMetadata($lifeSubject,'trusted');
dbAccountCheck($exported['account']['status']==='active'&&$exported['consents'][0]['purpose']==='test'&&!str_contains(json_encode($exported,JSON_THROW_ON_ERROR),'synthetic-secret-hash'));
dbAccountCheck(!$lifecycle->finalizeDeletion($lifeSubject,str_repeat('c',64),'trusted')['erased']);
$req=$lifecycle->beginDeletion($lifeSubject,'trusted');
dbAccountCheck($req['accountStatus']==='disabled'&&$lifecycle->beginDeletion($lifeSubject,'trusted')['requestId']===$req['requestId']);
dbAccountCheck($lifecycle->getDeletion($lifeSubject,'trusted')['requestId']===$req['requestId']);
foreach(['shared_auth_sessions','shared_auth_password_resets'] as $table){
    $stmt=$pdo->prepare('SELECT COUNT(*) FROM '.$table.' WHERE application_id=? AND subject_id=?');
    $stmt->execute([$app,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===0);
    $stmt->execute([$otherApp,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===1);
}
dbAccountCheck($lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['reason']==='cleanup_or_retention_pending');
$ready=true;
dbAccountCheck(!$lifecycle->finalizeDeletion($lifeSubject,str_repeat('c',64),'trusted')['erased']);
dbAccountCheck($lifecycle->finalizeDeletion($lifeSubject,$req['requestId'],'trusted')['erased']);
dbAccountCheck($lifecycle->exportMetadata($lifeSubject,'trusted')===null&&$lifecycle->getDeletion($lifeSubject,'trusted')===null);
$stmt=$pdo->prepare('SELECT COUNT(*) FROM shared_auth_consents WHERE application_id=? AND subject_id=?');
$stmt->execute([$app,$lifeSubject]);dbAccountCheck((int)$stmt->fetchColumn()===0);
dbAccountCheck($lifeStore->exportMetadata(['applicationId'=>$otherApp,'subjectId'=>$lifeSubject])['account']['status']==='active');
echo "MySQL account lifecycle integration passed\n";
