<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require_once __DIR__.'/../src/PasswordResetStore.php';
require_once __DIR__.'/../src/PasswordReset.php';
use SharedPlatform\Auth\PasswordResetStore;
use SharedPlatform\Auth\PasswordReset;
function resetCheck(bool $ok): void { if (!$ok) throw new RuntimeException('Reset test failed'); }
$resetClock=1700000000;
$resetStore=new class implements PasswordResetStore {
    public ?array $current=null;
    public ?string $hash=null;
    public int $sessions=2;
    public bool $active=true;
    public bool $rejectCommit=false;
    public function replaceReset(array $r): bool {
        if (!$this->active||$r['applicationId']!=='app'||$r['subjectId']!=='user') return false;
        $this->current=$r; return true;
    }
    public function findReset(string $app,string $digest): ?array {
        return $this->current!==null && $this->current['applicationId']===$app && $this->current['digest']===$digest ? $this->current : null;
    }
    public function consumeAndReset(array $cmd): bool {
        $r=$this->current;
        if ($this->rejectCommit||!$this->active||$r===null||$r['applicationId']!==$cmd['applicationId']||
            $r['subjectId']!==$cmd['subjectId']||$r['digest']!==$cmd['digest']||$r['expiresAt']<=$cmd['now']) return false;
        $this->hash=$cmd['passwordHash']; $this->current=null; $this->sessions=0; return true;
    }
};
$resetNow=static function()use(&$resetClock):int{return $resetClock;};
$resetA=new PasswordReset($resetStore,'app',60,$resetNow);
$resetB=new PasswordReset($resetStore,'other',60,$resetNow);
$resetAuth=['recoveryAuthorized'=>true]; $resetPassword='synthetic new passphrase';
resetCheck($resetA->issue('user',['recoveryAuthorized'=>'true'])===null);
resetCheck($resetB->issue('user',$resetAuth)===null);
$oldReset=$resetA->issue('user',$resetAuth);
$firstReset=$resetA->issue('user',$resetAuth);
resetCheck($resetStore->current['digest']===hash('sha256',$firstReset['token']));
resetCheck(!in_array($firstReset['token'],$resetStore->current,true));
$redeem=static fn($svc,$r)=>$svc->redeem(['token'=>$r['token'],'newPassword'=>$resetPassword]);
resetCheck(!$redeem($resetA,$oldReset)['reset']);
resetCheck(!$redeem($resetB,$firstReset)['reset']);
$resetClock+=60;
resetCheck(!$redeem($resetA,$firstReset)['reset']);
$nextReset=$resetA->issue('user',$resetAuth);
try{$resetA->redeem(['token'=>$nextReset['token'],'newPassword'=>'short']);throw new RuntimeException('Expected validation failure');}
catch(InvalidArgumentException $expected){}
$resetStore->rejectCommit=true;
resetCheck(!$redeem($resetA,$nextReset)['reset'] && $resetStore->sessions===2);
$resetStore->rejectCommit=false;
resetCheck($redeem($resetA,$nextReset)['reset']);
resetCheck($resetStore->sessions===0 && password_verify($resetPassword,$resetStore->hash));
resetCheck(!$redeem($resetA,$nextReset)['reset']);
$resetStore->active=false;
resetCheck($resetA->issue('user',$resetAuth)===null);
$resetStore->active=true;
$eight=new PasswordReset($resetStore,'app',60,$resetNow,8);
$boundary=$eight->issue('user',$resetAuth);
foreach ([[$resetA,'12345678'],[$eight,'1234567'],[$eight,'абвгдеж']] as [$svc,$pw]) {
    try { $svc->redeem(['token'=>$boundary['token'],'newPassword'=>$pw]); throw new RuntimeException('Expected password rejection'); }
    catch (InvalidArgumentException $expected) {}
}
resetCheck($eight->redeem(['token'=>$boundary['token'],'newPassword'=>'абвгдежз'])['reset']);
resetCheck(password_verify('абвгдежз',$resetStore->hash));
try { new PasswordReset($resetStore,'app',60,$resetNow,7); throw new RuntimeException('Expected invalid minimum'); }
catch (InvalidArgumentException $expected) {}
echo "Password reset tests passed\n";
