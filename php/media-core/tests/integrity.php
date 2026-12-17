<?php
declare(strict_types=1);
foreach(['MediaObjectStore','MediaMetadataStore','FilesystemMediaObjectStore','MediaService','MediaIntegrityInspector'] as $name)require_once __DIR__.'/../src/'.$name.'.php';
foreach(['Envelope','KeyProvider'] as $name)require_once __DIR__.'/../../security-core/src/'.$name.'.php';
use SharedPlatform\Media\MediaMetadataStore;
use SharedPlatform\Media\FilesystemMediaObjectStore;
use SharedPlatform\Media\MediaIntegrityInspector;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
function integrityCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Media integrity check failed');}
$root=sys_get_temp_dir().'/media-integrity-'.bin2hex(random_bytes(8));
$objects=new FilesystemMediaObjectStore($root);
$app='app';$id='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
$context=['applicationId'=>$app,'objectId'=>$id,'ownerId'=>'owner'];
$bytes=hex2bin('89504e470d0a1a0a00000000');$key=str_repeat('k',32);
$keys=new KeyProvider('new',fn($id)=>in_array($id,['old','new'],true)?$key:null);
$metadata=new class implements MediaMetadataStore{
    public ?array $row=null;
    public function insert(array $metadata):bool{throw new LogicException('Unexpected mutation');}
    public function find(string $applicationId,string $objectId):?array{return $this->row;}
    public function markDeleting(string $applicationId,string $objectId,string $ownerId):bool{throw new LogicException('Unexpected mutation');}
    public function delete(string $applicationId,string $objectId,string $ownerId):bool{throw new LogicException('Unexpected mutation');}
};
$metadata->row=$context+['keyId'=>'old','status'=>'active','sizeBytes'=>strlen($bytes),'mimeType'=>'image/png'];
$inspect=new MediaIntegrityInspector($app,$metadata,$objects,$keys,fn($s)=>$s['actor']==='admin');
$seal=fn($id,$ctx)=>Envelope::encrypt($bytes,$key,$id,$ctx);
try{
    try{$inspect->inspect($id,'old','guest');throw new LogicException('Expected denial');}catch(RuntimeException $e){integrityCheck($e->getMessage()==='Media inspection denied');}
    integrityCheck($inspect->inspect($id,'old','admin')['status']==='object_missing');
    integrityCheck($objects->put($app,$id,$seal('old',$context)));
    integrityCheck($inspect->inspect($id,'old','admin')===['status'=>'verified','verified'=>true,'usesKey'=>true]);
    $metadata->row['rotationTargetKeyId']='new';
    integrityCheck($objects->replace($app,$id,$seal('new',$context)));
    integrityCheck($inspect->inspect($id,'old','admin')===['status'=>'pending','verified'=>true,'usesKey'=>false]);
    integrityCheck($objects->replace($app,$id,$seal('new',array_replace($context,['ownerId'=>'other']))));
    integrityCheck($inspect->inspect($id,'old','admin')===['status'=>'authentication_failed','verified'=>false,'usesKey'=>null]);
    integrityCheck($objects->replace($app,$id,$seal('other',$context)));
    integrityCheck($inspect->inspect($id,'old','admin')['status']==='key_mismatch');
    $metadata->row=null;integrityCheck($inspect->inspect($id,'old','admin')['status']==='metadata_missing');
}finally{
    $it=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
    foreach($it as $item){if($item->isDir()&&!$item->isLink())rmdir($item->getPathname());else unlink($item->getPathname());}rmdir($root);
}
