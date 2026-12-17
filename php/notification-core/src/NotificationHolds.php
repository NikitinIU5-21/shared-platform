<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationHolds
{
    public function __construct(private string $applicationId,private NotificationHoldStore $store,private \Closure $authorize)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid hold application');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function validHex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        if(!self::validHex($input['jobId']??null)||($action==='hold_release'&&!self::validHex($input['holdId']??null)))throw new \InvalidArgumentException('Invalid hold scope');
        $c=['applicationId'=>$this->applicationId,'jobId'=>$input['jobId']];
        if($action==='hold_release')$c['holdId']=$input['holdId'];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Notification hold forbidden');
        return $c;
    }
    public function place(array $input):?array{return $this->store->place($this->scope($input,'hold_place')+['holdId'=>bin2hex(random_bytes(32))]);}
    public function release(array $input):bool{return $this->store->release($this->scope($input,'hold_release'));}
    public function list(array $input):array{return $this->store->list($this->scope($input,'hold_list'));}
}
