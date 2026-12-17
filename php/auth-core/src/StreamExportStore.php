<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface StreamExportStore
{
    public function begin(array $c):bool;
    public function append(array $c):bool;
    public function finish(array $c):array;
    public function read(array $c):?array;
    public function readChunk(array $c):?array;
    public function prune(array $c):int;
    public function listMediaPage(array $c):array;
}
