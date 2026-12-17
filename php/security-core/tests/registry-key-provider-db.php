<?php
declare(strict_types=1);
foreach(['KeyProvider','KeyLifecycle','PdoKeyLifecycleStore','RegistryKeyProvider'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\RegistryKeyProvider;
use SharedPlatform\Security\PdoKeyLifecycleStore;
function registryCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Registry provider assertion failed');}
function registryReject(callable $fn):void{try{$fn();}catch(RuntimeException){return;}throw new LogicException('Expected provider rejection');}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo->exec(str_replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS',file_get_contents(__DIR__.'/../../../database/'.$dialect.'/027_key_lifecycle_registry.sql')));
    $c=['applicationId'=>'provider-'.bin2hex(random_bytes(8)),'environment'=>'test','purpose'=>'media'];
    try{
        $store=new PdoKeyLifecycleStore($pdo);$store->ensure($c);
        $registry=[['keyId'=>'old','state'=>'decrypt_only'],['keyId'=>'next','state'=>'staged'],['keyId'=>'live','state'=>'active'],['keyId'=>'pending','state'=>'retirement_pending'],['keyId'=>'retired','state'=>'retired']];
        registryCheck($store->advance($c,0,$registry));
        $calls=[];$allow=true;$flip=false;$rev=1;
        $resolver=function($s)use(&$calls,&$allow,&$flip){$calls[]=$s;if($flip)$allow=false;return str_repeat('k',32);};
        $guard=function($s)use(&$allow,&$rev){return $allow&&$s['revision']===$rev&&$s['activeKeyId']==='live';};
        $p=RegistryKeyProvider::create($c,$store,'live',$resolver,$guard);
        registryCheck($p->activeKey()['keyId']==='live');registryCheck(strlen($p->getKey('old'))===32);registryCheck(strlen($p->getKey('pending'))===32);
        $n=count($calls);registryReject(fn()=>$p->getKey('next'));registryReject(fn()=>$p->getKey('missing'));registryReject(fn()=>$p->getKey('retired'));
        registryCheck(count($calls)===$n&&end($calls)===$c+['keyId'=>'pending']);
        $rev=2;registryReject(fn()=>$p->activeKey());$rev=1;
        $flip=true;registryReject(fn()=>$p->getKey('old'));$flip=false;$allow=true;
        registryReject(fn()=>RegistryKeyProvider::create($c,$store,'old',$resolver,$guard));
        registryReject(fn()=>RegistryKeyProvider::create($c,$store,'live',$resolver,fn()=>1));
    }finally{$pdo->prepare('DELETE FROM shared_key_lifecycle_registry WHERE application_id=?')->execute([$c['applicationId']]);}
}
