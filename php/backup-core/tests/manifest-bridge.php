<?php
declare(strict_types=1);
foreach(['BackupStorageRouter','BackupChunkCodec','BackupManifestCodec'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\BackupChunkCodec;
use SharedPlatform\Backup\BackupManifestCodec;
try{
    $input=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR);
    $codec=new BackupManifestCodec(new BackupChunkCodec(new KeyProvider('backup',fn($id)=>$id==='backup'?str_repeat(chr(5),32):throw new RuntimeException('missing'))));
    if($input['action']==='seal'){
        $result=$codec->seal($input['context']+['streams'=>$input['streams']]);
        $result['bytes']=base64_encode($result['bytes']);
    }elseif($input['action']==='open'){
        $bytes=base64_decode($input['bytes'],true);if($bytes===false)throw new RuntimeException('invalid fixture');
        $result=$codec->open($input['context']+['reference'=>$input['reference']],$bytes);
    }else throw new RuntimeException('invalid action');
    echo json_encode($result,JSON_THROW_ON_ERROR);
}catch(Throwable){fwrite(STDERR,"Backup manifest rejected fixture\n");exit(1);}
