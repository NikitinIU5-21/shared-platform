<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface AccountLifecycleStore
{
    public function exportMetadata(array $scope):?array;
    public function freeze(array $scope):?array;
    public function getRequest(array $scope):?array;
    public function erase(array $scope):bool;
}
