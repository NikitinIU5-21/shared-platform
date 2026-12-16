<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface AccountStore
{
    /** Atomically enforce app/login uniqueness and validate/consume invitation, if supplied.
     * Return false for conflicts/invalid invitation; throw for infrastructure failures.
     */
    public function create(array $record, ?string $invitationDigest): bool;
}
