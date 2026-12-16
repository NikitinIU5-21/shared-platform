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
$wrongContextRejected=false;
try{EnvelopeRotation::rotate($oldEnvelope,$provider,['applicationId'=>'demo-app','ownerId'=>'other','objectId'=>'profile']);}catch(Throwable){$wrongContextRejected=true;}
keyCheck($wrongContextRejected);
$missing=new KeyProvider('key-v2',static fn(string $id)=>$id==='key-v2'?$new:null);
$missingRejected=false;
try{EnvelopeRotation::rotate($oldEnvelope,$missing,$context);}catch(RuntimeException){$missingRejected=true;}
keyCheck($missingRejected);
$invalidIdRejected=false;
try{new KeyProvider('bad key',static fn(string $id)=>$old);}catch(InvalidArgumentException){$invalidIdRejected=true;}
keyCheck($invalidIdRejected);
$badEnvelopeIdRejected=false;
try{Envelope::encrypt('x',$old,'bad key',$context);}catch(InvalidArgumentException){$badEnvelopeIdRejected=true;}
keyCheck($badEnvelopeIdRejected);
$badContextRejected=false;
try{Envelope::encrypt('x',$old,'key-v1',['applicationId'=>'demo','ownerId'=>"bad\nvalue",'objectId'=>'profile']);}catch(InvalidArgumentException){$badContextRejected=true;}
keyCheck($badContextRejected);
echo "PHP key management tests passed\n";
