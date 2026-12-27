<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require_once __DIR__ . '/../src/RegistrationPolicy.php';
use SharedPlatform\Auth\RegistrationPolicy;
$registrationCases = [
    ['open', false, ['channel'=>'self'], true, 'open'],
    ['closed', true, ['channel'=>'self','invitationVerified'=>true], false, 'closed'],
    ['invitation', true, ['channel'=>'self'], false, 'invitation_required'],
    ['invitation', false, ['channel'=>'self','invitationVerified'=>true], true, 'invitation'],
    ['invitation', true, ['channel'=>'self','invitationVerified'=>'true'], false, 'invitation_required'],
    ['closed', true, ['channel'=>'administrator','administratorAuthorized'=>true], true, 'administrator'],
    ['open', false, ['channel'=>'administrator','administratorAuthorized'=>true], false, 'administrator_denied'],
    ['open', true, ['channel'=>'administrator','administratorAuthorized'=>1], false, 'administrator_denied'],
    ['unknown', true, ['channel'=>'administrator','administratorAuthorized'=>true], false, 'invalid_policy'],
    ['open', null, ['channel'=>'self'], false, 'invalid_policy'],
    ['open', true, ['channel'=>'unknown'], false, 'invalid_channel']
];
foreach ($registrationCases as [$mode,$admin,$context,$allowed,$reason]) {
    $result = RegistrationPolicy::evaluate(['mode'=>$mode,'allowAdminCreation'=>$admin],$context);
    if ($result !== ['allowed'=>$allowed,'reason'=>$reason]) {
        throw new RuntimeException('Registration policy test failed: ' . $reason);
    }
}
echo "Registration policy tests passed\n";

require_once __DIR__ . '/../src/RegistrationClaimCode.php';
$key=str_repeat('k',32);
$a=new \SharedPlatform\Auth\RegistrationClaimCode('app-a',$key);
$b=new \SharedPlatform\Auth\RegistrationClaimCode('app-b',$key);
$p=$a->issue();$q=$a->issue();
if(!preg_match('/\A[0-9]{6}\z/D',$p['code']) ||
    !$a->matchesCredential($p['credential'],$p['credentialDigest']) ||
    $a->matchesCredential($q['credential'],$p['credentialDigest']) ||
    $a->matchesCredential('invalid',$p['credentialDigest']) ||
    $p['codeDigest']!==$a->digest($p['claimId'],$p['code']) ||
    $p['codeDigest']===$b->digest($p['claimId'],$p['code']) ||
    $p['codeDigest']===$a->digest($q['claimId'],$p['code']))
    throw new RuntimeException('Registration claim secret test failed');
try{$a->digest($p['claimId'],'12345');throw new RuntimeException('Invalid code accepted');}
catch(InvalidArgumentException){}
echo "Registration claim secret tests passed\n";

$link=new \SharedPlatform\Auth\RegistrationClaimCode('app-a',$key,true);
$l=$link->issue();
if($link->ttlSeconds()!==86400||$a->ttlSeconds()!==600||
    !preg_match('/\A[a-f0-9]{64}\z/D',$l['code'])||
    $l['codeDigest']!==$link->digest($l['claimId'],$l['code'])||
    !$link->matchesCredential($l['credential'],$l['credentialDigest']))
    throw new RuntimeException('Invalid email link proof');
try{$a->digest($l['claimId'],$l['code']);throw new RuntimeException('Link accepted in code mode');}
catch(InvalidArgumentException){}
try{$link->digest($p['claimId'],$p['code']);throw new RuntimeException('Code accepted in link mode');}
catch(InvalidArgumentException){}
echo "Email link secret tests passed\n";
