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
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../src/SessionStore.php';
require __DIR__.'/../src/SessionService.php';
require __DIR__.'/../src/PdoSessionStore.php';

use SharedPlatform\Auth\AccountRegistration;
use SharedPlatform\Auth\PasswordLogin;
use SharedPlatform\Auth\PasswordReset;
use SharedPlatform\Auth\ExternalIdentityService;
use SharedPlatform\Auth\PdoAccountStore;
use SharedPlatform\Auth\ProfileService;
use SharedPlatform\Auth\PdoSessionStore;
use SharedPlatform\Auth\SessionService;

function dbAccountCheck(bool $ok):void{if(!$ok)throw new RuntimeException('MySQL account integration failed');}
$dsn=getenv('TEST_MYSQL_DSN');
if(!$dsn)throw new RuntimeException('TEST_MYSQL_DSN required');
$connect=static fn()=>new PDO($dsn,getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),
    [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$pdo=$connect();
$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/002_accounts_profiles.sql'));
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
$exp=$profiles->setContact($created['account']['subjectId'],'phone','+12025550100');
$expIssue=$verification->issue($exp,$vctx);dbAccountCheck($expIssue['issued']);
$age->execute([$app,$exp]);
dbAccountCheck(!$verification->confirm(['contactId'=>$exp,'challengeId'=>$expIssue['challengeId'],'code'=>$sent[2]['code']],$vctx)['verified']);
dbAccountCheck($profiles->deleteContact($created['account']['subjectId'],$exp));
$read->execute([$app,$exp]);dbAccountCheck($read->fetchColumn()===false);
echo "MySQL contact verification integration passed\n";
