<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class AppleIdProvider implements OAuthProviderAdapter
{
    private const AUTHORIZE='https://appleid.apple.com/auth/authorize';
    private const TOKEN='https://appleid.apple.com/auth/token';
    private const JWKS='https://appleid.apple.com/auth/keys';
    private \Closure $clientSecret;
    private \Closure $verifyIdToken;
    private \Closure $clock;
    public function __construct(private string $clientId,private string $redirectUri,private \Closure $http,
        callable $clientSecretProvider,callable $verifyIdToken,private int $timeoutMs=5000,?\Closure $clock=null)
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$clientId)||!is_callable($http)||$timeoutMs<1000||$timeoutMs>15000)
            throw new \InvalidArgumentException('Invalid Apple ID configuration');
        $p=parse_url($redirectUri);
        if(!is_array($p)||($p['scheme']??null)!=='https'||isset($p['user'])||isset($p['pass'])||isset($p['fragment'])||
            filter_var($redirectUri,FILTER_VALIDATE_URL)===false||in_array(strtolower(trim($p['host']??'','[]')),['localhost'],true)||
            filter_var(trim($p['host']??'','[]'),FILTER_VALIDATE_IP)!==false)
            throw new \InvalidArgumentException('Apple redirect URI must be public HTTPS');
        $this->clientSecret=\Closure::fromCallable($clientSecretProvider);
        $this->verifyIdToken=\Closure::fromCallable($verifyIdToken);
        $this->clock=$clock??static fn():int=>time();
    }
    private static function secret(mixed $v):bool
    {
        if(!is_string($v)||!preg_match('/\A[A-Za-z0-9_-]{43}\z/D',$v))return false;
        $decoded=base64_decode(strtr($v,'-_','+/').'=',true);
        return $decoded!==false&&strlen($decoded)===32&&rtrim(strtr(base64_encode($decoded),'+/','-_'),'=')===$v;
    }
    private static function jwt(mixed $v):bool
    {
        return is_string($v)&&strlen($v)>=32&&strlen($v)<=16384&&preg_match('/\A[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z/D',$v)===1;
    }
    public function authorizationUrl(array $attempt):string
    {
        if(!self::secret($attempt['state']??null)||!self::secret($attempt['nonce']??null))
            throw new \InvalidArgumentException('Invalid OAuth attempt');
        return self::AUTHORIZE.'?'.http_build_query(['response_type'=>'code id_token','response_mode'=>'form_post',
            'client_id'=>$this->clientId,'redirect_uri'=>$this->redirectUri,'state'=>$attempt['state'],'nonce'=>$attempt['nonce']],'','&',PHP_QUERY_RFC3986);
    }
    private function request(string $body):array
    {
        try{$response=($this->http)('POST',self::TOKEN,['Accept'=>'application/json','Content-Type'=>'application/x-www-form-urlencoded'],$body,$this->timeoutMs);}
        catch(\Throwable){throw new \RuntimeException('Apple OAuth request failed');}
        if(!is_array($response)||($response['status']??null)!==200||!is_string($response['body']??null)||strlen($response['body'])>16384)
            throw new \RuntimeException('Apple OAuth request failed');
        try{$json=json_decode($response['body'],true,16,JSON_THROW_ON_ERROR);}
        catch(\Throwable){throw new \RuntimeException('Apple OAuth response invalid');}
        if(!is_array($json))throw new \RuntimeException('Apple OAuth response invalid');
        return $json;
    }
    private function claims(mixed $v,string $nonce):array
    {
        if(!is_array($v)||($v['iss']??null)!=='https://appleid.apple.com'||!is_string($v['sub']??null)||
            strlen($v['sub'])<1||strlen($v['sub'])>256||preg_match('/[\x00-\x20\x7f]/',$v['sub'])===1||
            !is_int($v['iat']??null)||!is_int($v['exp']??null))
            throw new \RuntimeException('Apple ID token claims invalid');
        $aud=$v['aud']??null;
        $audOk=is_string($aud)?$aud===$this->clientId:
            (is_array($aud)&&in_array($this->clientId,$aud,true)&&count(array_filter($aud,'is_string'))===count($aud));
        if(!$audOk||isset($v['azp'])&&$v['azp']!==$this->clientId||
            is_array($aud)&&count($aud)>1&&($v['azp']??null)!==$this->clientId)
            throw new \RuntimeException('Apple ID token audience invalid');
        if(!is_string($v['nonce']??null)||!hash_equals($nonce,$v['nonce']))
            throw new \RuntimeException('Apple ID token nonce invalid');
        $now=($this->clock)();
        if(!is_int($now)||$now<0||$v['exp']<=$now||$v['iat']<0||$v['iat']>$now+60||$v['exp']<=$v['iat']||
            $v['exp']-$v['iat']>86400||(isset($v['nbf'])&&(!is_int($v['nbf'])||$v['nbf']<0||$v['nbf']>$now+60)))
            throw new \RuntimeException('Apple ID token time invalid');
        return ['provider'=>'apple','subject'=>$v['sub']];
    }
    public function authenticate(mixed $code,mixed $nonce):array
    {
        if(!is_string($code)||strlen($code)<1||strlen($code)>2048||preg_match('/[^\x21-\x7e]/',$code)||!self::secret($nonce))
            throw new \InvalidArgumentException('Invalid Apple authorization response');
        try{$secret=($this->clientSecret)();}catch(\Throwable){throw new \RuntimeException('Apple client credentials unavailable');}
        if(!is_string($secret)||strlen($secret)<1||strlen($secret)>4096||preg_match('/[\x00-\x20\x7f]/',$secret))
            throw new \RuntimeException('Apple client credentials unavailable');
        $body=http_build_query(['grant_type'=>'authorization_code','code'=>$code,'client_id'=>$this->clientId,
            'client_secret'=>$secret,'redirect_uri'=>$this->redirectUri],'','&',PHP_QUERY_RFC3986);
        unset($secret);$token=$this->request($body);
        if(!is_string($token['access_token']??null)||strlen($token['access_token'])<1||strlen($token['access_token'])>8192||
            !is_string($token['token_type']??null)||strtolower($token['token_type'])!=='bearer'||
            !is_int($token['expires_in']??null)||$token['expires_in']<=0||$token['expires_in']>86400||!self::jwt($token['id_token']??null))
            throw new \RuntimeException('Apple token response invalid');
        try{$claims=($this->verifyIdToken)($token['id_token'],['jwksUri'=>self::JWKS,'issuer'=>'https://appleid.apple.com',
            'audience'=>$this->clientId,'algorithms'=>['RS256']]);}
        catch(\Throwable){throw new \RuntimeException('Apple ID token signature verification failed');}
        return $this->claims($claims,$nonce);
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$attempt['nonce']??null);
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$attempt['nonce']??null);
    }

}
