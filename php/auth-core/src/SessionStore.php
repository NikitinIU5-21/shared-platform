<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface SessionStore
{
    /** Reject duplicate applicationId/digest pairs. */
    public function insert(array $record): void;
    /** Return the owning account status with the session; missing accounts must not verify. */
    public function find(string $applicationId, string $digest): ?array;
    /** Atomically delete or mark revoked, scoped to this application. */
    public function revoke(string $applicationId, string $digest): void;
}
