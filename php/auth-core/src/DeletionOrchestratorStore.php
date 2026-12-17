<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface DeletionOrchestratorStore
{
    public function status(array $scope):?array;
    public function claim(array $scope):array;
    public function settle(array $scope):?array;
}
