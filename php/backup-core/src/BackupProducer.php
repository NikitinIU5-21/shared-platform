<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupProducer
{
    private const KINDS=['mysql','postgresql','files','configuration','opaque'];
    public function __construct(private BackupStorageRouter $router,private BackupChunkCodec $chunks,private BackupManifestCodec $manifest,private \Closure $authorize,private \Closure $reserveId,private \Closure $pinManifest,private \Closure $recordResult){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function produce(array $input):array{
        if(!self::id($input['applicationId']??null,256)||!self::id($input['environment']??null,128)||!self::hex($input['backupId']??null))throw new \InvalidArgumentException('Invalid backup producer input');
        $scope=array_intersect_key($input,array_flip(['applicationId','environment','backupId']));$actor=$input['actor']??null;
        $targets=$input['targets']??null;$sources=$input['sources']??null;
        if(!is_array($targets)||!array_is_list($targets)||count($targets)<1||count($targets)>32||!is_array($sources)||!array_is_list($sources)||count($sources)<1||count($sources)>BackupManifestCodec::MAX_STREAMS)throw new \InvalidArgumentException('Invalid backup producer input');
        $states=[];$seen=[];
        foreach($targets as $t){if(!is_string($t)||!preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)||isset($states[$t]))throw new \InvalidArgumentException('Invalid backup targets');$states[$t]='pending';}
        foreach($sources as $s){if(!is_array($s)||!self::hex($s['streamId']??null)||$s['streamId']===BackupManifestCodec::MANIFEST_STREAM_ID||isset($seen[$s['streamId']])||!in_array($s['kind']??null,self::KINDS,true)||!(($s['open']??null) instanceof \Closure))throw new \InvalidArgumentException('Invalid backup source');$seen[$s['streamId']]=true;}
        $gate=function()use($scope,$actor){if(($this->authorize)($scope+['actor'=>$actor,'action'=>'backup_produce'])!==true)throw new \RuntimeException('Backup production denied');};
        $gate();if(($this->reserveId)($scope+compact('actor','targets'))!==true)throw new \RuntimeException('Backup ID unavailable');
        $pending=function()use(&$states,$targets){return array_values(array_filter($targets,fn($t)=>$states[$t]==='pending'));};
        $publish=function(string $bytes,array $selected)use(&$states,$scope,$actor,$gate):array{
            if(!$selected)throw new \RuntimeException('No verified backup destination remains');
            $gate();$r=$this->router->publish($scope+['actor'=>$actor,'targets'=>$selected],$bytes);
            if(($r['objectId']??null)!==hash('sha256',$bytes)||($r['size']??null)!==strlen($bytes)||!is_array($r['results']??null)||count($r['results'])!==count($selected))throw new \RuntimeException('Invalid backup storage result');
            $seen=[];$verified=[];
            foreach($r['results'] as $row){
                if(!in_array($row['target']??null,$selected,true)||isset($seen[$row['target']])||!in_array($row['status']??null,['verified','denied','unverified','unavailable'],true))throw new \RuntimeException('Invalid backup storage result');
                $seen[$row['target']]=true;
            }
            foreach($r['results'] as $row){if($row['status']==='verified')$verified[]=$row['target'];else $states[$row['target']]=$row['status'];}
            return $verified;
        };
        $streams=[];$chunkCount=0;$totalBytes=0;
        foreach($sources as $source){
            $gate();$streamId=$source['streamId'];$kind=$source['kind'];$refs=[];$buffer='';
            $iterable=($source['open'])($scope+compact('streamId','actor'));
            if(!is_iterable($iterable))throw new \RuntimeException('Invalid backup source stream');
            $flush=function()use(&$buffer,&$refs,&$chunkCount,&$totalBytes,$scope,$streamId,$gate,$pending,$publish){
                $size=strlen($buffer);if($size===0)return;
                if($chunkCount>=BackupManifestCodec::MAX_CHUNKS)throw new \RuntimeException('Backup chunk limit exceeded');
                $gate();$bytes=$this->chunks->encrypt($scope+['streamId'=>$streamId,'index'=>count($refs)],$buffer);
                $n=ord($bytes[4]);$keyId=substr($bytes,5,$n);
                if(!self::id($keyId,128)||strlen($keyId)!==$n||strlen($bytes)!==$size+33+$n)throw new \RuntimeException('Invalid encrypted chunk');
                $publish($bytes,$pending());
                if(!$pending())throw new \RuntimeException('No verified backup destination remains');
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
        if(($this->pinManifest)($scope+['actor'=>$actor,'reference'=>$sealed['reference'],'bytes'=>$sealed['bytes'],'eligibleTargets'=>$pending()])!==true)throw new \RuntimeException('Backup manifest persistence failed');
        $verified=$publish($sealed['bytes'],$pending());foreach($verified as $t)$states[$t]='verified';
        $result=['reference'=>$sealed['reference'],'chunkCount'=>$chunkCount,'totalBytes'=>$totalBytes,'results'=>array_map(fn($target)=>['target'=>$target,'status'=>$states[$target]],$targets),'completeTargets'=>$verified,'allVerified'=>count($verified)===count($targets)];
        $gate();if(($this->recordResult)($scope+compact('actor','result'))!==true)throw new \RuntimeException('Backup result persistence failed');
        return $result;
    }
}
