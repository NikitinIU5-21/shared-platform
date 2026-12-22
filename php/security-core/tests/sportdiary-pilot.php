<?php
declare(strict_types=1);
require dirname(__DIR__).'/src/Envelope.php';
use SharedPlatform\Security\Envelope;
$key=random_bytes(32);
$scope=['applicationId'=>'mysportdiary-test','ownerId'=>'synthetic-athlete','objectId'=>'synthetic-profile'];
$payload=json_encode(['nickname'=>'fixture','workouts'=>[]],JSON_THROW_ON_ERROR);
$sealed=Envelope::encrypt($payload,$key,'pilot-key',$scope);
if(Envelope::decrypt($sealed,$key,'pilot-key',$scope)!==$payload) throw new RuntimeException('Round trip failed');
foreach(['applicationId','ownerId','objectId'] as $field){
 $foreign=$scope;
 $foreign[$field]='foreign-fixture';
 $denied=false;
 try{Envelope::decrypt($sealed,$key,'pilot-key',$foreign);}catch(RuntimeException $e){$denied=true;}
 if(!$denied) throw new RuntimeException('Scope isolation failed: '.$field);
}
echo "Synthetic MySportDiary security fixture passed\n";
