<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Opt-in queued capture; interrupted captures must use a fresh backup ID.
final class QueuedBackupProducer
{
    private const KINDS=['mysql','postgresql','files','configuration','opaque'];
    public function __construct(private PdoBackupRetrySpool $spool,private PdoBackupCatalog $catalog,private BackupChunkCodec $chunks,private BackupManifestCodec $manifest,private \Closure $authorize){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function capture(array $input):array{
        if(!self::id($input['applicationId']??null,256)||!self::id($input['environment']??null,128)||!self::hex($input['backupId']??null))throw new \InvalidArgumentException('Invalid backup producer input');
        $scope=['applicationId'=>$input['applicationId'],'environment'=>$input['environment'],'backupId'=>$input['backupId']];$actor=$input['actor']??null;
        $targets=$input['targets']??null;$sources=$input['sources']??null;
        if(!is_array($targets)||!array_is_list($targets)||count($targets)<1||count($targets)>32||!is_array($sources)||!array_is_list($sources)||count($sources)<1||count($sources)>BackupManifestCodec::MAX_STREAMS)throw new \InvalidArgumentException('Invalid backup producer input');
        $states=[];$seen=[];
        foreach($targets as $t){if(!is_string($t)||!preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)||isset($states[$t]))throw new \InvalidArgumentException('Invalid backup targets');$states[$t]='pending';}
        foreach($sources as $s){if(!is_array($s)||!self::hex($s['streamId']??null)||in_array($s['streamId'],[BackupManifestCodec::MANIFEST_STREAM_ID,str_repeat('f',64)],true)||isset($seen[$s['streamId']])||!in_array($s['kind']??null,self::KINDS,true)||!(($s['open']??null) instanceof \Closure))throw new \InvalidArgumentException('Invalid backup source');$seen[$s['streamId']]=true;}
        $gate=function()use($scope,$actor){if(($this->authorize)($scope+['actor'=>$actor,'action'=>'backup_queue_capture'])!==true)throw new \RuntimeException('Backup capture denied');};
        $gate();if($this->catalog->reserveId($scope+compact('actor','targets'))!==true)throw new \RuntimeException('Backup ID unavailable');
        $streams=[];$chunkCount=0;$totalBytes=0;
        foreach($sources as $source){
            $gate();$streamId=$source['streamId'];$kind=$source['kind'];$refs=[];$buffer='';
            $iterable=($source['open'])($scope+compact('streamId','actor'));
            if(!is_iterable($iterable))throw new \RuntimeException('Invalid backup source stream');
            $flush=function()use(&$buffer,&$refs,&$chunkCount,&$totalBytes,$scope,$streamId,$gate,$targets,$actor){
                $size=strlen($buffer);if($size===0)return;
                if($chunkCount>=BackupManifestCodec::MAX_CHUNKS)throw new \RuntimeException('Backup chunk limit exceeded');
                $gate();$bytes=$this->chunks->encrypt($scope+['streamId'=>$streamId,'index'=>count($refs)],$buffer);
                if(strlen($bytes)<35||substr($bytes,0,4)!=='SBK1')throw new \RuntimeException('Invalid encrypted chunk');
                $n=ord($bytes[4]);$keyId=substr($bytes,5,$n);
                if(!self::id($keyId,128)||strlen($keyId)!==$n||strlen($bytes)!==$size+33+$n)throw new \RuntimeException('Invalid encrypted chunk');
                $objectId=hash('sha256',$bytes);$cipherSize=strlen($bytes);$index=count($refs);
                foreach($targets as $target){
                    $gate();
                    $jobId=hash('sha256',json_encode(['shared-platform-backup-retry',1,$scope['applicationId'],$scope['environment'],$scope['backupId'],$target,$streamId,$index],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR));
                    $r=$this->spool->enqueue($scope+compact('actor','target','streamId','index','keyId','objectId')+['size'=>$cipherSize],$bytes);
                    if(($r['jobId']??null)!==$jobId||!in_array($r['status']??null,['queued','exists'],true))throw new \RuntimeException('Backup chunk staging failed');
                }
                $refs[]=['objectId'=>hash('sha256',$bytes),'size'=>strlen($bytes),'plainSize'=>$size,'keyId'=>$keyId];
                $chunkCount++;$totalBytes+=$size;$buffer='';
            };
            foreach($iterable as $part){
                if(!is_string($part)||strlen($part)<1||strlen($part)>BackupChunkCodec::MAX_PLAINTEXT_BYTES)throw new \RuntimeException('Invalid backup source piece');
                $offset=0;$length=strlen($part);
                while($offset<$length){
                    $n=min(BackupChunkCodec::MAX_PLAINTEXT_BYTES-strlen($buffer),$length-$offset);
                    $buffer.=substr($part,$offset,$n);$offset+=$n;
                    if(strlen($buffer)===BackupChunkCodec::MAX_PLAINTEXT_BYTES)$flush();
                }
            }
            $flush();$streams[]=['streamId'=>$streamId,'kind'=>$kind,'chunks'=>$refs];
        }
        $gate();$sealed=$this->manifest->seal($scope+compact('streams'));
        if($sealed['manifest']['chunkCount']!==$chunkCount||$sealed['manifest']['totalBytes']!==$totalBytes||$sealed['reference']['objectId']!==hash('sha256',$sealed['bytes'])||$sealed['reference']['size']!==strlen($sealed['bytes']))throw new \RuntimeException('Invalid sealed manifest');
        $gate();
        // Eligibility here means intended targets, not verified delivery.
        if($this->catalog->pinManifest($scope+['actor'=>$actor,'reference'=>$sealed['reference'],'bytes'=>$sealed['bytes'],'eligibleTargets'=>$targets])!==true)throw new \RuntimeException('Backup manifest persistence failed');
        return ['status'=>'staged','reference'=>$sealed['reference'],'chunkCount'=>$chunkCount,'totalBytes'=>$totalBytes,'targets'=>$targets,'completeTargets'=>[],'allVerified'=>false,'restoreVerified'=>false];
    }
}
