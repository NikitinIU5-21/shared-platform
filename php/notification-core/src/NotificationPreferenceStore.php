<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationPreferenceStore
{
    public function read(string $applicationId,string $ownerDigest):array;
    public function write(string $applicationId,string $ownerDigest,string $key,bool $enabled):void;
}
