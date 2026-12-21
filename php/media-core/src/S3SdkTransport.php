<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class S3SdkTransport
{
    public function __construct(private object $client,private string $bucket){
        if($bucket===''||!is_callable([$client,'putObject'])||!is_callable([$client,'getObject'])||!is_callable([$client,'deleteObject']))throw new \InvalidArgumentException('Invalid S3 client');
    }
    public function put(array $r):bool{
        $create=($r['ifNoneMatch']??null)==='*';
        $replace=is_string($r['ifMatch']??null)&&$r['ifMatch']!=='';
        if($create===$replace||!is_string($r['body']??null))throw new \InvalidArgumentException('Conditional write required');
        try{
            $this->client->putObject(['Bucket'=>$this->bucket,'Key'=>$r['key'],'Body'=>$r['body'],'ContentType'=>'application/json']+($create?['IfNoneMatch'=>'*']:['IfMatch'=>$r['ifMatch']]));
            return true;
        }catch(\Aws\Exception\AwsException $e){
            if($e->getStatusCode()===412&&$e->getAwsErrorCode()==='PreconditionFailed')return false;
            throw $e;
        }
    }
    public function get(array $r):?array{
        $max=$r['maxBytes']??null;
        if(!is_int($max)||$max<1||$max>67108864)throw new \InvalidArgumentException('Invalid read limit');
        try{$result=$this->client->getObject(['Bucket'=>$this->bucket,'Key'=>$r['key'],'@http'=>['stream'=>true]]);}
        catch(\Aws\Exception\AwsException $e){
            if($e->getStatusCode()===404&&$e->getAwsErrorCode()==='NoSuchKey')return null;
            throw $e;
        }
        $stream=$result['Body']??null;
        try{
            $etag=$result['ETag']??null;$length=$result['ContentLength']??null;
            if(!$stream instanceof \Psr\Http\Message\StreamInterface||!is_string($etag)||$etag==='')throw new \RuntimeException('Invalid S3 response');
            if($length!==null&&(!is_int($length)||$length<0||$length>$max))throw new \RuntimeException('Invalid S3 content length');
            $body='';
            while(!$stream->eof()){
                $chunk=$stream->read(min(65536,$max-strlen($body)+1));
                if($chunk==='')throw new \RuntimeException('Incomplete S3 stream');
                $body.=$chunk;
                if(strlen($body)>$max)throw new \RuntimeException('S3 object exceeds limit');
            }
            if($length!==null&&strlen($body)!==$length)throw new \RuntimeException('Incomplete S3 object');
            return ['body'=>$body,'etag'=>$etag];
        }finally{if($stream instanceof \Psr\Http\Message\StreamInterface)$stream->close();}
    }
    public function delete(array $r):bool{
        $this->client->deleteObject(['Bucket'=>$this->bucket,'Key'=>$r['key']]);return true;
    }
}
