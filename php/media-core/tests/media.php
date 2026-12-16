<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
require __DIR__.'/../src/MediaObjectStore.php';
require __DIR__.'/../src/MediaMetadataStore.php';
require __DIR__.'/../src/MediaService.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Media\MediaObjectStore;
use SharedPlatform\Media\MediaMetadataStore;
use SharedPlatform\Media\MediaService;
function mediaCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Media test failed');}
function mediaReject(callable $fn):void{$rejected=false;try{$fn();}catch(InvalidArgumentException|RuntimeException){$rejected=true;}mediaCheck($rejected);}
$key=str_repeat("\x31",32);$keys=new KeyProvider('media-k1',static fn(string $id)=>$id==='media-k1'?$key:null);
$objectStore=new class implements MediaObjectStore{
    public array $objects=[];
    public function put(string $app,string $id,array $envelope):bool{$this->objects[$app.':'.$id]=$envelope;return true;}
    public function get(string $app,string $id):?array{return $this->objects[$app.':'.$id]??null;}
    public function delete(string $app,string $id):bool{unset($this->objects[$app.':'.$id]);return true;}
};
$metadataStore=new class implements MediaMetadataStore{
    public array $rows=[];
    public function insert(array $m):bool{$this->rows[$m['applicationId'].':'.$m['objectId']]=$m;return true;}
    public function find(string $app,string $id):?array{return $this->rows[$app.':'.$id]??null;}
    public function markDeleting(string $app,string $id,string $owner):bool{$k=$app.':'.$id;if(!isset($this->rows[$k])||$this->rows[$k]['ownerId']!==$owner)return false;$this->rows[$k]['status']='deleting';return true;}
    public function delete(string $app,string $id,string $owner):bool{$k=$app.':'.$id;if(!isset($this->rows[$k])||$this->rows[$k]['ownerId']!==$owner)return false;unset($this->rows[$k]);return true;}
};
$input="\xFF\xD8\xFF".str_repeat("\0",12);
$service=new MediaService('demo-app',$objectStore,$metadataStore,$keys,
    static fn(array $p):array=>['bytes'=>$p['bytes'],'mimeType'=>'image/jpeg','width'=>2,'height'=>2,'reencoded'=>true,'metadataRemoved'=>true],
    static fn(array $p):bool=>$p['actorId']===$p['ownerId'],clock:static fn():int=>1700000000);
$meta=$service->upload('user-1','user-1',$input);
mediaCheck($meta['status']==='active'&&$meta['mimeType']==='image/jpeg'&&$meta['ownerId']==='user-1');
$stored=$objectStore->get('demo-app',$meta['objectId']);
mediaCheck($stored!==null&&!str_contains(json_encode($stored,JSON_THROW_ON_ERROR),base64_encode($input)));
$read=$service->get('user-1',$meta['objectId']);
mediaCheck($read!==null&&$read['bytes']===$input);
mediaCheck($service->get('user-2',$meta['objectId'])===null);
mediaCheck(!$service->delete('user-2',$meta['objectId']));
mediaCheck($service->delete('user-1',$meta['objectId']));
mediaCheck($service->get('user-1',$meta['objectId'])===null);
mediaCheck($objectStore->get('demo-app',$meta['objectId'])===null);
mediaReject(fn()=>MediaService::sniffImage('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
$badProcessor=new MediaService('demo-app',$objectStore,$metadataStore,$keys,
    static fn(array $p):array=>['bytes'=>$p['bytes'],'mimeType'=>'image/jpeg','width'=>2,'height'=>2,'reencoded'=>false,'metadataRemoved'=>false],
    static fn(array $p):bool=>true);
mediaReject(fn()=>$badProcessor->upload('user-1','user-1',$input));
echo "PHP media tests passed\n";
