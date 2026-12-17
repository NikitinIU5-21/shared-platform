<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface ProfileRotationStore
{
    public function rotateOne(array $scope,\Closure $transform):bool;
    public function countRemaining(array $scope):int;
}
