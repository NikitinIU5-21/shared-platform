<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class RegistrationPolicy
{
    /** Context is constructed by trusted server-side authentication and invitation checks. */
    public static function evaluate(array $policy, array $context): array
    {
        $mode = $policy['mode'] ?? null;
        $admin = $policy['allowAdminCreation'] ?? null;
        $channel = $context['channel'] ?? null;
        if (!in_array($mode, ['open', 'invitation', 'closed'], true) || !is_bool($admin)) {
            return ['allowed' => false, 'reason' => 'invalid_policy'];
        }
        if (!in_array($channel, ['self', 'administrator'], true)) {
            return ['allowed' => false, 'reason' => 'invalid_channel'];
        }
        if ($channel === 'administrator') {
            $allowed = $admin && ($context['administratorAuthorized'] ?? null) === true;
            return ['allowed' => $allowed, 'reason' => $allowed ? 'administrator' : 'administrator_denied'];
        }
        if ($mode === 'open') { return ['allowed' => true, 'reason' => 'open']; }
        if ($mode === 'closed') { return ['allowed' => false, 'reason' => 'closed']; }
        $allowed = ($context['invitationVerified'] ?? null) === true;
        return ['allowed' => $allowed, 'reason' => $allowed ? 'invitation' : 'invitation_required'];
    }
}
