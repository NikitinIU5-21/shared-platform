<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
interface MediaObjectStore
{
    /** Store only in a private bucket/path; never return a public URL. */
    public function put(string $applicationId,string $objectId,array $envelope):bool;
    public function get(string $applicationId,string $objectId):?array;
    /** Idempotent deletion; true means the object is absent after the call. */
    public function delete(string $applicationId,string $objectId):bool;
}
