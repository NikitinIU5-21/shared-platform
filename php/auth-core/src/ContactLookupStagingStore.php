<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface ContactLookupStagingStore
{
    public function stageOne(array $scope,\Closure $transform):bool;
    public function count(array $scope):array;
}
