<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

interface BackupStorage
{
    /** Immutable conditional create; existing identical object returns 'exists'. */
    public function put(array $location,string $bytes):string;
    /** Return bounded opaque bytes; must enforce maxBytes before allocation. */
    public function get(array $location,int $maxBytes):string;
}
