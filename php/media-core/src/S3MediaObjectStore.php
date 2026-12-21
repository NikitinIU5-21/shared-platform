<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class S3MediaObjectStore implements MediaObjectStore
{
    public function __construct(private \Closure $putObject,private \Closure $getObject,private \Closure $deleteObject,private int $maxObjectBytes=15728640){
        if($maxObjectBytes<1024||$maxObjectBytes>67108864)throw new \InvalidArgumentException('Invalid S3 object limit');
    }
    private static function validId(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    private static function validObjectId(string $v):bool
    {
        return preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;
    }

    private function validEnvelope(mixed $value):bool
    {
        if(!is_array($value)||count($value)!==5||array_diff(array_keys($value),['version','keyId','iv','tag','data'])||
            ($value['version']??null)!==1||!self::validId($value['keyId']??null)||strlen($value['keyId'])>128)return false;
        foreach(['iv'=>12,'tag'=>16] as $name=>$length){
            $encoded=$value[$name]??null;
            if(!is_string($encoded))return false;
            $decoded=base64_decode($encoded,true);
            if($decoded===false||strlen($decoded)!==$length||base64_encode($decoded)!==$encoded)return false;
        }
        $encoded=$value['data']??null;
        if(!is_string($encoded)||strlen($encoded)>4*(int)ceil($this->maxObjectBytes/3))return false;
        $decoded=base64_decode($encoded,true);
        return $decoded!==false&&strlen($decoded)>0&&strlen($decoded)<=$this->maxObjectBytes&&base64_encode($decoded)===$encoded;
    }

    private function key(string $app,string $id):string{
        if(!self::validId($app)||!self::validObjectId($id))throw new \InvalidArgumentException('Invalid media scope');
        return 'media/v1/'.hash('sha256',$app).'/'.hash('sha256',$id).'.json';
    }
    private function encode(array $envelope):string{
        if(!$this->validEnvelope($envelope))throw new \InvalidArgumentException('Invalid encrypted envelope');
        $body=json_encode($envelope,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);
        if(strlen($body)>$this->maxObjectBytes)throw new \InvalidArgumentException('Encrypted object too large');
        return $body;
    }
    private function read(string $key):?array{
        $r=($this->getObject)(['key'=>$key,'maxBytes'=>$this->maxObjectBytes]);
        if($r===null)return null;
        if(!is_array($r)||!is_string($r['body']??null)||strlen($r['body'])>$this->maxObjectBytes||!is_string($r['etag']??null)||$r['etag']==='')throw new \RuntimeException('Invalid S3 response');
        $envelope=json_decode($r['body'],true,16,JSON_THROW_ON_ERROR);
        if(!$this->validEnvelope($envelope))throw new \RuntimeException('Invalid stored envelope');
        return ['envelope'=>$envelope,'etag'=>$r['etag']];
    }
    private function write(array $request):bool{
        $r=($this->putObject)($request);
        if(!is_bool($r))throw new \RuntimeException('Invalid conditional write response');
        return $r;
    }
    public function put(string $applicationId,string $objectId,array $envelope):bool{
        return $this->write(['key'=>$this->key($applicationId,$objectId),'body'=>$this->encode($envelope),'ifNoneMatch'=>'*']);
    }
    public function get(string $applicationId,string $objectId):?array{
        return $this->read($this->key($applicationId,$objectId))['envelope']??null;
    }
    public function replace(string $applicationId,string $objectId,array $envelope):bool{
        $key=$this->key($applicationId,$objectId);$body=$this->encode($envelope);$old=$this->read($key);
        if($old===null)return false;
        return $this->write(['key'=>$key,'body'=>$body,'ifMatch'=>$old['etag']]);
    }
    public function delete(string $applicationId,string $objectId):bool{
        if(($this->deleteObject)(['key'=>$this->key($applicationId,$objectId)])!==true)throw new \RuntimeException('S3 deletion not confirmed');
        return true;
    }
}
