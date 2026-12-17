<?php
declare(strict_types=1);
foreach(['BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','BackupRecoveryPassport','RecoveryPassportStorage','PassportDistributor'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupChunkCodec,BackupManifestCodec,BackupRecoveryPassport,RecoveryPassportStorage,PassportDistributor};
final class PassportMemory implements RecoveryPassportStorage{
    public ?string $bytes=null;public bool $offline=false;public bool $corrupt=false;
    public function put(array $scope,string $bytes):string{
        if($this->offline)throw new RuntimeException('offline');
        if($this->bytes!==null){if($this->bytes!==$bytes)throw new RuntimeException('conflict');return 'exists';}
        $this->bytes=$bytes;return 'stored';
    }
    public function get(array $scope):string{return $this->corrupt?'bad':($this->bytes??throw new RuntimeException('missing'));}
}
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Passport distribution assertion failed');}
$make=fn($id,$n)=>new BackupChunkCodec(new KeyProvider($id,fn($k)=>$k===$id?str_repeat(chr($n),32):throw new RuntimeException('missing')));
$manifest=new BackupManifestCodec($make('backup',5));
$passport=new BackupRecoveryPassport($make('recovery',9),$manifest,fn()=>true);
$c=['applicationId'=>'app','environment'=>'test','backupId'=>str_repeat('a',64)];
$m=$manifest->seal($c+['streams'=>[['streamId'=>str_repeat('b',64),'kind'=>'files','chunks'=>[]]]]);
$record=['state'=>'recorded','targets'=>['disk'],'pin'=>['reference'=>$m['reference'],'bytes'=>$m['bytes'],'eligibleTargets'=>['disk']],'result'=>['reference'=>$m['reference'],'chunkCount'=>0,'totalBytes'=>0,'results'=>[['target'=>'disk','status'=>'verified']],'completeTargets'=>['disk'],'allVerified'=>true]];
$bytes=$passport->seal($c+compact('record'));$one=new PassportMemory();$two=new PassportMemory();$two->offline=true;
$denied=new PassportMemory();
$d=new PassportDistributor(compact('one','two','denied'),$passport,fn($v)=>$v['target']!=='denied');
$input=$c+['targets'=>['two','one','denied']];
$r=$d->publish($input,$bytes);check($r['verifiedTargets']===['one']&&!$r['allVerified']&&!$r['restoreVerified']&&$denied->bytes===null);
$two->offline=false;$r2=$d->publish($input,$bytes);check($r2['digest']===$r['digest']&&$r2['verifiedTargets']===['two','one']&&$two->bytes===$bytes);
$two->corrupt=true;$r3=$d->publish($input,$bytes);check($r3['results'][0]['status']==='unverified');
$bad=$bytes;$bad[strlen($bad)-1]=chr(ord($bad[strlen($bad)-1])^1);
try{$d->publish($input,$bad);throw new LogicException('Expected rejection');}catch(RuntimeException $e){check(str_contains($e->getMessage(),'authentication'));}
check($one->bytes===$bytes&&$two->bytes===$bytes);
