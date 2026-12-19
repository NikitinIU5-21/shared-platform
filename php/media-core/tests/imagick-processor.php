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
