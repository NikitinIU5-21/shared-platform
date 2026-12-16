<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/OAuthProviderAdapter.php';
require_once __DIR__.'/../src/AppleIdProvider.php';
use SharedPlatform\Auth\AppleIdProvider;
function appleCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Apple ID provider test failed');}
$state=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$nonce=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$challenge=rtrim(strtr(base64_encode(hash('sha256',random_bytes(32),true)),'+/','-_'),'=');
$now=1700000000;$calls=[];$verified=[];
$claims=['iss'=>'https://appleid.apple.com','sub'=>'apple-subject-123','aud'=>'com.example.web','iat'=>$now-10,'exp'=>$now+3500,'nonce'=>$nonce];
$http=static function($method,$url,$headers,$body,$timeout)use(&$calls){
    $calls[]=compact('method','url','headers','body','timeout');
    return ['status'=>200,'body'=>json_encode(['access_token'=>'secret-access','refresh_token'=>'secret-refresh','token_type'=>'Bearer',
        'expires_in'=>3600,'id_token'=>'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'],JSON_THROW_ON_ERROR)];
};
$p=new AppleIdProvider('com.example.web','https://app.example.test/callback',$http,
    static fn()=>'signed-apple-client-secret.jwt',static function($token,$context)use(&$verified,$claims){$verified[]=$context;return $claims;},5000,static fn()=>$now);
parse_str((string)parse_url($p->authorizationUrl(['state'=>$state,'nonce'=>$nonce,'codeChallenge'=>$challenge]),PHP_URL_QUERY),$q);
appleCheck(($q['response_type']??null)==='code id_token'&&($q['response_mode']??null)==='form_post'&&
    ($q['state']??null)===$state&&($q['nonce']??null)===$nonce&&!isset($q['code_challenge'])&&!isset($q['scope']));
$result=$p->authenticate('apple-code',$nonce);
appleCheck($result===['provider'=>'apple','subject'=>'apple-subject-123']&&count($calls)===1);
parse_str($calls[0]['body'],$body);
appleCheck($calls[0]['url']==='https://appleid.apple.com/auth/token'&&($body['client_secret']??null)==='signed-apple-client-secret.jwt'&&
    ($body['redirect_uri']??null)==='https://app.example.test/callback'&&!isset($body['code_verifier']));
appleCheck(($verified[0]['jwksUri']??null)==='https://appleid.apple.com/auth/keys'&&($verified[0]['algorithms']??null)===['RS256']);
$badNonce=new AppleIdProvider('com.example.web','https://app.example.test/callback',$http,static fn()=>'secret',
    static fn()=>(array_replace($claims,['nonce'=>$state])),5000,static fn()=>$now);
try{$badNonce->authenticate('code',$nonce);throw new RuntimeException('Expected nonce mismatch');}
catch(RuntimeException $e){appleCheck($e->getMessage()==='Apple ID token nonce invalid');}
echo "Apple ID provider tests passed\n";
