<?php
declare(strict_types=1);
require __DIR__.'/../src/KeyLifecycle.php';
require __DIR__.'/../src/FileSecretResolver.php';
use SharedPlatform\Security\FileSecretResolver;
function secretCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Secret resolver test failed');}
function secretReject(callable $fn):void{try{$fn();}catch(RuntimeException $e){secretCheck($e->getMessage()==='Encryption key unavailable');return;}throw new LogicException('Expected secret rejection');}
$root=sys_get_temp_dir().'/secret-resolver-'.bin2hex(random_bytes(8));mkdir($root,0700);
$scope=['applicationId'=>'app/one','environment'=>'test','purpose'=>'media'];$input=$scope+['keyId'=>'live'];
$path=fn($id)=>$root.'/'.hash('sha256',json_encode([...array_values($scope),$id],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES)).'.key';
$key=str_repeat("\x07",32);
try{
    file_put_contents($path('live'),$key);chmod($path('live'),0400);
    $resolver=new FileSecretResolver($root,$scope);secretCheck($resolver->resolve($input)===$key);
    secretReject(fn()=>$resolver->resolve(array_replace($input,['environment'=>'prod'])));
    chmod($path('live'),0440);secretReject(fn()=>$resolver->resolve($input));chmod($path('live'),0400);
    link($path('live'),$path('hardlink'));secretReject(fn()=>$resolver->resolve($input));unlink($path('hardlink'));
    symlink($path('live'),$path('symlink'));secretReject(fn()=>$resolver->resolve($scope+['keyId'=>'symlink']));
    file_put_contents($path('short'),str_repeat('x',31));chmod($path('short'),0400);secretReject(fn()=>$resolver->resolve($scope+['keyId'=>'short']));
    chmod($root,0755);secretReject(fn()=>$resolver->resolve($input));chmod($root,0700);
    secretCheck($resolver->resolve($input)===$key);
}finally{chmod($root,0700);foreach(new FilesystemIterator($root,FilesystemIterator::SKIP_DOTS) as $entry)unlink($entry->getPathname());rmdir($root);}
