<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/OAuthProviderAdapter.php';
require_once __DIR__.'/../src/YandexIdProvider.php';
use SharedPlatform\Auth\YandexIdProvider;
function yandexCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Yandex provider test failed');}
$verifier=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$challenge=rtrim(strtr(base64_encode(hash('sha256',$verifier,true)),'+/','-_'),'=');
$state=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$calls=[];
$http=static function($method,$url,$headers,$body,$timeout)use(&$calls){
    $calls[]=compact('method','url','headers','body','timeout');
    if($url==='https://oauth.yandex.ru/token')return ['status'=>200,'body'=>json_encode([
        'token_type'=>'bearer','access_token'=>'secret-access-token','refresh_token'=>'secret-refresh-token','expires_in'=>3600
    ],JSON_THROW_ON_ERROR)];
    return ['status'=>200,'body'=>json_encode([
        'id'=>'123456789','psuid'=>'app-scoped-psuid-123','login'=>'test.login','client_id'=>'client-123',
        'default_email'=>'private@example.test','first_name'=>'Private'
    ],JSON_THROW_ON_ERROR)];
};
$provider=new YandexIdProvider('client-123','https://app.example.test/auth/yandex/callback',$http);
$authUrl=$provider->authorizationUrl(['state'=>$state,'codeChallenge'=>$challenge,'codeChallengeMethod'=>'S256']);
parse_str((string)parse_url($authUrl,PHP_URL_QUERY),$query);
yandexCheck(($query['scope']??null)==='login:info'&&($query['client_id']??null)==='client-123'&&
    ($query['state']??null)===$state&&($query['code_challenge']??null)===$challenge&&
    ($query['code_challenge_method']??null)==='S256'&&!isset($query['client_secret']));
$result=$provider->authenticate('auth-code',$verifier);
yandexCheck($result===['provider'=>'yandex','subject'=>'app-scoped-psuid-123']);
yandexCheck(count($calls)===2&&$calls[0]['method']==='POST'&&$calls[1]['method']==='GET');
yandexCheck(str_contains($calls[0]['body'],'code_verifier=')&&!str_contains($calls[0]['body'],'client_secret'));
yandexCheck(($calls[1]['headers']['Authorization']??null)==='OAuth secret-access-token');
yandexCheck(!str_contains(json_encode($result),'private@example.test')&&!str_contains(json_encode($result),'secret-access-token'));
$badHttp=static fn()=>['status'=>200,'body'=>json_encode(['token_type'=>'bearer','access_token'=>'x','expires_in'=>3600])];
$bad=new YandexIdProvider('client-123','https://app.example.test/callback',static function($method,$url)use($badHttp){
    return str_ends_with($url,'/token')?$badHttp():['status'=>200,'body'=>'{"id":"1","psuid":"attacker-psuid","login":"u","client_id":"attacker"}'];
});
try{$bad->authenticate('code',$verifier);throw new RuntimeException('Expected client ID mismatch');}
catch(RuntimeException $e){yandexCheck($e->getMessage()==='Yandex identity response invalid');}
try{new YandexIdProvider('x','http://example.test/callback',$http);throw new RuntimeException('Expected insecure redirect rejection');}
catch(InvalidArgumentException $expected){}
try{$provider->authenticate("bad\n",$verifier);throw new RuntimeException('Expected invalid code rejection');}
catch(InvalidArgumentException $expected){}
echo "Yandex provider tests passed\n";
