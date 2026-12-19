<?php
declare(strict_types=1);
require __DIR__.'/media.php';
require __DIR__.'/../src/ImagickMediaProcessor.php';
require __DIR__.'/../src/ImagickWorkerLimits.php';
SharedPlatform\Media\ImagickWorkerLimits::initialize();
$processor=new SharedPlatform\Media\ImagickMediaProcessor();
$service=new SharedPlatform\Media\MediaService('demo-app',$objectStore,$metadataStore,$keys,
    fn(array $p):array=>$processor->process($p),
    static fn(array $p):bool=>$p['actorId']===$p['ownerId']);
foreach(['JPEG','PNG','WEBP'] as $format){
    $im=new Imagick();$im->newImage(24,16,new ImagickPixel('red'));$im->setImageFormat($format);
    $im->commentImage('Synthetic fixture');
    $meta=$service->upload('user-1','user-1',$im->getImageBlob());
    mediaCheck($service->get('user-2',$meta['objectId'])===null);
    $read=$service->get('user-1',$meta['objectId']);
    $out=new Imagick();$out->readImageBlob($read['bytes']);
    mediaCheck($out->getImageWidth()===24 && $out->getImageHeight()===16);
    mediaCheck($out->getImageProfiles('*',false)===[]);
    mediaCheck(!$out->getImageProperty('comment'));
    mediaCheck(!str_contains(json_encode($objectStore->get('demo-app',$meta['objectId']),JSON_THROW_ON_ERROR),base64_encode($read['bytes'])));
    mediaCheck($service->delete('user-1',$meta['objectId']));
    mediaCheck($service->get('user-1',$meta['objectId'])===null);
    $im->clear();$out->clear();
}
mediaCheck($objectStore->objects===[] && $metadataStore->rows===[]);
echo "PHP real codec lifecycle passed\n";
