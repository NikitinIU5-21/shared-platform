<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface ContactVerificationStore
{
    /** Atomically reserve a challenge for an active account's current unverified contact. */
    public function begin(array $command): ?array;
    /** Atomically consume a guess and mark the same contact verified on success. */
    public function confirm(array $command): bool;
}
