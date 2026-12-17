<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
interface MediaRotationStore
{
    /** Commit a pending marker, then invoke replacement under the locked active metadata row. */
    public function rotateOne(array $scope,\Closure $replace):bool;
    public function countRemaining(array $scope):int;
}
