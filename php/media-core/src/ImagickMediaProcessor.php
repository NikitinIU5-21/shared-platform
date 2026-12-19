<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class ImagickMediaProcessor
{
    public function __construct(private int $maxInputBytes=10485760){
        if($maxInputBytes<12||$maxInputBytes>10485760)throw new \InvalidArgumentException('Invalid input limit');
    }
    public function process(array $r):array{
        $formats=['image/jpeg'=>'JPEG','image/png'=>'PNG','image/webp'=>'WEBP'];
        $bytes=$r['bytes']??null;$mime=$r['sourceMimeType']??null;
        $out=$r['maxOutputBytes']??null;$dim=$r['maxDimension']??null;$pixels=$r['maxPixels']??null;
        if(!is_string($mime)||!isset($formats[$mime])||!is_string($bytes)||strlen($bytes)<12||strlen($bytes)>$this->maxInputBytes||
          ($r['stripMetadata']??null)!==true||!is_int($out)||$out<12||$out>10485760||!is_int($dim)||$dim<1||$dim>20000||!is_int($pixels)||$pixels<1||$pixels>100000000)
            throw new \InvalidArgumentException('Invalid image processing request');
        if(!extension_loaded('imagick'))throw new \RuntimeException('Imagick unavailable');
        $bounded=static fn(int $w,int $h):bool=>$w>0&&$h>0&&$w<=$dim&&$h<=$dim&&$w*$h<=$pixels;
        $header=@getimagesizefromstring($bytes);
        if($header===false||($header['mime']??null)!==$mime||!$bounded($header[0],$header[1]))throw new \RuntimeException('Invalid image header');
        $format=$formats[$mime];$image=new \Imagick();$probe=new \Imagick();
        try{
            $probe->pingImageBlob($bytes);
            if($probe->getNumberImages()!==1||$probe->getImageFormat()!==$format||!$bounded($probe->getImageWidth(),$probe->getImageHeight()))throw new \RuntimeException('Unsafe image header');
            $image->readImageBlob($bytes);
            if($image->getNumberImages()!==1||$image->getImageFormat()!==$format||!$bounded($image->getImageWidth(),$image->getImageHeight()))throw new \RuntimeException('Unsafe decoded image');
            switch($image->getImageOrientation()){
                case 0: case 1: break;
                case 2: $image->flopImage();break;
                case 3: $image->rotateImage(new \ImagickPixel('none'),180);break;
                case 4: $image->flipImage();break;
                case 5: $image->transposeImage();break;
                case 6: $image->rotateImage(new \ImagickPixel('none'),90);break;
                case 7: $image->transverseImage();break;
                case 8: $image->rotateImage(new \ImagickPixel('none'),270);break;
                default: throw new \RuntimeException('Invalid orientation');
            }
            $image->setImageOrientation(1);$image->stripImage();$image->setImageFormat($format);
            $w=$image->getImageWidth();$h=$image->getImageHeight();
            if(!$bounded($w,$h))throw new \RuntimeException('Unsafe oriented image');
            $data=$image->getImageBlob();
            if(strlen($data)<12||strlen($data)>$out)throw new \RuntimeException('Unsafe encoded size');
            $verified=@getimagesizefromstring($data);
            if($verified===false||($verified['mime']??null)!==$mime||$verified[0]!==$w||$verified[1]!==$h)throw new \RuntimeException('Unsafe encoded image');
            return ['bytes'=>$data,'mimeType'=>$mime,'width'=>$w,'height'=>$h,'reencoded'=>true,'metadataRemoved'=>true];
        }finally{$probe->clear();$image->clear();}
    }
}
