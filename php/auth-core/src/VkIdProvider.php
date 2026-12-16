<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class VkIdProvider implements OAuthProviderAdapter
{
    private const AUTHORIZE='https://id.vk.ru/authorize';
    private const TOKEN='https://id.vk.ru/oauth2/auth';

    public function __construct(private string $clientId,private string $redirectUri,
        private \Closure $http,private int $timeoutMs=5000)
    {
        if(!preg_match('/\A[0-9]{1,20}\z/D',$clientId)||$timeoutMs<1000||$timeoutMs>15000)
            throw new \InvalidArgumentException('Invalid VK ID configuration');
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
            'state'=>$attempt['state'],'code_challenge'=>$attempt['codeChallenge'],
            'code_challenge_method'=>'s256'
        ],'','&',PHP_QUERY_RFC3986);
    }

    private function request(string $url,string $body):array
    {
        try{$response=($this->http)('POST',$url,['Accept'=>'application/json',
            'Content-Type'=>'application/x-www-form-urlencoded'],$body,$this->timeoutMs);}
        catch(\Throwable){throw new \RuntimeException('VK ID request failed');}
        if(!is_array($response)||($response['status']??null)!==200||
            !is_string($response['body']??null)||strlen($response['body'])>16384)
            throw new \RuntimeException('VK ID request failed');
        try{$json=json_decode($response['body'],true,16,JSON_THROW_ON_ERROR);}
        catch(\Throwable){throw new \RuntimeException('VK ID response invalid');}
        if(!is_array($json))throw new \RuntimeException('VK ID response invalid');
        return $json;
    }

    public function authenticate(mixed $code,mixed $deviceId,mixed $state,mixed $verifier):array
    {
        if(!is_string($code)||strlen($code)<1||strlen($code)>2048||preg_match('/[^\x21-\x7e]/',$code)||
            !is_string($deviceId)||strlen($deviceId)<6||strlen($deviceId)>50||preg_match('/[^\x20-\x7e]/',$deviceId)||
            !self::secret($state)||!self::secret($verifier))
            throw new \InvalidArgumentException('Invalid VK ID authorization response');
        $query=http_build_query(['grant_type'=>'authorization_code','redirect_uri'=>$this->redirectUri,
            'client_id'=>$this->clientId,'code_verifier'=>$verifier,'state'=>$state,'device_id'=>$deviceId],
            '','&',PHP_QUERY_RFC3986);
        $body=http_build_query(['code'=>$code],'','&',PHP_QUERY_RFC3986);
        $token=$this->request(self::TOKEN.'?'.$query,$body);
        $userId=$token['user_id']??null;
        $validUserId=(is_int($userId)&&$userId>0)||
            (is_string($userId)&&preg_match('/\A[0-9]{1,32}\z/D',$userId)===1&&preg_match('/[1-9]/',$userId)===1);
        if(($token['state']??null)!==$state||!$validUserId||
            !is_string($token['access_token']??null)||strlen($token['access_token'])<1||
            strlen($token['access_token'])>8192||!is_string($token['token_type']??null)||
            strtolower($token['token_type'])!=='bearer'||!is_int($token['expires_in']??null)||
            $token['expires_in']<=0)throw new \RuntimeException('VK ID token response invalid');
        return ['provider'=>'vk','subject'=>(string)$userId];
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$response['device_id']??$response['deviceId']??null,
            $response['state']??null,$attempt['verifier']??null);
    }

    public function authenticateResponse(array $response,array $attempt):array
    {
        return $this->authenticate($response['code']??null,$response['device_id']??$response['deviceId']??null,
            $response['state']??null,$attempt['verifier']??null);
    }

}
