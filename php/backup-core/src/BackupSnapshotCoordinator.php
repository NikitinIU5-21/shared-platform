<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Same queued protocol as Node; only a verified, complete all-target snapshot is recorded.
final class BackupSnapshotCoordinator
{
    public function __construct(private PdoBackupCatalog $catalog,private BackupStorageRouter $router,private BackupManifestCodec $manifest,private BackupChunkCodec $chunks,private \Closure $authorize){}
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup snapshot scope');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function complete(array $input):array{
        if(!self::id($input['applicationId']??null,256)||!self::id($input['environment']??null,128)||!self::hex($input['backupId']??null))self::invalid();
        $c=['applicationId'=>$input['applicationId'],'environment'=>$input['environment'],'backupId'=>$input['backupId']];$actor=$input['actor']??null;
        $gate=function(?string $target=null)use($c,$actor){
            if(($this->authorize)($c+compact('actor')+['action'=>'backup_snapshot_complete']+($target===null?[]:compact('target')))!==true)throw new \RuntimeException('Backup snapshot completion denied');
        };
        $gate();$saved=$this->catalog->read($c+compact('actor'));$gate();
        if($saved===null||$saved['state']==='reserved')return ['status'=>'not-ready','restoreVerified'=>false];
        if($saved['state']==='recorded')return ['status'=>'recorded','result'=>$saved['result'],'freshVerification'=>false,'restoreVerified'=>false];
        if($saved['state']!=='pinned')throw new \RuntimeException('Invalid backup snapshot state');
        // Catalog authenticates pin and validates both target lists before returning them.
        $all=$saved['targets'];$pin=$saved['pin'];$eligible=$pin['eligibleTargets'];
        if(count($eligible)!==count($all)||array_diff($all,$eligible))throw new \RuntimeException('Backup snapshot does not contain every target');
        $reference=$pin['reference'];$bytes=$pin['bytes'];
        if(strlen($bytes)!==$reference['size']||hash('sha256',$bytes)!==$reference['objectId'])throw new \RuntimeException('Invalid pinned manifest');
        $manifest=$this->manifest->open($c+compact('reference'),$bytes);
        if($manifest['chunkCount']!==$pin['chunkCount']||$manifest['totalBytes']!==$pin['totalBytes'])throw new \RuntimeException('Invalid pinned manifest counts');
        $results=[];
        foreach($all as $target){
            $gate($target);$verified=true;
            foreach($manifest['streams'] as $stream){
                foreach($stream['chunks'] as $index=>$chunk){
                    $gate($target);
                    try{
                        $data=$this->router->fetch($c+compact('actor','target')+['objectId'=>$chunk['objectId'],'size'=>$chunk['size']]);
                        if(strlen($data)!==$chunk['size']||hash('sha256',$data)!==$chunk['objectId'])throw new \RuntimeException('Backup chunk unavailable');
                        $plain=$this->chunks->decrypt($c+['streamId'=>$stream['streamId'],'index'=>$index,'expectedKeyId'=>$chunk['keyId']],$data);
                        if(strlen($plain)!==$chunk['plainSize'])throw new \RuntimeException('Backup chunk invalid');
                    }catch(\Throwable){$verified=false;}
                    finally{unset($plain,$data);}
                    if(!$verified)break;
                }
                if(!$verified)break;
            }
            if(!$verified){$results[]=['target'=>$target,'status'=>'unverified'];continue;}
            $gate($target);$status='unavailable';
            try{
                $r=$this->router->publish($c+['actor'=>$actor,'targets'=>[$target]],$bytes);
                if($r['objectId']===$reference['objectId']&&$r['size']===$reference['size']&&count($r['results'])===1&&$r['results'][0]['target']===$target&&in_array($r['results'][0]['status'],['verified','denied','unverified','unavailable'],true)){
                    $status=$r['results'][0]['status'];if($status==='verified'&&$r['allVerified']!==true)$status='unverified';
                }
            }catch(\Throwable){}
            $gate($target);$results[]=compact('target','status');
        }
        $completeTargets=array_column(array_values(array_filter($results,fn($r)=>$r['status']==='verified')),'target');
        $result=['reference'=>$reference,'chunkCount'=>$manifest['chunkCount'],'totalBytes'=>$manifest['totalBytes'],'results'=>$results,'completeTargets'=>$completeTargets,'allVerified'=>count($completeTargets)===count($all)];
        $gate();
        if(!$result['allVerified'])return ['status'=>'pending','result'=>$result,'restoreVerified'=>false];
        if($this->catalog->recordResult($c+compact('actor','result')))return ['status'=>'recorded','result'=>$result,'freshVerification'=>true,'restoreVerified'=>false];
        $latest=$this->catalog->read($c+compact('actor'));$gate();
        if(($latest['state']??null)==='recorded'&&($latest['result']['allVerified']??null)===true&&$latest['result']['reference']['objectId']===$reference['objectId'])return ['status'=>'recorded','result'=>$latest['result'],'freshVerification'=>false,'restoreVerified'=>false];
        throw new \RuntimeException('Backup completion persistence failed');
    }
}
