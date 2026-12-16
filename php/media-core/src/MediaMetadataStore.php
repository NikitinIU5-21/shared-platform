<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
interface MediaMetadataStore
{
    public function insert(array $metadata):bool;
    public function find(string $applicationId,string $objectId):?array;
    /** Atomically move active metadata to deleting; repeated calls are idempotent. */
    public function markDeleting(string $applicationId,string $objectId,string $ownerId):bool;
    /** Delete metadata after the encrypted object has been removed. */
    public function delete(string $applicationId,string $objectId,string $ownerId):bool;
}
