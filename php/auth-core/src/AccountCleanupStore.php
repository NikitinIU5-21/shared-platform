<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface AccountCleanupStore
{
    public function removeNotifications(array $scope):int;
    public function markMediaBatch(array $scope):array;
    public function finishMedia(array $scope):bool;
    public function remaining(array $scope):array;
}
