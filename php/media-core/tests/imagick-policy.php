<?php
declare(strict_types=1);
function ensure(bool $ok):void{if(!$ok)throw new RuntimeException('Image worker policy not effective');}
foreach(['MEMORY','MAP','DISK','THREAD'] as $name){
    $limit=Imagick::getResourceLimit(constant('Imagick::RESOURCETYPE_'.$name));
    echo $name.'='.$limit.PHP_EOL;
}
require_once __DIR__.'/../src/ImagickWorkerLimits.php';
SharedPlatform\Media\ImagickWorkerLimits::initialize();
ensure(Imagick::getResourceLimit(Imagick::RESOURCETYPE_MEMORY)<=256*1024*1024);
ensure(Imagick::getResourceLimit(Imagick::RESOURCETYPE_MAP)<=256*1024*1024);
ensure(Imagick::getResourceLimit(Imagick::RESOURCETYPE_DISK)==0);
ensure(Imagick::getResourceLimit(Imagick::RESOURCETYPE_THREAD)<=1);
$im=new Imagick();$im->newImage(16,16,new ImagickPixel('red'));
foreach(['GIF','TIFF','BMP'] as $format){
    $rejected=false;
    try{$im->setImageFormat($format);$im->getImageBlob();}catch(ImagickException){$rejected=true;}
    ensure($rejected);
}
$im->clear();
foreach(['JPEG','PNG','WEBP'] as $format){
    $allowed=new Imagick();$allowed->newImage(16,16,new ImagickPixel('red'));
    $allowed->setImageFormat($format);
    $bytes=$allowed->getImageBlob();
    $decoded=new Imagick();$decoded->readImageBlob($bytes);
    ensure($decoded->getImageWidth()===16 && $decoded->getImageHeight()===16);
    $allowed->clear();$decoded->clear();
}
echo "Effective worker policy checks passed\n";
