<?php
declare(strict_types=1);
require __DIR__.'/../src/KeyLifecycle.php';
require __DIR__.'/../src/PdoKeyLifecycleStore.php';
use SharedPlatform\Security\KeyLifecycle;
use SharedPlatform\Security\PdoKeyLifecycleStore;
function keyLifeCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Key lifecycle assertion failed');}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo->exec(str_replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS',file_get_contents(__DIR__.'/../../../database/'.$dialect.'/027_key_lifecycle_registry.sql')));
    $c=['applicationId'=>'keys-'.bin2hex(random_bytes(8)),'environment'=>'test','purpose'=>'media','fenceId'=>'fence-1'];
    try{
        $store=new PdoKeyLifecycleStore($pdo);$ready=false;$allowed=true;
        $run=new KeyLifecycle($store,fn()=>true,function()use(&$allowed){return $allowed;},function()use(&$ready){return ['ready'=>$ready,'blockers'=>$ready?[]:['references']];});
        $step=fn($action,$keyId)=>$run->transition($c+compact('action','keyId'));
        $step('stage','old');$step('activate','old');$step('stage','new');
        $stale=$store->read($c);$active=$step('activate','new');
        keyLifeCheck($active['registry']===[['keyId'=>'old','state'=>'decrypt_only'],['keyId'=>'new','state'=>'active']]);
        keyLifeCheck(!$store->advance($c,$stale['revision'],$stale['registry']));
        keyLifeCheck($step('request_retirement','old')['status']==='blocked');
        $ready=true;$pending=$step('request_retirement','old');
        keyLifeCheck($pending['registry'][0]['state']==='retirement_pending'&&!$pending['retirementAuthorized']);
        try{$step('request_retirement','new');throw new LogicException('Expected transition rejection');}catch(RuntimeException $e){keyLifeCheck($e->getMessage()==='Invalid lifecycle transition');}
        keyLifeCheck($step('cancel_retirement','old')['registry'][0]['state']==='decrypt_only');
        $again=$step('request_retirement','old');
        $finalize=fn($revision)=>$run->transition($c+['action'=>'finalize_retirement','keyId'=>'old','expectedRevision'=>$revision]);
        $ready=false;keyLifeCheck($finalize($again['revision'])['status']==='blocked');
        keyLifeCheck($store->read($c)['registry'][0]['state']==='retirement_pending');
        $ready=true;
        try{$finalize($again['revision']-1);throw new LogicException('Expected stale revision rejection');}catch(RuntimeException $e){keyLifeCheck($e->getMessage()==='Stale retirement revision');}
        $retired=$finalize($again['revision']);
        keyLifeCheck($retired['registry'][0]['state']==='retired'&&!$retired['retirementAuthorized']);
        foreach(['cancel_retirement','activate'] as $action){
            try{$step($action,'old');throw new LogicException('Expected retired rejection');}catch(RuntimeException $e){keyLifeCheck($e->getMessage()==='Invalid lifecycle transition');}
        }
        try{$step('stage','old');throw new LogicException('Expected ID reuse rejection');}catch(RuntimeException $e){keyLifeCheck($e->getMessage()==='Key ID already registered or registry full');}
        $allowed=false;try{$step('stage','another');throw new LogicException('Expected denial');}catch(RuntimeException $e){keyLifeCheck($e->getMessage()==='Key lifecycle denied');}
        keyLifeCheck(count($store->read($c)['registry'])===2);
    }finally{$pdo->prepare('DELETE FROM shared_key_lifecycle_registry WHERE application_id=?')->execute([$c['applicationId']]);}
}
