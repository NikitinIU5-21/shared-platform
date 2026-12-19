<?php
declare(strict_types=1);
require __DIR__.'/../src/ImagickMediaProcessor.php';
use SharedPlatform\Media\ImagickMediaProcessor;
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Image test failed');}
$p=new ImagickMediaProcessor();
foreach(['JPEG'=>'jpeg','PNG'=>'png','WEBP'=>'webp'] as $format=>$mime){
    $im=new Imagick();$im->newImage(24,16,new ImagickPixel('#123456'));$im->setImageFormat($format);
    $im->setImageProperty('comment','synthetic private comment');
    $r=['bytes'=>$im->getImageBlob(),'sourceMimeType'=>'image/'.$mime,'maxOutputBytes'=>100000,'maxDimension'=>100,'maxPixels'=>10000,'stripMetadata'=>true];
    $result=$p->process($r);
    $verified=new Imagick();$verified->readImageBlob($result['bytes']);
    check($verified->getImageWidth()===24&&$verified->getImageHeight()===16);
    check($verified->getImageFormat()===$format);
    check(!$verified->getImageProperty('comment'));
    check($verified->getImageProfiles('*',false)===[]);
    foreach([['maxDimension'=>10],['maxPixels'=>100],['maxOutputBytes'=>12],['bytes'=>'invalid image data']] as $bad){
        $rejected=false;try{$p->process(array_replace($r,$bad));}catch(Throwable){$rejected=true;}check($rejected);
    }
    $im->clear();$verified->clear();
}
echo "Imagick synthetic fixtures passed\n";

foreach(range(1,8) as $orientation){
    $im=new Imagick();$im->newImage(24,16,new ImagickPixel('#123456'));$im->setImageFormat('JPEG');
    // Minimal synthetic EXIF TIFF, little endian, one orientation entry.
    $exif="Exif\0\0"."II".pack('vVv',42,8,1).pack('vvVvv',274,3,1,$orientation,0).pack('V',0);
    $raw=$im->getImageBlob();
    $bytes=substr($raw,0,2)."\xFF\xE1".pack('n',strlen($exif)+2).$exif.substr($raw,2);
    $probe=new Imagick();$probe->readImageBlob($bytes);check($probe->getImageOrientation()===$orientation);
    $result=$p->process(['bytes'=>$bytes,'sourceMimeType'=>'image/jpeg','maxOutputBytes'=>100000,'maxDimension'=>100,'maxPixels'=>10000,'stripMetadata'=>true]);
    check($result['width']===($orientation>=5?16:24));
    check($result['height']===($orientation>=5?24:16));
    $verified=new Imagick();$verified->readImageBlob($result['bytes']);check($verified->getImageProfiles('exif',false)===[]);
    $im->clear();$probe->clear();$verified->clear();
}
