<?php
declare(strict_types=1);
require __DIR__.'/../../security-core/src/KeyProvider.php';
require __DIR__.'/../src/BackupStorageRouter.php';
require __DIR__.'/../src/BackupChunkCodec.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\BackupChunkCodec;
try{
    $input=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
    $keys=new KeyProvider($input['activeKeyId'],fn($id)=>match($id){'old'=>str_repeat(chr(1),32),'next'=>str_repeat(chr(2),32),default=>throw new RuntimeException('missing')});
    $codec=new BackupChunkCodec($keys);
    $bytes=base64_decode($input['bytes'],true);if($bytes===false)throw new RuntimeException('invalid fixture');
    $result=match($input['action']){'encrypt'=>$codec->encrypt($input['context'],$bytes),'decrypt'=>$codec->decrypt($input['context'],$bytes),default=>throw new RuntimeException('invalid action')};
    echo base64_encode($result);
}catch(Throwable){fwrite(STDERR,"Backup codec rejected fixture\n");exit(1);}
