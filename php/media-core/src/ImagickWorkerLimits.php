<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class ImagickWorkerLimits {
    // Call once in a dedicated worker before decoding any untrusted input.
    public static function initialize():void {
        $limits=[
            \Imagick::RESOURCETYPE_MEMORY=>256*1024*1024,
            \Imagick::RESOURCETYPE_MAP=>256*1024*1024,
            \Imagick::RESOURCETYPE_DISK=>0,
            \Imagick::RESOURCETYPE_THREAD=>1,
        ];
        foreach($limits as $type=>$limit){
            $target=min($limit,\Imagick::getResourceLimit($type));
            if(!\Imagick::setResourceLimit($type,$target)||\Imagick::getResourceLimit($type)>$target)
                throw new \RuntimeException('Cannot enforce image worker resource limit');
        }
    }
}
