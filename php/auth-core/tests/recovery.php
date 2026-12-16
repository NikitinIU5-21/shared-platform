<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/ProfileStore.php';
require __DIR__.'/../src/ProfileService.php';
require __DIR__.'/../src/PasswordResetStore.php';
require __DIR__.'/../src/PasswordReset.php';
require __DIR__.'/../src/AccountRecovery.php';
require __DIR__.'/../../security-core/src/Envelope.php';
use SharedPlatform\Auth\ProfileStore;
use SharedPlatform\Auth\ProfileService;
use SharedPlatform\Auth\PasswordResetStore;
use SharedPlatform\Auth\PasswordReset;
use SharedPlatform\Auth\AccountRecovery;
use SharedPlatform\Security\Envelope;
function recoveryCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Account recovery test failed');}
$key=str_repeat("\x21",32);$lookup=str_repeat("\x42",32);$app='recovery-demo';$subject='account-42';$contactId='00000000-0000-4000-8000-000000000042';
$normalized='member@example.test';$digest=hash_hmac('sha256',$app."\0email\0".$normalized,$lookup);
$envelope=Envelope::encrypt(json_encode(['value'=>$normalized],JSON_THROW_ON_ERROR),$key,'key-1',['applicationId'=>$app,'ownerId'=>$subject,'objectId'=>$contactId]);
$profileStore=new class($contactId,$subject,$digest,$envelope) implements ProfileStore{
    public function __construct(private string $contactId,private string $subject,private string $digest,private array $envelope){}
    public function getProfile(string $a,string $s):?array{return null;}
    public function putProfile(array $r):bool{return true;}
    public function findContact(string $a,string $c,string $d,bool $verifiedOnly=false):?array{
        if($a!=='recovery-demo'||$c!=='email'||$d!==$this->digest||!$verifiedOnly)return null;
        return ['contactId'=>$this->contactId,'subjectId'=>$this->subject,'channel'=>'email','lookupDigest'=>$this->digest,'envelope'=>$this->envelope,
            'isPrimary'=>true,'verifiedAt'=>1700000000,'createdAt'=>1699990000,'updatedAt'=>1700000000];
    }
    public function listContacts(string $a,string $s):array{return [];}
    public function putContact(array $r):bool{return true;}
    public function markContactVerified(string $a,string $s,string $id,int $t):bool{return false;}
    public function deleteContact(string $a,string $s,string $id):bool{return false;}
    public function recordConsent(array $r):bool{return true;}
    public function withdrawConsent(array $r):bool{return true;}
};
$profiles=new ProfileService($profileStore,$app,'key-1',static fn(string $id)=>$id==='key-1'?$key:null,$lookup);
$clock=1700000000;
$resetStore=new class implements PasswordResetStore{
    public ?array $current=null;public int $issued=0;
    public function replaceReset(array $r):bool{$this->current=$r;$this->issued++;return true;}
    public function findReset(string $a,string $d):?array{return $this->current&&$this->current['applicationId']===$a&&$this->current['digest']===$d?$this->current:null;}
    public function consumeAndReset(array $c):bool{if(!$this->current||$this->current['digest']!==$c['digest']||$this->current['expiresAt']<=$c['now'])return false;$this->current=null;return true;}
};
$resets=new PasswordReset($resetStore,$app,900,static function()use(&$clock):int{return $clock;});
$sent=[];
$recovery=new AccountRecovery($profiles,$resets,
    static fn(array $p):string=>'https://app.example.test/reset?token='.$p['token'],
    static function(array $m)use(&$sent):bool{$sent[]=$m;return true;});
$known=$recovery->request(['channel'=>'email','contact'=>'MEMBER@example.test']);
$unknown=$recovery->request(['channel'=>'email','contact'=>'unknown@example.test']);
$unsupported=$recovery->request(['channel'=>'telegram','contact'=>'12345']);
recoveryCheck($known===$unknown&&$unknown===$unsupported&&$known===['requested'=>true]);
recoveryCheck(count($sent)===1&&$sent[0]['destination']===$normalized&&str_starts_with($sent[0]['resetUrl'],'https://'));
recoveryCheck(!str_contains(json_encode($known),'token')&&$resetStore->issued===1);
foreach(['http://app.example.test/reset','https://user:pass@app.example.test/reset','https://app.example.test/reset#token',"https://app.example.test/reset\r\nBcc:x@y.test"] as $bad){
    $rejected=false;
    $svc=new AccountRecovery($profiles,$resets,static fn(array $p):string=>$bad,static function()use(&$sent):bool{$sent[]=['unexpected'=>true];return true;});
    try{$svc->request(['channel'=>'email','contact'=>$normalized]);}catch(InvalidArgumentException){$rejected=true;}
    recoveryCheck($rejected);
}
echo "PHP account recovery tests passed\n";
