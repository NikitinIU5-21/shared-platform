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
