<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupManifestCodec
{
    public const MANIFEST_STREAM_ID='0000000000000000000000000000000000000000000000000000000000000000';
    public const MAX_STREAMS=128;
    public const MAX_CHUNKS=8192;
    private const KINDS=['mysql','postgresql','files','configuration','opaque'];
    public function __construct(private BackupChunkCodec $chunks){}
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup manifest');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function scope(array $v):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!self::hex($v['backupId']??null))self::invalid();
        return ['applicationId'=>$v['applicationId'],'environment'=>$v['environment'],'backupId'=>$v['backupId'],'streamId'=>self::MANIFEST_STREAM_ID,'index'=>0];
    }
    private static function normalize(mixed $streams):array{
        if(!is_array($streams)||!array_is_list($streams)||count($streams)<1||count($streams)>self::MAX_STREAMS)self::invalid();
        $streamIds=[];$objects=[];$out=[];$chunkCount=0;$totalBytes=0;
        foreach($streams as $s){
            if(!is_array($s)||!self::hex($s['streamId']??null)||$s['streamId']===self::MANIFEST_STREAM_ID||isset($streamIds[$s['streamId']])||!in_array($s['kind']??null,self::KINDS,true)||!is_array($s['chunks']??null)||!array_is_list($s['chunks'])||count($s['chunks'])>self::MAX_CHUNKS-$chunkCount)self::invalid();
            $streamIds[$s['streamId']]=true;$streamBytes=0;$chunks=[];
            foreach($s['chunks'] as $c){
                if(!is_array($c)||!self::hex($c['objectId']??null)||isset($objects[$c['objectId']])||!self::id($c['keyId']??null,128)||!is_int($c['plainSize']??null)||$c['plainSize']<1||$c['plainSize']>BackupChunkCodec::MAX_PLAINTEXT_BYTES||($c['size']??null)!==$c['plainSize']+33+strlen($c['keyId'])||$c['size']>BackupStorageRouter::MAX_CHUNK_BYTES)self::invalid();
                $objects[$c['objectId']]=true;$chunkCount++;$streamBytes+=$c['plainSize'];
                $chunks[]=['objectId'=>$c['objectId'],'size'=>$c['size'],'plainSize'=>$c['plainSize'],'keyId'=>$c['keyId']];
            }
            $totalBytes+=$streamBytes;$out[]=['streamId'=>$s['streamId'],'kind'=>$s['kind'],'chunks'=>$chunks,'totalBytes'=>$streamBytes];
        }
        return ['version'=>1,'streams'=>$out,'chunkCount'=>$chunkCount,'totalBytes'=>$totalBytes];
    }
    private static function wire(array $m):string{
        return json_encode([1,array_map(fn($s)=>[$s['streamId'],$s['kind'],array_map(fn($c)=>[$c['objectId'],$c['size'],$c['plainSize'],$c['keyId']],$s['chunks'])],$m['streams'])],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
    }
    private static function parse(string $plain):array{
        try{$v=json_decode($plain,true,16,JSON_THROW_ON_ERROR);}catch(\Throwable){self::invalid();}
        if(!is_array($v)||!array_is_list($v)||count($v)!==2||$v[0]!==1||!is_array($v[1])||!array_is_list($v[1]))self::invalid();
        $streams=[];
        foreach($v[1] as $s){
            if(!is_array($s)||!array_is_list($s)||count($s)!==3||!is_array($s[2])||!array_is_list($s[2]))self::invalid();
            $chunks=[];
            foreach($s[2] as $c){
                if(!is_array($c)||!array_is_list($c)||count($c)!==4)self::invalid();
                $chunks[]=['objectId'=>$c[0],'size'=>$c[1],'plainSize'=>$c[2],'keyId'=>$c[3]];
            }
            $streams[]=['streamId'=>$s[0],'kind'=>$s[1],'chunks'=>$chunks];
        }
        $m=self::normalize($streams);
        if(self::wire($m)!==$plain)self::invalid();
        return $m;
    }
    private static function reference(string $bytes):array{
        $size=strlen($bytes);
        if($size<35||$size>BackupStorageRouter::MAX_CHUNK_BYTES||substr($bytes,0,4)!=='SBK1')self::invalid();
        $n=ord($bytes[4]);$keyId=substr($bytes,5,$n);
        if($n<1||$n>128||!self::id($keyId,128)||strlen($keyId)!==$n||$size<=33+$n)self::invalid();
        return ['objectId'=>hash('sha256',$bytes),'size'=>$size,'keyId'=>$keyId];
    }
    public function seal(array $input):array{
        $c=self::scope($input);$m=self::normalize($input['streams']??null);$plain=self::wire($m);
        if(strlen($plain)>BackupChunkCodec::MAX_PLAINTEXT_BYTES)self::invalid();
        $bytes=$this->chunks->encrypt($c,$plain);
        return ['bytes'=>$bytes,'reference'=>self::reference($bytes),'manifest'=>$m];
    }
    public function open(array $input,string $bytes):array{
        $c=self::scope($input);$actual=self::reference($bytes);$expected=$input['reference']??null;
        if(!is_array($expected)||($expected['objectId']??null)!==$actual['objectId']||($expected['size']??null)!==$actual['size']||($expected['keyId']??null)!==$actual['keyId'])self::invalid();
        return self::parse($this->chunks->decrypt($c+['expectedKeyId'=>$actual['keyId']],$bytes));
    }
}
