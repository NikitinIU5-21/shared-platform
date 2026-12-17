<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface IdempotencyRotationStore{
    public function begin(array $scope):array;
    public function status(array $scope):array;
    public function finish(array $scope):array;
}
