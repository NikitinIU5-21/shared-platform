<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/OAuthAttemptStore.php';
require_once __DIR__.'/../src/OAuthAttempts.php';
use SharedPlatform\Auth\OAuthAttemptStore;
use SharedPlatform\Auth\OAuthAttempts;
function oauthCheck(bool $ok):void{if(!$ok)throw new RuntimeException('OAuth attempt test failed');}
$oauthTime=1700000000;
$oauthStore=new class implements OAuthAttemptStore {
    public array $records=[];
    public function insert(array $r):bool{
        $k=$r['applicationId'].':'.$r['stateDigest'];
        if(isset($this->records[$k]))return false;
        $this->records[$k]=$r;return true;
    }
    public function consume(array $c):?array{
        $k=$c['applicationId'].':'.$c['stateDigest'];$r=$this->records[$k]??null;
        if($r===null||$r['provider']!==$c['provider']||$r['browserDigest']!==$c['browserDigest']||$r['expiresAt']<=$c['now'])return null;
        unset($this->records[$k]);return $r;
    }
};
$oauthClock=static function()use(&$oauthTime):int{return $oauthTime;};
$oauthA=new OAuthAttempts($oauthStore,'app',['yandex','vk','google','apple'],60,$oauthClock);
$oauthB=new OAuthAttempts($oauthStore,'other',['yandex','vk'],60,$oauthClock);
$browser=OAuthAttempts::browserBinding();$wrongBrowser=OAuthAttempts::browserBinding();
foreach([['unknown',$browser],['yandex','bad']] as [$p,$b]){
    try{$oauthA->begin($p,$b);throw new RuntimeException('Expected validation failure');}
    catch(InvalidArgumentException $expected){}
}
$attempt=$oauthA->begin('yandex',$browser);$stored=reset($oauthStore->records);
oauthCheck(!isset($attempt['verifier'])&&$stored['stateDigest']===hash('sha256',$attempt['state']));
oauthCheck(!in_array($attempt['state'],$stored,true)&&!in_array($browser,$stored,true));
oauthCheck($oauthB->consume('yandex',$attempt['state'],$browser)===null);
oauthCheck($oauthA->consume('vk',$attempt['state'],$browser)===null);
oauthCheck($oauthA->consume('yandex',$attempt['state'],$wrongBrowser)===null);
oauthCheck($oauthA->consume('yandex',$attempt['state']."\n",$browser)===null);
$accepted=$oauthA->consume('yandex',$attempt['state'],$browser);
oauthCheck($accepted!==null&&$accepted['nonce']===$attempt['nonce']);
oauthCheck(rtrim(strtr(base64_encode(hash('sha256',$accepted['verifier'],true)),'+/','-_'),'=')===$attempt['codeChallenge']);
oauthCheck($attempt['codeChallengeMethod']==='S256');
oauthCheck($oauthA->consume('yandex',$attempt['state'],$browser)===null);
$expired=$oauthA->begin('vk',$browser);$oauthTime+=60;
oauthCheck($oauthA->consume('vk',$expired['state'],$browser)===null);
echo "OAuth attempt tests passed\n";
