<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require_once __DIR__ . '/../src/RegistrationPolicy.php';
require_once __DIR__ . '/../src/AccountStore.php';
require_once __DIR__ . '/../src/AccountRegistration.php';
use SharedPlatform\Auth\AccountStore;
use SharedPlatform\Auth\AccountRegistration;
function accountCheck(bool $ok): void { if (!$ok) throw new RuntimeException('Account registration test failed'); }
$accountStore = new class implements AccountStore {
    public array $records = [];
    public array $invites = [];
    public function create(array $record, ?string $invitationDigest): bool {
        $key = $record['applicationId'].':'.$record['login'];
        if (isset($this->records[$key]) || ($invitationDigest !== null && !isset($this->invites[$invitationDigest]))) return false;
        if ($invitationDigest !== null) unset($this->invites[$invitationDigest]);
        $this->records[$key] = $record;
        return true;
    }
};
$credentials = ['login'=>'Test.User','password'=>'synthetic passphrase','displayName'=>' Тест ','role'=>'admin','status'=>'active'];
$make = fn(string $mode, bool $required=false) => new AccountRegistration($accountStore,'demo',['mode'=>$mode,'allowAdminCreation'=>true],$required);
$open = $make('open');
$r = $open->register($credentials,['channel'=>'self']);
accountCheck($r['created'] && $r['account']['login']==='test.user' && $r['account']['displayName']==='Тест');
accountCheck($r['account']['status']==='pending' && !isset($r['account']['passwordHash']));
$stored = $accountStore->records['demo:test.user'];
accountCheck(!isset($stored['role']) && password_verify($credentials['password'],$stored['passwordHash']));
accountCheck(!$open->register(array_replace($credentials,['login'=>'TEST.USER']),['channel'=>'self'])['created']);
$closed = $make('closed');
$other = array_replace($credentials,['login'=>'other']);
accountCheck(!$closed->register($other,['channel'=>'self'])['created']);
accountCheck(!$closed->register($other,['channel'=>'administrator','administratorAuthorized'=>'true'])['created']);
accountCheck($closed->register($other,['channel'=>'administrator','administratorAuthorized'=>true])['created']);
$inv = $make('invitation');
$token = bin2hex(random_bytes(32));
$third = array_replace($credentials,['login'=>'third','invitationToken'=>$token]);
accountCheck(!$inv->register($third,['channel'=>'self','invitationVerified'=>true])['created']);
$accountStore->invites[hash('sha256',$token)] = true;
accountCheck($inv->register($third,['channel'=>'self'])['created']);
accountCheck(!$inv->register(array_replace($third,['login'=>'fourth']),['channel'=>'self'])['created']);
foreach ([['displayName'=>null],['password'=>'short'],['login'=>"user\n"]] as $change) {
    try { $make('open',true)->register(array_replace($credentials,$change),['channel'=>'self']); throw new RuntimeException('Expected validation error'); }
    catch (InvalidArgumentException $expected) {}
}
$eight = new AccountRegistration($accountStore,'demo',['mode'=>'open','allowAdminCreation'=>false],false,8);
foreach ([[$open,'12345678'],[$eight,'1234567'],[$eight,'абвгдеж']] as [$svc,$pw]) {
    try { $svc->register(['login'=>'boundary','password'=>$pw],['channel'=>'self']); throw new RuntimeException('Expected password rejection'); }
    catch (InvalidArgumentException $expected) {}
}
accountCheck($eight->register(['login'=>'boundary','password'=>'абвгдежз'],['channel'=>'self'])['created']);
accountCheck(password_verify('абвгдежз',$accountStore->records['demo:boundary']['passwordHash']));
try { new AccountRegistration($accountStore,'demo',['mode'=>'open'],false,7); throw new RuntimeException('Expected invalid minimum'); }
catch (InvalidArgumentException $expected) {}
echo "Account registration tests passed\n";
