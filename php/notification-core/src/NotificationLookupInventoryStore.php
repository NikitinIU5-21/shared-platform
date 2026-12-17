<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationLookupInventoryStore
{
    public function inspect(array $scope):array;
}
