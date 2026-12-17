<?php
declare(strict_types=1);
require __DIR__.'/../src/KeyRetirementPreflight.php';
use SharedPlatform\Security\KeyRetirementPreflight;
function retirementCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Retirement assertion failed');}
$complete=array_fill_keys(['inventoryComplete','inactiveInAllRuntimes','liveReferencesAbsent','rotationAndReplayComplete','backupsRecoverableWithoutKey','maintenanceFenceActive'],true);
foreach(array_keys($complete) as $key){
    foreach([null,false,1,'true'] as $value){
        $e=$complete;$e[$key]=$value;
        $gate=new KeyRetirementPreflight(fn()=>true,fn()=>$e);
        retirementCheck($gate->assess('app','staging','envelope','old')===['ready'=>false,'blockers'=>[$key]]);
    }
}
$gate=new KeyRetirementPreflight(fn($scope,$actor)=>$scope['applicationId']==='app'&&$actor==='admin',fn()=>$complete);
try{$gate->assess('other','staging','envelope','old','admin');throw new LogicException('Expected denial');}catch(RuntimeException $e){retirementCheck($e->getMessage()==='Retirement assessment denied');}
retirementCheck($gate->assess('app','staging','envelope','old','admin')===['ready'=>true,'blockers'=>[]]);
$failed=new KeyRetirementPreflight(fn()=>true,fn()=>throw new RuntimeException('private data'));
retirementCheck($failed->assess('app','staging','envelope','old')===['ready'=>false,'blockers'=>['evidenceUnavailable']]);
