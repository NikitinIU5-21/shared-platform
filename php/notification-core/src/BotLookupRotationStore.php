<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface BotLookupRotationStore{
    public function begin(array $c):array;
    public function status(array $c):array;
    public function moveOne(array $c,\Closure $transform):bool;
    public function finish(array $c):array;
}
