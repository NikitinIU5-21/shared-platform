<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','PdoBackupCatalog','PdoBackupRetrySpool','BackupRetryWorker','QueuedBackupProducer','BackupSnapshotCoordinator'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupStorage,BackupStorageRouter,BackupChunkCodec,BackupManifestCodec,PdoBackupCatalog,PdoBackupRetrySpool,BackupRetryWorker,QueuedBackupProducer,BackupSnapshotCoordinator};
final class SnapshotMemory implements BackupStorage{
    public array $objects=[],$writes=[];
    public bool $online=false;
    public function put(array $location,string $bytes):string{
        if(!$this->online)throw new RuntimeException('offline');
        $objectId=$location['objectId'];
        if(isset($this->objects[$objectId])){
            if($this->objects[$objectId]!==$bytes)throw new RuntimeException('immutable conflict');
            return 'exists';
        }
        $this->objects[$objectId]=$bytes;$this->writes[]=$objectId;return 'stored';
    }
    public function get(array $location,int $maxBytes):string{
        if(!$this->online||!isset($this->objects[$location['objectId']]))throw new RuntimeException('missing');
        return $this->objects[$location['objectId']];
    }
}
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException('Queued snapshot test failed: '.$label);}
function rejected(callable $fn,string $message):void{
    try{$fn();}catch(RuntimeException|InvalidArgumentException $e){check(str_contains($e->getMessage(),$message),$message);return;}
    throw new LogicException('Expected rejection: '.$message);
}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $connect=fn()=>new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo=$connect();$other=$connect();
    foreach(['029_backup_catalog.sql','031_backup_retry_spool.sql'] as $file){
        $sql=file_get_contents(__DIR__.'/../../../database/'.$dialect.'/'.$file);
        foreach(explode(';',$sql) as $statement){
            if(!trim($statement))continue;
            $pdo->exec(str_replace(['CREATE TABLE','CREATE INDEX'],['CREATE TABLE IF NOT EXISTS','CREATE INDEX IF NOT EXISTS'],$statement));
        }
    }
    $c=['applicationId'=>'snapshot/'.bin2hex(random_bytes(8)),'environment'=>'test','backupId'=>bin2hex(random_bytes(32))];
    $targets=['first','second'];$allowed=true;
    $authorize=function($v)use(&$allowed,$c){return $allowed&&$v['applicationId']===$c['applicationId'];};
    $chunks=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(9),32)));
    $manifest=new BackupManifestCodec($chunks);
    $first=new SnapshotMemory();$second=new SnapshotMemory();$router=new BackupStorageRouter(compact('first','second'),$authorize);
    $catalog=fn()=>new PdoBackupCatalog($pdo,$manifest,$authorize);
    $spool=fn()=>new PdoBackupRetrySpool($other,$chunks,$authorize);
    $capture=fn()=>new QueuedBackupProducer($spool(),$catalog(),$chunks,$manifest,$authorize);
    $complete=fn()=>new BackupSnapshotCoordinator($catalog(),$router,$manifest,$chunks,$authorize);
    $worker=fn()=>new BackupRetryWorker($spool(),$router,$authorize);
    $drain=function(string $target)use($worker,$c){
        for($i=0;$i<5;$i++){
            $r=$worker()->step($c+compact('target'));
            if($r['status']==='idle')return;
            check($r['status']==='verified','worker delivery');
        }
        throw new RuntimeException('Spool did not drain');
    };
    $now=$dialect==='postgresql'?"clock_timestamp()-interval '1 second'":"CURRENT_TIMESTAMP(6)-INTERVAL 1 SECOND";
    try{
        $input=$c+compact('targets')+['sources'=>[
            ['streamId'=>str_repeat('a',64),'kind'=>'files','open'=>fn()=>[str_repeat(chr(3),BackupChunkCodec::MAX_PLAINTEXT_BYTES),'last bytes']],
            ['streamId'=>str_repeat('b',64),'kind'=>'opaque','open'=>fn()=>[]]
        ]];
        $staged=$capture()->capture($input);
        check($staged['status']==='staged'&&$staged['chunkCount']===2&&$staged['totalBytes']===BackupChunkCodec::MAX_PLAINTEXT_BYTES+10&&!$staged['allVerified'],'staged');
        check(!$first->writes&&!$second->writes,'no remote access during capture');
        $saved=$catalog()->read($c);check($saved['state']==='pinned','pin');
        $m=$manifest->open($c+['reference'=>$saved['pin']['reference']],$saved['pin']['bytes']);
        check(count($m['streams'][1]['chunks'])===0,'empty stream');
        $expr=$dialect==='postgresql'?"encode(ciphertext,'hex')":"HEX(ciphertext)";
        $q=$pdo->prepare("SELECT target,object_id,$expr AS bytes_hex FROM shared_backup_retry_spool WHERE application_id=? AND backup_id=? ORDER BY chunk_index,target");
        $q->execute([$c['applicationId'],$c['backupId']]);$rows=$q->fetchAll(PDO::FETCH_ASSOC);$q->closeCursor();
        check(count($rows)===4&&$rows[0]['bytes_hex']===$rows[1]['bytes_hex']&&$rows[2]['bytes_hex']===$rows[3]['bytes_hex'],'identical encrypted bytes');
        check($rows[0]['object_id']===$m['streams'][0]['chunks'][0]['objectId']&&$rows[2]['object_id']===$m['streams'][0]['chunks'][1]['objectId'],'exact manifest references');unset($rows);
        rejected(fn()=>$capture()->capture($input),'ID unavailable');
        $status=$complete()->complete($c);$mid=$staged['reference']['objectId'];
        check($status['status']==='pending'&&$status['result']['completeTargets']===[]&&!isset($first->objects[$mid])&&!isset($second->objects[$mid]),'all offline');
        check($worker()->step($c+['target'=>'second'])['status']==='retry','failed delivery');
        $first->online=true;
        check($worker()->step($c+['target'=>'first'])['status']==='verified','one chunk');
        check($complete()->complete($c)['status']==='pending'&&!isset($first->objects[$mid]),'incomplete target');
        $drain('first');
        $ref=$m['streams'][0]['chunks'][0];$original=$first->objects[$ref['objectId']];$first->objects[$ref['objectId']]=str_repeat(chr(0),$ref['size']);
        check($complete()->complete($c)['status']==='pending'&&!isset($first->objects[$mid]),'corrupt data blocked');
        $first->objects[$ref['objectId']]=$original;
        $status=$complete()->complete($c);
        check($status['status']==='pending'&&$status['result']['completeTargets']===['first']&&end($first->writes)===$mid&&$first->objects[$mid]===$saved['pin']['bytes'],'manifest last');
        check(!isset($second->objects[$mid])&&$catalog()->read($c)['state']==='pinned','partial not finalized');
        $second->online=true;
        $pdo->prepare("UPDATE shared_backup_retry_spool SET next_attempt_at=$now WHERE application_id=? AND backup_id=?")->execute([$c['applicationId'],$c['backupId']]);
        $drain('second');$status=$complete()->complete($c);
        check($status['status']==='recorded'&&$status['freshVerification']&&$status['result']['allVerified']&&end($second->writes)===$mid&&$second->objects[$mid]===$saved['pin']['bytes'],'complete');
        $history=$complete()->complete($c);
        check($history['status']==='recorded'&&!$history['freshVerification']&&!$history['restoreVerified'],'historical only');
        $interrupted=array_replace($c,['backupId'=>bin2hex(random_bytes(32))]);
        rejected(fn()=>$capture()->capture($interrupted+['targets'=>$targets,'sources'=>[['streamId'=>str_repeat('a',64),'kind'=>'files','open'=>function(){yield str_repeat(chr(1),BackupChunkCodec::MAX_PLAINTEXT_BYTES);throw new RuntimeException('source stopped');}]]]),'source stopped');
        check($catalog()->read($interrupted)['state']==='reserved'&&$complete()->complete($interrupted)['status']==='not-ready','interrupted');
        check($complete()->complete(array_replace($c,['environment'=>'other']))['status']==='not-ready','scope isolation');
        // Legacy pin that excludes an intended target must not be completed by the queued coordinator.
        $legacy=array_replace($c,['backupId'=>bin2hex(random_bytes(32))]);check($catalog()->reserveId($legacy+compact('targets')),'reserve legacy');
        $sealed=$manifest->seal($legacy+['streams'=>[['streamId'=>str_repeat('c',64),'kind'=>'opaque','chunks'=>[]]]]);
        check($catalog()->pinManifest($legacy+['reference'=>$sealed['reference'],'bytes'=>$sealed['bytes'],'eligibleTargets'=>['first']]),'pin legacy');
        rejected(fn()=>$complete()->complete($legacy),'does not contain every target');
        $allowed=false;rejected(fn()=>$complete()->complete($c),'denied');
    }finally{
        $pdo->prepare('DELETE FROM shared_backup_retry_spool WHERE application_id=?')->execute([$c['applicationId']]);
        $pdo->prepare('DELETE FROM shared_backup_catalog WHERE application_id=?')->execute([$c['applicationId']]);
    }
    echo "Queued snapshots $dialect passed\n";
}
