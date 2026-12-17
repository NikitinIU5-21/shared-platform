<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface ExportArchiveStore
{
    public function create(array $record):array;
    public function read(array $scope):?array;
    public function prune(array $scope):int;
    public function listOwnedMedia(array $scope):array;
}
