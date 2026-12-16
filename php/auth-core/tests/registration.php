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
