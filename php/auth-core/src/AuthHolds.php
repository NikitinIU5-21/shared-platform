<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class AuthHolds
{
    public function __construct(private string $applicationId,private AuthHoldStore $store,private \Closure $authorize)
    {
        if(!AccountLifecycle::validId($applicationId))throw new \InvalidArgumentException('Invalid auth hold application');
    }
    public static function validConsent(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,64}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        if(!AccountLifecycle::validId($input['subjectId']??null))throw new \InvalidArgumentException('Invalid hold subject');
        $c=['applicationId'=>$this->applicationId,'subjectId'=>$input['subjectId']];
        if($action==='hold_place'){
            $p=$input['purpose']??null;$v=$input['documentVersion']??null;
            if(!(($p===null&&$v===null)||(self::validConsent($p)&&self::validConsent($v))))throw new \InvalidArgumentException('Invalid consent scope');
            $c+=['purpose'=>$p,'documentVersion'=>$v];
        }
        if($action==='hold_release'){
            if(!AccountLifecycle::validRequest($input['holdId']??null))throw new \InvalidArgumentException('Invalid hold ID');
            $c['holdId']=$input['holdId'];
        }
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Auth hold forbidden');
        return $c;
    }
    public function place(array $input):?array{return $this->store->place($this->scope($input,'hold_place')+['holdId'=>bin2hex(random_bytes(32))]);}
    public function release(array $input):bool{return $this->store->release($this->scope($input,'hold_release'));}
    public function list(array $input):array{return $this->store->list($this->scope($input,'hold_list'));}
}
