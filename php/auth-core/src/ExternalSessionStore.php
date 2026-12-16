<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface ExternalSessionStore extends SessionStore
{
    /** Atomically require an active account and its current provider mapping before inserting a session. */
    public function insertForExternalIdentity(array $record,string $provider,string $providerSubject):bool;
}
