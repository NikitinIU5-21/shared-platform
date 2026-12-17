<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','ReceiverBackupStorage'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Backup\ReceiverBackupStorage;
function clientCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Client assertion failed');}
function rejected(Closure $f):void{try{$f();throw new LogicException('Expected rejection');}catch(RuntimeException|InvalidArgumentException $e){}}
$client=new ReceiverBackupStorage($argv[1],$argv[2],'app','test');
$bytes='synthetic interoperability fixture';
$c=['applicationId'=>'app','environment'=>'test','backupId'=>str_repeat('b',64),'objectId'=>hash('sha256',$bytes),'size'=>strlen($bytes)];
clientCheck($client->get($c,strlen($bytes))===$bytes);
clientCheck($client->put($c,$bytes)==='exists');
$c['backupId']=str_repeat('d',64);
clientCheck($client->put($c,$bytes)==='stored');
clientCheck($client->get($c,strlen($bytes))===$bytes);
rejected(fn()=>$client->get(array_replace($c,['environment'=>'foreign']),strlen($bytes)));
rejected(fn()=>$client->get($c,1));
rejected(fn()=>new ReceiverBackupStorage('http://example.org',$argv[2],'app','test'));
$wrong=new ReceiverBackupStorage($argv[1],str_repeat('c',64),'app','test');
rejected(fn()=>$wrong->get($c,strlen($bytes)));
echo 'PHP receiver client passed'.PHP_EOL;
