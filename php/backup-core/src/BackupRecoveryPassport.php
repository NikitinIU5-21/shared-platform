<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupRecoveryPassport
{
    private const STREAM='ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
    private const MAX_BYTES=16384;
    public function __construct(private BackupChunkCodec $recoveryCodec,private BackupManifestCodec $manifestCodec,private \Closure $authorize){}
    private static function invalid():never{throw new \InvalidArgumentException('Invalid recovery passport');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function scope(array $v):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!self::hex($v['backupId']??null))self::invalid();
        return ['applicationId'=>$v['applicationId'],'environment'=>$v['environment'],'backupId'=>$v['backupId'],'streamId'=>self::STREAM,'index'=>0];
    }
    private static function targets(mixed $v):array{
        if(!is_array($v)||!array_is_list($v)||count($v)<1||count($v)>32)self::invalid();
        $out=[];foreach($v as $t){if(!is_string($t)||!preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)||in_array($t,$out,true))self::invalid();$out[]=$t;}return $out;
    }
    private static function ref(mixed $v):array{
        if(!is_array($v)||!self::hex($v['objectId']??null)||!self::id($v['keyId']??null,128)||!is_int($v['size']??null)||$v['size']<35||$v['size']>BackupStorageRouter::MAX_CHUNK_BYTES)self::invalid();
        return ['objectId'=>$v['objectId'],'size'=>$v['size'],'keyId'=>$v['keyId']];
    }
    private static function normalized(mixed $reference,mixed $completeTargets,mixed $chunkCount,mixed $totalBytes):array{
        if(!is_int($chunkCount)||$chunkCount<0||$chunkCount>8192||!is_int($totalBytes)||$totalBytes<$chunkCount||$totalBytes>$chunkCount*4194143)self::invalid();
        return ['reference'=>self::ref($reference),'completeTargets'=>self::targets($completeTargets),'chunkCount'=>$chunkCount,'totalBytes'=>$totalBytes];
    }
    private static function wire(array $p):string{
        return json_encode(['shared-platform-recovery-passport',1,[$p['reference']['objectId'],$p['reference']['size'],$p['reference']['keyId']],$p['completeTargets'],$p['chunkCount'],$p['totalBytes']],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
    }
    private function gate(array $c,mixed $actor,string $action):void{
        if(($this->authorize)(array_intersect_key($c,array_flip(['applicationId','environment','backupId']))+compact('actor','action'))!==true)throw new \RuntimeException('Recovery passport denied');
    }
    public function seal(array $v):string{
        $c=self::scope($v);$actor=$v['actor']??null;$this->gate($c,$actor,'backup_passport_seal');
        $record=$v['record']??null;$p=$record['pin']??null;$r=$record['result']??null;
        if(($record['state']??null)!=='recorded'||!is_array($p)||!is_array($r)||!is_string($p['bytes']??null))self::invalid();
        $reference=self::ref($p['reference']??null);
        if($reference!==self::ref($r['reference']??null))self::invalid();
        $m=$this->manifestCodec->open($c+compact('reference'),$p['bytes']);
        $all=self::targets($record['targets']??null);$eligible=self::targets($p['eligibleTargets']??null);
        $data=self::normalized($reference,$r['completeTargets']??null,$m['chunkCount'],$m['totalBytes']);
        if(($r['chunkCount']??null)!==$m['chunkCount']||($r['totalBytes']??null)!==$m['totalBytes']||array_diff($eligible,$all)||array_diff($data['completeTargets'],$eligible)||!is_array($r['results']??null)||!array_is_list($r['results'])||count($r['results'])!==count($all))self::invalid();
        $complete=[];
        foreach($all as $i=>$t){$row=$r['results'][$i];if(($row['target']??null)!==$t||!in_array($row['status']??null,['verified','denied','unverified','unavailable'],true))self::invalid();if($row['status']==='verified')$complete[]=$t;}
        if(count($complete)!==count($data['completeTargets'])||array_diff($complete,$data['completeTargets'])||($r['allVerified']??null)!==(count($complete)===count($all)))self::invalid();
        $this->gate($c,$actor,'backup_passport_seal');
        $bytes=$this->recoveryCodec->encrypt($c,self::wire($data));if(strlen($bytes)>self::MAX_BYTES)self::invalid();return $bytes;
    }
    public function open(array $v,string $bytes):array{
        $c=self::scope($v);$actor=$v['actor']??null;$this->gate($c,$actor,'backup_passport_open');
        if(strlen($bytes)<35||strlen($bytes)>self::MAX_BYTES)self::invalid();
        $plain=$this->recoveryCodec->decrypt($c,$bytes);
        $w=json_decode($plain,true,16,JSON_THROW_ON_ERROR);
        if(!is_array($w)||!array_is_list($w)||count($w)!==6||$w[0]!=='shared-platform-recovery-passport'||$w[1]!==1||!is_array($w[2])||!array_is_list($w[2])||count($w[2])!==3)self::invalid();
        $p=self::normalized(['objectId'=>$w[2][0],'size'=>$w[2][1],'keyId'=>$w[2][2]],$w[3],$w[4],$w[5]);
        if(self::wire($p)!==$plain)self::invalid();
        $this->gate($c,$actor,'backup_passport_open');
        return $p+['coverage'=>'historical-delivery','restoreVerified'=>false];
    }
}
