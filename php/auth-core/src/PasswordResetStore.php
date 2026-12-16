<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface PasswordResetStore
{
    /** Lock active account; replace prior reset and bind to current credential state. */
    public function replaceReset(array $record): bool;
    public function findReset(string $applicationId, string $digest): ?array;
    /** Atomically recheck active account/current reset/credential state/expiry, update password,
     * consume reset, invalidate other resets and revoke all sessions. True only after commit.
     */
    public function consumeAndReset(array $command): bool;
}
