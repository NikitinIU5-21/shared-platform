<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/Envelope.php';
require __DIR__.'/../src/KeyProvider.php';
require __DIR__.'/../src/EnvelopeRotation.php';
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\EnvelopeRotation;
function keyCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Key management test failed');}
$old=str_repeat("\x11",32);$new=str_repeat("\x22",32);
$keys=['key-v1'=>$old,'key-v2'=>$new];
$provider=new KeyProvider('key-v2',static fn(string $id)=>$keys[$id]??null);
$context=['applicationId'=>'demo-app','ownerId'=>'account-42','objectId'=>'profile'];
$plain='synthetic private profile';
$oldEnvelope=Envelope::encrypt($plain,$old,'key-v1',$context);
$rotated=EnvelopeRotation::rotate($oldEnvelope,$provider,$context);
keyCheck($rotated['rotated']===true&&$rotated['envelope']['keyId']==='key-v2');
keyCheck(Envelope::decrypt($rotated['envelope'],$new,'key-v2',$context)===$plain);
$again=EnvelopeRotation::rotate($rotated['envelope'],$provider,$context);
keyCheck($again['rotated']===false&&$again['envelope']===$rotated['envelope']);
try{EnvelopeRotation::rotate($oldEnvelope,$provider,['applicationId'=>'demo-app','ownerId'=>'other','objectId'=>'profile']);throw new RuntimeException('Wrong context accepted');}catch(InvalidArgumentException|RuntimeException $e){}
try{new KeyProvider('missing',static fn(string $id)=>null);throw new RuntimeException('Missing key accepted');}catch(RuntimeException $e){}
try{new KeyProvider('bad key',static fn(string $id)=>$old);throw new RuntimeException('Invalid key ID accepted');}catch(InvalidArgumentException $e){}
try{Envelope::encrypt('x',$old,'bad key',$context);throw new RuntimeException('Invalid envelope key ID accepted');}catch(InvalidArgumentException $e){}
try{Envelope::encrypt('x',$old,'key-v1',['applicationId'=>'demo','ownerId'=>"bad\nvalue",'objectId'=>'profile']);throw new RuntimeException('Invalid AAD accepted');}catch(InvalidArgumentException $e){}
echo "PHP key management tests passed\n";
