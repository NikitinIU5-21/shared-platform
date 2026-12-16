<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface OAuthAttemptStore
{
    /** Persist only server-side, with a unique app/state digest. */
    public function insert(array $record): bool;
    /** Atomically match app/provider/state/browser and unexpired attempt; delete and return it.
     * Mismatches must not consume the attempt; check against a trusted transaction-time clock.
     */
    public function consume(array $command): ?array;
}
