<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/OAuthAttemptStore.php';
require __DIR__.'/../src/OAuthAttempts.php';
require __DIR__.'/../src/ExternalIdentityStore.php';
require __DIR__.'/../src/ExternalIdentityService.php';
require __DIR__.'/../src/SessionStore.php';
require __DIR__.'/../src/ExternalSessionStore.php';
require __DIR__.'/../src/SessionService.php';
require __DIR__.'/../src/OAuthProviderAdapter.php';
require __DIR__.'/../src/ExternalLoginService.php';
use SharedPlatform\Auth\OAuthAttemptStore;
use SharedPlatform\Auth\OAuthAttempts;
use SharedPlatform\Auth\ExternalIdentityStore;
use SharedPlatform\Auth\ExternalIdentityService;
use SharedPlatform\Auth\SessionStore;
use SharedPlatform\Auth\ExternalSessionStore;
use SharedPlatform\Auth\SessionService;
use SharedPlatform\Auth\OAuthProviderAdapter;
use SharedPlatform\Auth\ExternalLoginService;
function loginCheck(bool $ok):void{if(!$ok)throw new RuntimeException('External login test failed');}
$attemptRows=[];
$attemptStore=new class($attemptRows) implements OAuthAttemptStore{
    private array $rows;
    public function __construct(array &$rows){$this->rows=&$rows;}
    public function insert(array $r):bool{$this->rows[]=$r;return true;}
    public function consume(array $c):?array{
        foreach($this->rows as $i=>$r){
            if($r['applicationId']===$c['applicationId']&&$r['provider']===$c['provider']&&
                $r['stateDigest']===$c['stateDigest']&&$r['browserDigest']===$c['browserDigest']&&$r['expiresAt']>$c['now']){
                array_splice($this->rows,$i,1);return $r;
            }
        }
        return null;
    }
};
$identityStore=new class implements ExternalIdentityStore{
    public function find(string $app,string $provider,string $subject):?array{
        if($provider!=='google'||$subject!=='provider-subject-1')return null;
        return ['applicationId'=>$app,'provider'=>$provider,'providerSubject'=>$subject,'subjectId'=>'local-user-1','accountStatus'=>'active'];
    }
    public function link(array $r):bool{return false;}
    public function unlink(array $r):bool{return false;}
};
$sessionRows=[];
$sessionStore=new class($sessionRows) implements ExternalSessionStore{
    private array $rows;
    public function __construct(array &$rows){$this->rows=&$rows;}
    public function insert(array $r):void{$this->rows[]=$r;}
    public function find(string $app,string $digest):?array{foreach($this->rows as $r)if($r['applicationId']===$app&&$r['digest']===$digest)return $r;return null;}
    public function revoke(string $app,string $digest):void{$this->rows=array_values(array_filter($this->rows,fn($r)=>$r['applicationId']!==$app||$r['digest']!==$digest));}
    public function insertForExternalIdentity(array $r,string $provider,string $providerSubject):bool{
        if($provider!=='google'||$providerSubject!=='provider-subject-1')return false;
        $this->rows[]=$r;return true;
    }
};
$provider=new class implements OAuthProviderAdapter{
    public int $calls=0;
    public function authorizationUrl(array $attempt):string{return 'https://accounts.google.com/o/oauth2/v2/auth?state='.$attempt['state'];}
    public function authenticateResponse(array $response,array $attempt):array{
        $this->calls++;if(empty($attempt['verifier'])||empty($attempt['nonce']))throw new RuntimeException('missing attempt');
        return ['provider'=>'google','subject'=>'provider-subject-1'];
    }
};
$now=time();$attempts=new OAuthAttempts($attemptStore,'app',['google'],300,static fn()=>$now);
$identities=new ExternalIdentityService($identityStore,'app',['google']);
$sessions=new SessionService($sessionStore,'app');
$service=new ExternalLoginService($attempts,$identities,$sessions,['google'=>$provider]);
$binding=OAuthAttempts::browserBinding();$start=$service->begin('google',$binding);
loginCheck(($start['started']??false)===true&&str_starts_with($start['authorizationUrl'],'https://accounts.google.com/')&&
    isset($start['state'],$start['expiresAt'])&&!isset($start['verifier'])&&!isset($start['nonce']));
$done=$service->complete('google',['state'=>$start['state'],'code'=>'code'],$binding);
loginCheck(($done['authenticated']??false)===true&&$done['subjectId']==='local-user-1'&&preg_match('/\A[a-f0-9]{64}\z/D',$done['token'])===1&&$provider->calls===1);
$replay=$service->complete('google',['state'=>$start['state'],'code'=>'code'],$binding);
loginCheck($replay===['authenticated'=>false,'reason'=>'invalid_oauth_attempt']&&$provider->calls===1);
$unlinkedStart=$service->begin('google',$binding);
$noLinkStore=new class implements ExternalIdentityStore{
    public function find(string $app,string $provider,string $subject):?array{return null;}
    public function link(array $r):bool{return false;}
    public function unlink(array $r):bool{return false;}
};
$noLink=new ExternalLoginService($attempts,new ExternalIdentityService($noLinkStore,'app',['google']),$sessions,['google'=>$provider]);
$noLinkResult=$noLink->complete('google',['state'=>$unlinkedStart['state'],'code'=>'code'],$binding);
loginCheck($noLinkResult===['authenticated'=>false,'reason'=>'identity_not_linked']);
echo "External login orchestration tests passed\n";
