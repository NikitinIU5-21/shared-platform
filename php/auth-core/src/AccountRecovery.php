<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class AccountRecovery
{
    private array $channels;
    public function __construct(private ProfileService $profiles,private PasswordReset $passwordReset,
        private \Closure $buildResetUrl,private \Closure $deliver,array $enabledChannels=['email','phone'])
    {
        foreach($enabledChannels as $channel)if(!in_array($channel,['email','phone'],true))throw new \InvalidArgumentException('Invalid recovery channel');
        $this->channels=array_values(array_unique($enabledChannels));
    }
    private static function httpsUrl(mixed $value):string
    {
        if(!is_string($value)||strlen($value)>2048||preg_match('/[\x00-\x20\x7f]/',$value))throw new \InvalidArgumentException('Invalid password reset URL');
        $parts=parse_url($value);
        if(!is_array($parts)||strtolower($parts['scheme']??'')!=='https'||empty($parts['host'])||
            isset($parts['user'])||isset($parts['pass'])||isset($parts['fragment']))throw new \InvalidArgumentException('Invalid password reset URL');
        return $value;
    }
    public function request(array $input):array
    {
        $generic=['requested'=>true];$channel=$input['channel']??null;$contact=$input['contact']??null;
        if(!in_array($channel,$this->channels,true)||!is_string($contact)||$contact===''||strlen($contact)>256)return $generic;
        try{$verified=$this->profiles->getVerifiedContact($channel,$contact);}
        catch(\InvalidArgumentException){return $generic;}
        if($verified===null||!is_string($verified['subjectId']??null)||($verified['channel']??null)!==$channel||
            !is_string($verified['value']??null)||$verified['value']==='')return $generic;
        try{$context=$this->profiles->recoveryContext($verified);}
        catch(\InvalidArgumentException){return $generic;}
        $issued=$this->passwordReset->issue($verified['subjectId'],['recoveryAuthorized'=>true]+$context);
        if($issued===null)return $generic;
        $url=self::httpsUrl(($this->buildResetUrl)(['token'=>$issued['token'],'expiresAt'=>$issued['expiresAt']]));
        try{($this->deliver)(['channel'=>$channel,'destination'=>$verified['value'],'resetUrl'=>$url,'expiresAt'=>$issued['expiresAt']]);}
        catch(\Throwable){}
        return $generic;
    }
}
