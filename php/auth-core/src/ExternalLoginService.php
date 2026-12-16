<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class ExternalLoginService
{
    private array $adapters=[];
    private const AUTH_HOSTS=['yandex'=>'oauth.yandex.ru','vk'=>'id.vk.ru','google'=>'accounts.google.com','apple'=>'appleid.apple.com'];
    public function __construct(private OAuthAttempts $attempts,private ExternalIdentityService $identities,
        private SessionService $sessions,array $adapters)
    {
        if(!$adapters)throw new \InvalidArgumentException('External login providers are required');
        foreach($adapters as $provider=>$adapter){
            if(!is_string($provider)||!isset(self::AUTH_HOSTS[$provider])||!($adapter instanceof OAuthProviderAdapter))
                throw new \InvalidArgumentException('Invalid external login provider');
            $this->adapters[$provider]=$adapter;
        }
    }
    private function adapter(mixed $provider):?OAuthProviderAdapter
    {
        return is_string($provider)?($this->adapters[$provider]??null):null;
    }
    public function begin(mixed $provider,mixed $browserBinding):array
    {
        $adapter=$this->adapter($provider);
        if($adapter===null||!is_string($browserBinding))return ['started'=>false];
        $attempt=$this->attempts->begin($provider,$browserBinding);
        $url=$adapter->authorizationUrl($attempt);$parts=parse_url($url);
        if(!is_array($parts)||($parts['scheme']??null)!=='https'||($parts['host']??null)!==self::AUTH_HOSTS[$provider]||
            isset($parts['user'])||isset($parts['pass'])||isset($parts['fragment'])||(isset($parts['port'])&&$parts['port']!==443)||filter_var($url,FILTER_VALIDATE_URL)===false)
            throw new \RuntimeException('External provider returned an unsafe authorization URL');
        return ['started'=>true,'authorizationUrl'=>$url,'state'=>$attempt['state'],'expiresAt'=>$attempt['expiresAt']];
    }
    public function complete(mixed $provider,mixed $response,mixed $browserBinding):array
    {
        $adapter=$this->adapter($provider);
        if($adapter===null||!is_array($response)||!is_string($browserBinding))
            return ['authenticated'=>false,'reason'=>'invalid_oauth_attempt'];
        $attempt=$this->attempts->consume($provider,$response['state']??null,$browserBinding);
        if($attempt===null)return ['authenticated'=>false,'reason'=>'invalid_oauth_attempt'];
        try{$identity=$adapter->authenticateResponse($response,$attempt);}
        catch(\Throwable){throw new \RuntimeException('External authentication failed');}
        if(!is_array($identity)||($identity['provider']??null)!==$provider||
            !is_string($identity['subject']??null)||strlen($identity['subject'])<1||
            strlen($identity['subject'])>256||preg_match('/[\x00-\x20\x7f]/',$identity['subject'])===1)
            throw new \RuntimeException('External authentication failed');
        $local=$this->identities->resolve($provider,$identity['subject']);
        if($local===null)return ['authenticated'=>false,'reason'=>'identity_not_linked'];
        $subjectId=$local['subjectId']??null;
        if(!is_string($subjectId)||!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$subjectId))
            throw new \RuntimeException('External authentication failed');
        // The store re-locks the account and provider mapping in one transaction
        // before inserting the session, closing the disable/unlink race after resolve().
        $session=$this->sessions->issueForExternalIdentity($subjectId,$provider,$identity['subject']);
        if($session===null)return ['authenticated'=>false,'reason'=>'identity_not_linked'];
        if(!is_array($session)||!is_string($session['token']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$session['token'])||
            !is_int($session['expiresAt']??null))
            throw new \RuntimeException('External authentication failed');
        return ['authenticated'=>true,'provider'=>$provider,'subjectId'=>$subjectId,
            'token'=>$session['token'],'expiresAt'=>$session['expiresAt']];
    }
}
