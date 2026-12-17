<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','BackupProducer','PdoBackupCatalog'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupStorage,BackupStorageRouter,BackupChunkCodec,BackupManifestCodec,BackupProducer,PdoBackupCatalog};
final class CatalogMemory implements BackupStorage{
    public array $objects=[];
    public function __construct(private bool $offline=false){}
    public function put(array $location,string $bytes):string{if($this->offline)throw new RuntimeException('offline');$this->objects[$location['objectId']]=$bytes;return 'stored';}
    public function get(array $location,int $maxBytes):string{return $this->objects[$location['objectId']]??throw new RuntimeException('missing');}
}
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Catalog test failed');}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo->exec(str_replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS',file_get_contents(__DIR__.'/../../../database/'.$dialect.'/029_backup_catalog.sql')));
    $c=['applicationId'=>'backup-'.bin2hex(random_bytes(8)),'environment'=>'test','backupId'=>bin2hex(random_bytes(32)),'targets'=>['disk','offline']];
    $chunks=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(5),32)));
    $manifest=new BackupManifestCodec($chunks);$allowed=true;
    $authorize=function($s)use(&$allowed,$c){return $allowed&&$s['applicationId']===$c['applicationId'];};
    $factory=fn()=>new PdoBackupCatalog($pdo,$manifest,$authorize);
    $disk=new CatalogMemory();$router=new BackupStorageRouter(['disk'=>$disk,'offline'=>new CatalogMemory(true)],$authorize);
    try{
        $catalog=$factory();
        $producer=new BackupProducer($router,$chunks,$manifest,$authorize,$catalog->reserveId(...),$catalog->pinManifest(...),$catalog->recordResult(...));
        $result=$producer->produce($c+['sources'=>[['streamId'=>str_repeat('b',64),'kind'=>'files','open'=>fn()=>['backup fixture']]]]);
        $saved=$factory()->read($c);
        check($saved['state']==='recorded'&&$saved['result']===$result&&$saved['pin']['bytes']===$disk->objects[$result['reference']['objectId']]);
        check($saved['pin']['eligibleTargets']===['disk']&&$saved['pin']['totalBytes']===14);
        check(!$catalog->reserveId($c)&&!$catalog->recordResult($c+compact('result'))&&$catalog->read(array_replace($c,['environment'=>'other']))===null);
        $d=array_replace($c,['backupId'=>bin2hex(random_bytes(32))]);
        check($catalog->reserveId($d)&&!$factory()->reserveId($d)&&$factory()->read($d)['state']==='reserved');
        $sealed=$manifest->seal($d+['streams'=>[['streamId'=>str_repeat('c',64),'kind'=>'opaque','chunks'=>[]]]]);
        $pin=$d+['reference'=>$sealed['reference'],'bytes'=>$sealed['bytes'],'eligibleTargets'=>['disk']];
        check($catalog->pinManifest($pin)&&!$catalog->pinManifest($pin));
        $forged=['reference'=>$sealed['reference'],'chunkCount'=>0,'totalBytes'=>0,'results'=>[['target'=>'disk','status'=>'verified'],['target'=>'offline','status'=>'verified']],'completeTargets'=>['disk','offline'],'allVerified'=>true];
        try{$catalog->recordResult($d+['result'=>$forged]);throw new LogicException('Expected rejection');}catch(InvalidArgumentException $e){check($e->getMessage()==='Invalid backup catalog record');}
        check($catalog->read($d)['state']==='pinned');
        $allowed=false;try{$catalog->read($c);throw new LogicException('Expected denial');}catch(RuntimeException $e){check($e->getMessage()==='Backup catalog denied');}
    }finally{$pdo->prepare('DELETE FROM shared_backup_catalog WHERE application_id=?')->execute([$c['applicationId']]);}
}
