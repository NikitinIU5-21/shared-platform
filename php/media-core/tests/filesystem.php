<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/MediaObjectStore.php';
require_once __DIR__.'/../src/FilesystemMediaObjectStore.php';
use SharedPlatform\Media\FilesystemMediaObjectStore;
function fsMediaCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Filesystem media store test failed');}
function fsMediaReject(callable $fn):void{$rejected=false;try{$fn();}catch(InvalidArgumentException|RuntimeException){$rejected=true;}fsMediaCheck($rejected);}
$root=sys_get_temp_dir().DIRECTORY_SEPARATOR.'shared-media-'.bin2hex(random_bytes(8));
$store=new FilesystemMediaObjectStore($root);
$id='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
$envelope=['version'=>1,'keyId'=>'media-key-1','iv'=>base64_encode(str_repeat('i',12)),
    'tag'=>base64_encode(str_repeat('t',16)),'data'=>base64_encode('encrypted-ciphertext')];
try{
    fsMediaCheck($store->put('app-one',$id,$envelope));
    fsMediaCheck($store->get('app-one',$id)===$envelope);
    fsMediaCheck($store->get('app-two',$id)===null);
    fsMediaCheck(!$store->put('app-one',$id,$envelope));
    $appHash=hash('sha256','app-one');$objectHash=hash('sha256',$id);
    $file=$root.DIRECTORY_SEPARATOR.substr($appHash,0,2).DIRECTORY_SEPARATOR.$appHash.DIRECTORY_SEPARATOR.$objectHash.'.json';
    fsMediaCheck(is_file($file)&&!is_link($file));
    fsMediaCheck((fileperms($file)&0777)===0600);
    fsMediaCheck($store->delete('app-one',$id));
    fsMediaCheck($store->delete('app-one',$id));
    fsMediaCheck($store->get('app-one',$id)===null);
    fsMediaReject(fn()=>$store->put('app-one',$id,['version'=>2]+$envelope));
    fsMediaReject(fn()=>$store->put('app-one',$id,$envelope+['plaintext'=>'must-not-be-stored']));
    fsMediaReject(fn()=>$store->put('app-one','../../escape',$envelope));
    $other='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ac';
    $otherHash=hash('sha256',$other);$target=dirname($file).DIRECTORY_SEPARATOR.$otherHash.'.json';
    if(function_exists('symlink')&&@symlink('/etc/passwd',$target)){
        fsMediaReject(fn()=>$store->get('app-one',$other));
        fsMediaCheck($store->delete('app-one',$other));
    }
}finally{
    if(is_dir($root)){
        $it=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
        foreach($it as $item){if($item->isDir()&&!$item->isLink())@rmdir($item->getPathname());else @unlink($item->getPathname());}
        @rmdir($root);
    }
}
echo "PHP filesystem media store tests passed\n";
