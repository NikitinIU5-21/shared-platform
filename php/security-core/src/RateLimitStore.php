<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
interface RateLimitStore
{
    /** Atomically increment the opaque bucket and cap its count at maxCount. */
    public function increment(string $applicationId,string $bucketDigest,int $windowStart,int $expiresAt,int $maxCount):int;
}
