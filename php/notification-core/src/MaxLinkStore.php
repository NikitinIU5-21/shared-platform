<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface MaxLinkStore
{
    public function begin(array $command):?array;
    public function claim(array $command):bool;
    public function confirm(array $command):bool;
    public function revokeByUserId(string $userId):bool;
}
