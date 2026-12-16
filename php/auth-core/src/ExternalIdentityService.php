<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class ExternalIdentityService
{
    private array $providers;
    public function __construct(private ExternalIdentityStore $store,private string $applicationId,array $providers)
    {
        if(!self::id($applicationId)||!$providers)throw new \InvalidArgumentException('Invalid external identity configuration');
        foreach($providers as $p)if(!self::id($p))throw new \InvalidArgumentException('Invalid provider');
        $this->providers=array_values($providers);
    }
    private static function id(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    private static function subject(mixed $v):bool
    {
        return is_string($v)&&strlen($v)>=1&&strlen($v)<=256&&preg_match('/[\x00-\x20\x7f]/',$v)!==1;
    }
    private function provider(mixed $v):?string
    {
        return is_string($v)&&in_array($v,$this->providers,true)?$v:null;
    }
    private static function authorized(array $context):bool
    {
        return self::id($context['authenticatedSubjectId']??null)&&
            ($context['sessionVerified']??null)===true&&
            ($context['reauthenticated']??null)===true&&
            ($context['confirmed']??null)===true;
    }

    public function resolve(mixed $provider,mixed $providerSubject):?array
    {
        $p=$this->provider($provider);
        if($p===null||!self::subject($providerSubject))return null;
        $r=$this->store->find($this->applicationId,$p,$providerSubject);
        if($r===null||($r['applicationId']??null)!==$this->applicationId||
            ($r['provider']??null)!==$p||($r['providerSubject']??null)!==$providerSubject||
            !self::id($r['subjectId']??null)||($r['accountStatus']??null)!=='active')return null;
        return ['subjectId'=>$r['subjectId']];
    }

    public function link(mixed $provider,mixed $providerSubject,array $context):array
    {
        $p=$this->provider($provider);
        if($p===null||!self::subject($providerSubject)||!self::authorized($context))return ['linked'=>false];
        return ['linked'=>$this->store->link(['applicationId'=>$this->applicationId,'provider'=>$p,
            'providerSubject'=>$providerSubject,'subjectId'=>$context['authenticatedSubjectId']])];
    }

    public function unlink(mixed $provider,mixed $providerSubject,array $context):array
    {
        $p=$this->provider($provider);
        if($p===null||!self::subject($providerSubject)||!self::authorized($context))return ['unlinked'=>false];
        return ['unlinked'=>$this->store->unlink(['applicationId'=>$this->applicationId,'provider'=>$p,
            'providerSubject'=>$providerSubject,'subjectId'=>$context['authenticatedSubjectId']])];
    }
}
