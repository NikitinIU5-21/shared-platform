<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','BackupProducer'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupStorage,BackupStorageRouter,BackupChunkCodec,BackupManifestCodec,BackupProducer};
final class ProducerMemory implements BackupStorage{
    public array $objects=[];
    public function __construct(private bool $failAfterFirst=false){}
    public function put(array $location,string $bytes):string{
        if($this->failAfterFirst&&$this->objects)throw new RuntimeException('offline');
        $this->objects[$location['objectId']]=$bytes;return 'stored';
    }
    public function get(array $location,int $maxBytes):string{return $this->objects[$location['objectId']]??throw new RuntimeException('missing');}
}
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Producer test failed');}
function reject(Closure $f,string $expected):void{try{$f();throw new LogicException('Expected failure');}catch(RuntimeException $e){check(str_contains($e->getMessage(),$expected));}}
$good=new ProducerMemory();$bad=new ProducerMemory(true);
$router=new BackupStorageRouter(['good'=>$good,'bad'=>$bad],fn()=>true);
$chunks=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(5),32)));
$manifest=new BackupManifestCodec($chunks);
$reserved=[];$pins=[];$results=[];
$reserve=function($c)use(&$reserved){if(isset($reserved[$c['backupId']]))return false;$reserved[$c['backupId']]=true;return true;};
$pin=function($c)use(&$pins){$pins[]=$c;return true;};
$record=function($c)use(&$results){$results[]=$c;return true;};
$producer=new BackupProducer($router,$chunks,$manifest,fn()=>true,$reserve,$pin,$record);
$c=['applicationId'=>'app','environment'=>'test','backupId'=>str_repeat('a',64),'targets'=>['bad','good']];
$id=str_repeat('b',64);$plain=str_repeat(chr(7),BackupChunkCodec::MAX_PLAINTEXT_BYTES);
$input=$c+['sources'=>[['streamId'=>$id,'kind'=>'files','open'=>function()use($plain){yield substr($plain,0,100);yield substr($plain,100);yield 'end';}],['streamId'=>str_repeat('c',64),'kind'=>'configuration','open'=>fn()=>[]]]];
$r=$producer->produce($input);
check($r['completeTargets']===['good']&&!$r['allVerified']&&$r['chunkCount']===2&&$r['totalBytes']===strlen($plain)+3);
check(count($good->objects)===3&&count($bad->objects)===1&&!isset($bad->objects[$r['reference']['objectId']]));
check($pins[0]['eligibleTargets']===['good']&&$results[0]['result']===$r);
$m=$manifest->open($c+['reference'=>$r['reference']],$good->objects[$r['reference']['objectId']]);
check(count($m['streams'][1]['chunks'])===0);
foreach($m['streams'][0]['chunks'] as $index=>$ref)check($chunks->decrypt($c+['streamId'=>$id,'index'=>$index,'expectedKeyId'=>$ref['keyId']],$good->objects[$ref['objectId']])===($index===0?$plain:'end'));
reject(fn()=>$producer->produce($input),'ID unavailable');
$broken=array_replace($input,['backupId'=>str_repeat('d',64),'sources'=>[['streamId'=>$id,'kind'=>'mysql','open'=>function(){yield 'part';throw new RuntimeException('capture failed');}]]]);
reject(fn()=>$producer->produce($broken),'capture failed');check(count($pins)===1&&count($results)===1);
