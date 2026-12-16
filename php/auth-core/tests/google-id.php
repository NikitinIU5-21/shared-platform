<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/OAuthProviderAdapter.php';
require_once __DIR__.'/../src/GoogleIdProvider.php';
use SharedPlatform\Auth\GoogleIdProvider;
function googleCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Google ID provider test failed');}
$secret=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$challenge=rtrim(strtr(base64_encode(hash('sha256',$secret,true)),'+/','-_'),'=');
$state=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$nonce=rtrim(strtr(base64_encode(random_bytes(32)),'+/','-_'),'=');
$now=1700000000;$calls=[];$verified=[];
$claims=['iss'=>'https://accounts.google.com','sub'=>'google-subject-123','aud'=>'google-client.apps.googleusercontent.com','iat'=>$now-10,'exp'=>$now+3500,'nonce'=>$nonce];
$http=static function($method,$url,$headers,$body,$timeout)use(&$calls){
    $calls[]=compact('method','url','headers','body','timeout');
    return ['status'=>200,'body'=>json_encode(['access_token'=>'secret-access','refresh_token'=>'secret-refresh','token_type'=>'Bearer',
        'expires_in'=>3600,'id_token'=>'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'],JSON_THROW_ON_ERROR)];
};
$p=new GoogleIdProvider('google-client.apps.googleusercontent.com','https://app.example.test/callback',$http,
    static fn()=>'google-client-secret',static function($token,$context)use(&$verified,$claims){$verified[]=$context;return $claims;},5000,static fn()=>$now);
parse_str((string)parse_url($p->authorizationUrl(['state'=>$state,'nonce'=>$nonce,'codeChallenge'=>$challenge,'codeChallengeMethod'=>'S256']),PHP_URL_QUERY),$q);
googleCheck(($q['scope']??null)==='openid email'&&($q['state']??null)===$state&&($q['nonce']??null)===$nonce&&
    ($q['code_challenge']??null)===$challenge&&($q['code_challenge_method']??null)==='S256');
$result=$p->authenticate('google-code',$secret,$nonce);
googleCheck($result===['provider'=>'google','subject'=>'google-subject-123']&&count($calls)===1);
parse_str($calls[0]['body'],$body);
googleCheck($calls[0]['url']==='https://oauth2.googleapis.com/token'&&($body['client_secret']??null)==='google-client-secret'&&
    ($body['code_verifier']??null)===$secret&&($body['redirect_uri']??null)==='https://app.example.test/callback');
googleCheck(($verified[0]['discoveryUrl']??null)==='https://accounts.google.com/.well-known/openid-configuration'&&
    ($verified[0]['algorithms']??null)===['RS256']&&($verified[0]['issuers']??null)===['https://accounts.google.com','accounts.google.com']);
$badNonce=new GoogleIdProvider('google-client.apps.googleusercontent.com','https://app.example.test/callback',$http,static fn()=>'secret',
    static fn()=>(array_replace($claims,['nonce'=>$state])),5000,static fn()=>$now);
try{$badNonce->authenticate('code',$secret,$nonce);throw new RuntimeException('Expected nonce mismatch');}
catch(RuntimeException $e){googleCheck($e->getMessage()==='Google ID token nonce invalid');}
echo "Google ID provider tests passed\n";
