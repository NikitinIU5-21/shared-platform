<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

interface ProfileStore
{
    public function getProfile(string $applicationId,string $subjectId): ?array;
    public function putProfile(array $record): bool;
    public function findContact(string $applicationId,string $channel,string $lookupDigest,bool $verifiedOnly=false): ?array;
    public function listContacts(string $applicationId,string $subjectId): array;
    public function putContact(array $record): bool;
    public function putPendingContact(array $record): bool;
    public function findPendingContact(string $applicationId,string $channel,string $lookupDigest,?string $lookupKeyTag=null): ?array;
    public function markContactVerified(string $applicationId,string $subjectId,string $contactId,int $verifiedAt): bool;
    public function deleteContact(string $applicationId,string $subjectId,string $contactId): bool;
    public function recordConsent(array $record): bool;
    public function withdrawConsent(array $record): bool;
}
