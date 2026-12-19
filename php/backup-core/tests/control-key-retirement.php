<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlKeyRetirement.php';
use SharedPlatform\Backup\BackupControlKeyRetirement as Retirement;
$scope=['applicationId'=>'synthetic','environment'=>'test','purpose'=>'backup-control-catalog-v1'];
$input=['scope'=>$scope,'keyId'=>'control','version'=>1];
$i=['scope'=>$scope,'complete'=>true,'dependencies'=>[]];
foreach(['snapshot','replica','hold','recovery-passport'] as $kind){
 $r=Retirement::assess($input+['inventory'=>array_replace($i,['dependencies'=>[['keyId'=>'control','version'=>1,'kind'=>$kind]]])]);
 if($r['eligible']||$r['destructionAuthorized'])throw new RuntimeException('Dependency ignored');
}
foreach([null,array_replace($i,['complete'=>false]),array_replace($i,['scope'=>array_replace($scope,['environment'=>'other'])]),array_replace($i,['dependencies'=>[null]])] as $bad){
 if(Retirement::assess($input+['inventory'=>$bad])['eligible'])throw new RuntimeException('Invalid inventory accepted');
}
$r=Retirement::assess($input+['inventory'=>$i]);
if($r!==['eligible'=>true,'reason'=>'no-reported-dependencies','destructionAuthorized'=>false])throw new RuntimeException('Unexpected assessment');
