<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface NotificationOwnerRotationStore{public function switchOwners(array $scope):array;}
