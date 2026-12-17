<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationRotationStore
{
    public function rotateOne(array $scope,\Closure $transform):bool;
    public function countRemaining(array $scope):int;
}
