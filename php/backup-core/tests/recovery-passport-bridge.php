<?php
declare(strict_types=1);
foreach(['BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','BackupRecoveryPassport'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupChunkCodec,BackupManifestCodec,BackupRecoveryPassport};
try{
    $v=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR);
    $make=fn($id,$n)=>new BackupChunkCodec(new KeyProvider($id,fn($k)=>$k===$id?str_repeat(chr($n),32):throw new RuntimeException('missing')));
    $passport=new BackupRecoveryPassport($make('recovery',9),new BackupManifestCodec($make('backup',5)),fn()=>true);
    if($v['action']==='seal'){
        $record=$v['record'];$record['pin']['bytes']=base64_decode($record['pin']['bytes'],true);
        echo base64_encode($passport->seal($v['context']+compact('record')));
    }elseif($v['action']==='open'){
        $bytes=base64_decode($v['bytes'],true);if($bytes===false)throw new RuntimeException('invalid fixture');
        echo json_encode($passport->open($v['context'],$bytes),JSON_THROW_ON_ERROR);
    }else throw new RuntimeException('invalid action');
}catch(Throwable){fwrite(STDERR,"Recovery passport rejected fixture\n");exit(1);}
