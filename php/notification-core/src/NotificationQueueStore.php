<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationQueueStore
{
    public function enqueue(array $command):array;
    public function claim(array $command):?array;
    public function acknowledge(array $command):bool;
    public function retry(array $command):bool;
    public function fail(array $command):bool;
}
