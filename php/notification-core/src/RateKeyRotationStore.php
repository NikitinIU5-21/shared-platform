<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface RateKeyRotationStore{
    public function status(array $scope):array;
    public function switchKey(array $scope):array;
}
