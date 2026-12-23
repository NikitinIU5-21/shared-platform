<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
interface ContactStore {
 public function create(array $scope,array $contact):array;
 public function get(array $scope,string $id):?array;
 public function update(array $scope,string $id,int $revision,array $patch):array;
 public function list(array $scope,?string $after,int $limit):array;
}
