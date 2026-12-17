<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class MediaHolds
{
    public function __construct(private string $applicationId,private MediaHoldStore $store,private \Closure $authorize)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid hold application');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function validHex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public static function validObjectId(mixed $v):bool{return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        if(!self::validObjectId($input['objectId']??null)||($action==='hold_release'&&!self::validHex($input['holdId']??null)))throw new \InvalidArgumentException('Invalid hold scope');
        $c=['applicationId'=>$this->applicationId,'objectId'=>$input['objectId']];
        if($action==='hold_release')$c['holdId']=$input['holdId'];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Media hold forbidden');
        return $c;
    }
    public function place(array $input):?array{return $this->store->place($this->scope($input,'hold_place')+['holdId'=>bin2hex(random_bytes(32))]);}
    public function release(array $input):bool{return $this->store->release($this->scope($input,'hold_release'));}
    public function list(array $input):array{return $this->store->list($this->scope($input,'hold_list'));}
}
