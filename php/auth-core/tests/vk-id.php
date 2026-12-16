<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/OAuthProviderAdapter.php';
require_once __DIR__.'/../src/VkIdProvider.php';
use SharedPlatform\Auth\VkIdProvider;
function vkCheck(bool $ok):void{if(!$ok)throw new RuntimeException('VK ID provider test failed');}
$verifier=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$challenge=rtrim(strtr(base64_encode(hash('sha256',$verifier,true)),'+/','-_'),'=');
$state=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$calls=[];
$http=static function($method,$url,$headers,$body,$timeout)use(&$calls,$state){
    $calls[]=compact('method','url','headers','body','timeout');
    return ['status'=>200,'body'=>json_encode(['access_token'=>'secret-access','refresh_token'=>'secret-refresh',
        'token_type'=>'bearer','expires_in'=>3600,'state'=>$state,'user_id'=>123456789,'scope'=>''],JSON_THROW_ON_ERROR)];
};
$provider=new VkIdProvider('54965517','https://app.example.test/auth/vk/callback',$http);
$authUrl=$provider->authorizationUrl(['state'=>$state,'codeChallenge'=>$challenge,'codeChallengeMethod'=>'S256']);
parse_str((string)parse_url($authUrl,PHP_URL_QUERY),$query);
vkCheck(parse_url($authUrl,PHP_URL_HOST)==='id.vk.ru'&&($query['response_type']??null)==='code'&&
    ($query['client_id']??null)==='54965517'&&($query['redirect_uri']??null)==='https://app.example.test/auth/vk/callback'&&
    ($query['state']??null)===$state&&($query['code_challenge']??null)===$challenge&&
    ($query['code_challenge_method']??null)==='s256'&&!isset($query['scope']));
$result=$provider->authenticate('vk-code','device-123',$state,$verifier);
vkCheck($result===['provider'=>'vk','subject'=>'123456789']&&count($calls)===1);
parse_str((string)parse_url($calls[0]['url'],PHP_URL_QUERY),$query);
vkCheck($calls[0]['method']==='POST'&&($query['grant_type']??null)==='authorization_code'&&
    ($query['client_id']??null)==='54965517'&&($query['redirect_uri']??null)==='https://app.example.test/auth/vk/callback'&&
    ($query['code_verifier']??null)===$verifier&&($query['state']??null)===$state&&
    ($query['device_id']??null)==='device-123'&&$calls[0]['body']==='code=vk-code'&&!isset($query['client_secret']));
vkCheck(!str_contains(json_encode($result),'secret-access'));
$bad=new VkIdProvider('1','https://app.example.test/callback',static fn()=>['status'=>200,'body'=>json_encode([
    'access_token'=>'token','token_type'=>'bearer','expires_in'=>3600,'state'=>'wrong','user_id'=>123
])]);
try{$bad->authenticate('code','device-123',$state,$verifier);throw new RuntimeException('Expected state mismatch');}
catch(RuntimeException $e){vkCheck($e->getMessage()==='VK ID token response invalid');}
try{$provider->authenticate('code','x',$state,$verifier);throw new RuntimeException('Expected invalid device ID');}
catch(InvalidArgumentException $expected){}
try{new VkIdProvider('1','http://example.test/callback',$http);throw new RuntimeException('Expected insecure callback rejection');}
catch(InvalidArgumentException $expected){}
echo "VK ID provider tests passed\n";
