<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface PersonalSnapshotStore
{
    public function exportPersonalSnapshot(array $scope):?array;
}
