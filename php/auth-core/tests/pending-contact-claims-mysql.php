<?php
declare(strict_types=1);
require_once dirname(__DIR__).'/src/PdoPendingContactClaimStore.php';
require_once dirname(__DIR__,2).'/security-core/src/Envelope.php';
use SharedPlatform\Auth\PdoPendingContactClaimStore;
use SharedPlatform\Security\Envelope;
$dsn=getenv('TEST_MYSQL_DSN');$user=getenv('TEST_MYSQL_USER');$pass=getenv('TEST_MYSQL_PASSWORD');
if(!$dsn||!$user) {fwrite(STDERR,"TEST_MYSQL_DSN and TEST_MYSQL_USER required\n");exit(2);}
$db=new PDO($dsn,$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$db->exec('DROP TABLE IF EXISTS shared_auth_pending_contact_claims');
$sql=file_get_contents(dirname(__DIR__,3).'/database/mysql/036_pending_contact_claims.sql');
$db->exec($sql);
$store=new PdoPendingContactClaimStore($db);
$app='mvd-pending-claim-test';$subject='subject-'.bin2hex(random_bytes(8));
$claimId='123e4567-e89b-42d3-a456-426614174000';
$key=random_bytes(32);$keyId='test-key';
$envelope=Envelope::encrypt(json_encode(['value'=>'test@example.invalid'],JSON_THROW_ON_ERROR),$key,$keyId,
 ['applicationId'=>$app,'ownerId'=>$subject,'objectId'=>$claimId]);
$claim=['applicationId'=>$app,'subjectId'=>$subject,'claimId'=>$claimId,'channel'=>'email',
 'lookupKeyTag'=>hash('sha256','tag'),'lookupDigest'=>hash('sha256','contact'),
 'envelope'=>$envelope,'ttlSeconds'=>3600];
if(!$store->create($claim))throw new RuntimeException('initial claim rejected');
if($store->create($claim))throw new RuntimeException('duplicate active claim accepted');
$found=$store->findActive($app,'email',$claim['lookupKeyTag'],$claim['lookupDigest']);
if(!$found||$found['subjectId']!==$subject||$found['claimId']!==$claimId)throw new RuntimeException('claim lookup failed');
$decoded=Envelope::decrypt($found['envelope'],$key,$keyId,['applicationId'=>$app,'ownerId'=>$subject,'objectId'=>$claimId]);
if($decoded!=='{"value":"test@example.invalid"}')throw new RuntimeException('envelope roundtrip failed');
for($i=0;$i<20;$i++)if(!$store->incrementAttempt($app,$claimId))throw new RuntimeException('attempt increment failed');
if($store->incrementAttempt($app,$claimId))throw new RuntimeException('attempt limit not enforced');
$db->beginTransaction();if($store->consume($app,$claimId)!==false)throw new RuntimeException('attempt-exhausted claim consumed');$db->rollBack();
if(!$store->revoke($app,$claimId))throw new RuntimeException('claim revoke failed');
if($store->findActive($app,'email',$claim['lookupKeyTag'],$claim['lookupDigest'])!==null)throw new RuntimeException('revoked claim still active');
$db->exec('DROP TABLE shared_auth_pending_contact_claims');
echo "PENDING_CONTACT_CLAIMS_MYSQL_OK\n";
