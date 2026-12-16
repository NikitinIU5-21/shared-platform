<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class YandexIdProvider implements OAuthProviderAdapter
{
    private const AUTHORIZE='https://oauth.yandex.ru/authorize';
    private const TOKEN='https://oauth.yandex.ru/token';
    private const USERINFO='https://login.yandex.ru/info';

    public function __construct(private string $clientId,private string $redirectUri,
        private \Closure $http,private int $timeoutMs=5000)
    {
        if(!preg_match('/\A[A-Za-z0-9._-]{1,128}\z/D',$clientId)||
            !is_callable($http)||$timeoutMs<1000||$timeoutMs>15000)throw new \InvalidArgumentException('Invalid Yandex configuration');
        $parts=parse_url($redirectUri);
        $local=is_array($parts)&&in_array($parts['host']??'', ['localhost','127.0.0.1','::1'],true);
        if(!is_array($parts)||
            (($parts['scheme']??null)!=='https'&&!(($parts['scheme']??null)==='http'&&$local))||
            isset($parts['user'])||isset($parts['pass'])||isset($parts['fragment'])||
            filter_var($redirectUri,FILTER_VALIDATE_URL)===false)throw new \InvalidArgumentException('Invalid redirect URI');
    }

    private static function secret(mixed $v):bool
    {
        if(!is_string($v)||!preg_match('/\A[A-Za-z0-9_-]{43}\z/D',$v))return false;
        $decoded=base64_decode(strtr($v,'-_','+/').'=',true);
        return $decoded!==false&&strlen($decoded)===32&&rtrim(strtr(base64_encode($decoded),'+/','-_'),'=')===$v;
    }

    public function authorizationUrl(array $attempt):string
    {
        if(!self::secret($attempt['state']??null)||!self::secret($attempt['codeChallenge']??null)||
            ($attempt['codeChallengeMethod']??null)!=='S256')throw new \InvalidArgumentException('Invalid OAuth attempt');
        return self::AUTHORIZE.'?'.http_build_query([
            'response_type'=>'code','client_id'=>$this->clientId,'redirect_uri'=>$this->redirectUri,
            'scope'=>'login:info','state'=>$attempt['state'],'code_challenge'=>$attempt['codeChallenge'],
            'code_challenge_method'=>'S256'
        ],'','&',PHP_QUERY_RFC3986);
    }

    private function request(string $method,string $url,array $headers,?string $body=null):array
    {
        try{$response=($this->http)($method,$url,$headers,$body,$this->timeoutMs);}
        catch(\Throwable){throw new \RuntimeException('Yandex OAuth request failed');}
        if(!is_array($response)||($response['status']??null)!==200||
            !is_string($response['body']??null)||strlen($response['body'])>16384)
            throw new \RuntimeException('Yandex OAuth request failed');
        try{$json=json_decode($response['body'],true,16,JSON_THROW_ON_ERROR);}
        catch(\Throwable){throw new \RuntimeException('Yandex OAuth response invalid');}
        if(!is_array($json))throw new \RuntimeException('Yandex OAuth response invalid');
        return $json;
    }

    public function authenticate(mixed $code,mixed $verifier):array
    {
        if(!is_string($code)||strlen($code)<1||strlen($code)>2048||
            preg_match('/[^\x21-\x7e]/',$code)||!self::secret($verifier))
            throw new \InvalidArgumentException('Invalid authorization response');
        $body=http_build_query(['grant_type'=>'authorization_code','code'=>$code,
            'client_id'=>$this->clientId,'code_verifier'=>$verifier],'','&',PHP_QUERY_RFC3986);
        $token=$this->request('POST',self::TOKEN,
            ['Accept'=>'application/json','Content-Type'=>'application/x-www-form-urlencoded'],$body);
        if(!is_string($token['access_token']??null)||strlen($token['access_token'])<1||
            strlen($token['access_token'])>8192||!is_string($token['token_type']??null)||
            strtolower($token['token_type'])!=='bearer'||!is_int($token['expires_in']??null)||
            $token['expires_in']<=0)throw new \RuntimeException('Yandex token response invalid');
        $profile=$this->request('GET',self::USERINFO.'?format=json',
            ['Accept'=>'application/json','Authorization'=>'OAuth '.$token['access_token']]);
        if(($profile['client_id']??null)!==$this->clientId||
            !is_string($profile['psuid']??null)||strlen($profile['psuid'])<1||
            strlen($profile['psuid'])>256||preg_match('/[\x00-\x20\x7f]/',$profile['psuid']))
            throw new \RuntimeException('Yandex identity response invalid');
        return ['provider'=>'yandex','subject'=>$profile['psuid']];
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$attempt['verifier']??null);
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$attempt['verifier']??null);
    }

}
