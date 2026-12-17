<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

interface RecoveryPassportStorage
{
    /** Store exact encrypted bytes without replacement. Returns stored or exists. */
    public function put(array $scope,string $bytes):string;
    /** Return bounded opaque bytes (maximum 16384 bytes). */
    public function get(array $scope):string;
}
