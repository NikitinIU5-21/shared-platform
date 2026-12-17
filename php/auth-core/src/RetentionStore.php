<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface RetentionStore
{
    public function prune(array $scope):int;
}
