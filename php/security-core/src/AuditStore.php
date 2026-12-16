<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
interface AuditStore
{
    /** Append one immutable event; return false only when it was not stored. */
    public function append(array $event):bool;
}
