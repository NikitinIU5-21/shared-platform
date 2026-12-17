<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationOwnerMigrationStore{
    public function begin(array $c):array;
    public function stage(array $c,array $entries):array;
    public function seal(array $c):array;
    public function move(array $c,int $limit):array;
    public function status(array $c):array;
    public function finish(array $c):array;
}
