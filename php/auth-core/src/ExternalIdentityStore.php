<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface ExternalIdentityStore
{
    /** Return app/provider/providerSubject, local subjectId and accountStatus from one trusted join. */
    public function find(string $applicationId,string $provider,string $providerSubject): ?array;
    /** Atomically require an active local account and enforce unique (app,provider,providerSubject)
     * and (app,subjectId,provider). Return true for a new or already-same-user link; false for conflicts.
     */
    public function link(array $record): bool;
    /** Atomically remove only this user's mapping and only if another login method remains
     * (password credential or another active external identity). Return false otherwise.
     */
    public function unlink(array $record): bool;
}
