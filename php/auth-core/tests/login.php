<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require_once __DIR__ . '/../src/LoginStore.php';
require_once __DIR__ . '/../src/PasswordLogin.php';
use SharedPlatform\Auth\LoginStore;
use SharedPlatform\Auth\PasswordLogin;

function loginCheck(bool $ok): void { if (!$ok) throw new RuntimeException('Login test failed'); }
$password = 'synthetic passphrase';
$options = ['memory_cost'=>65536,'time_cost'=>3,'threads'=>1];
$loginStore = new class implements LoginStore {
    public array $account;
    public array $sessions = [];
    public bool $changeBeforeCommit = false;
    public function findByLogin(string $app,string $login): ?array {
        return $app===$this->account['applicationId'] && $login===$this->account['login'] ? $this->account : null;
    }
    public function activatePending(string $app,string $subject): bool {
        if ($app!==$this->account['applicationId'] || $subject!==$this->account['subjectId'] || $this->account['status']!=='pending') return false;
        $this->account['status']='active'; return true;
    }
    public function commitSessionIfCurrent(array $snapshot,array $session): bool {
        if ($this->changeBeforeCommit) $this->account['status']='disabled';
        if ($this->account['status']!=='active') return false;
        foreach ($snapshot as $k=>$v) if ($this->account[$k]!==$v) return false;
        $this->sessions[]=$session; return true;
    }
};
$loginStore->account=['applicationId'=>'demo','subjectId'=>'user-1','login'=>'test.user','status'=>'pending','passwordHash'=>password_hash($password,PASSWORD_ARGON2ID,$options)];
$dummy = password_hash(bin2hex(random_bytes(32)),PASSWORD_ARGON2ID,$options);
$make = fn(string $app)=>new PasswordLogin($loginStore,$app,$dummy,60,static fn()=>1700000000);
$auth=$make('demo'); $other=$make('other');
$input=['login'=>'TEST.USER','password'=>$password]; $deny=['authenticated'=>false];
loginCheck($auth->login($input)===$deny);
loginCheck(!$auth->activate('user-1',['administratorAuthorized'=>'true']));
loginCheck(!$other->activate('user-1',['administratorAuthorized'=>true]));
loginCheck($auth->activate('user-1',['administratorAuthorized'=>true]));
loginCheck(!$auth->activate('user-1',['administratorAuthorized'=>true]));
foreach ([['password'=>'wrong'],['login'=>'unknown'],['login'=>"bad\n"]] as $change) loginCheck($auth->login(array_replace($input,$change))===$deny);
loginCheck($other->login($input)===$deny);
$success=$auth->login($input);
loginCheck($success['authenticated'] && $success['expiresAt']===1700000060);
loginCheck($loginStore->sessions[0]['digest']===hash('sha256',$success['token']));
loginCheck(!in_array($success['token'],$loginStore->sessions[0],true) && !isset($success['passwordHash']));
$loginStore->changeBeforeCommit=true;
loginCheck($auth->login($input)===$deny && count($loginStore->sessions)===1);
echo "Password login tests passed\n";
