<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Backup\BackupStorage;
use SharedPlatform\Backup\BackupStorageRouter;
final class MemoryBackup implements BackupStorage
{
    public array $objects=[];public bool $offline=false;public bool $corrupt=false;
    private function key(array $c):string{return json_encode([$c['applicationId'],$c['environment'],$c['backupId'],$c['objectId']],JSON_THROW_ON_ERROR);}
    public function put(array $location,string $bytes):string{
        if($this->offline)throw new RuntimeException('private host failure');
        $k=$this->key($location);if(isset($this->objects[$k])){if($this->objects[$k]!==$bytes)throw new RuntimeException('conflict');return 'exists';}
        $this->objects[$k]=$bytes;return 'stored';
    }
    public function get(array $location,int $maxBytes):string{
        $b=$this->objects[$this->key($location)]??null;
        if(!is_string($b)||strlen($b)>$maxBytes)throw new RuntimeException('missing');
        return $this->corrupt?'bad':$b;
    }
}
function backupCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Backup assertion failed');}
function backupReject(Closure $f,string $word):void{try{$f();throw new LogicException('Expected rejection');}catch(RuntimeException|InvalidArgumentException $e){backupCheck(str_contains($e->getMessage(),$word));}}
$local=new MemoryBackup();$remote=new MemoryBackup();$denied=new MemoryBackup();$remote->offline=true;
$router=new BackupStorageRouter(['local'=>$local,'remote'=>$remote,'denied'=>$denied],fn($s)=>$s['target']!=='denied');
$c=['applicationId'=>'app','environment'=>'test','backupId'=>str_repeat('a',64),'targets'=>['remote','local','denied']];
$bytes='opaque test bytes';$first=$router->publish($c,$bytes);
backupCheck(array_column($first['results'],'status')===['unavailable','verified','denied']&&!$first['allVerified']&&count($denied->objects)===0);
$remote->offline=false;$second=$router->publish(array_replace($c,['targets'=>['remote','local']]),$bytes);
backupCheck($second['allVerified']&&$second['objectId']===$first['objectId']&&count($local->objects)===1);
$ref=$c+['objectId'=>$first['objectId'],'size'=>$first['size'],'target'=>'remote'];
backupCheck($router->fetch($ref)===$bytes);
backupReject(fn()=>$router->fetch(array_replace($ref,['applicationId'=>'other'])),'unavailable');
$remote->corrupt=true;
backupReject(fn()=>$router->fetch($ref),'unavailable');
backupCheck($router->publish($c,$bytes)['results'][0]['status']==='unverified');
backupReject(fn()=>$router->fetch(array_replace($ref,['target'=>'denied'])),'denied');
backupReject(fn()=>$router->publish(array_replace($c,['targets'=>['local','local']]),$bytes),'targets');
backupReject(fn()=>$router->publish($c,str_repeat('x',BackupStorageRouter::MAX_CHUNK_BYTES+1)),'chunk');
