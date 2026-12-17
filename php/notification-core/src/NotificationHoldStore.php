<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationHoldStore
{
    public function place(array $scope):?array;
    public function release(array $scope):bool;
    public function list(array $scope):array;
}
