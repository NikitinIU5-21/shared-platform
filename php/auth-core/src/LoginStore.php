<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface LoginStore
{
    public function findByLogin(string $applicationId, string $login): ?array;
    /** Atomically transition pending to active; no other transition allowed. */
    public function activatePending(string $applicationId, string $subjectId): bool;
    /** Transaction: lock/recheck active account and unchanged credential, insert session, commit. */
    public function commitSessionIfCurrent(array $snapshot, array $session): bool;
}
