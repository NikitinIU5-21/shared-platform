<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class EnvelopeRotation
{
    public static function rotate(array $envelope,KeyProvider $provider,array $context):array
    {
        $sourceId=$envelope['keyId']??null;
        if(!is_string($sourceId))throw new \InvalidArgumentException('Invalid envelope key ID');
        $active=$provider->activeKey();
        $source=$sourceId===$active['keyId']?$active['key']:$provider->getKey($sourceId);
        $plain=Envelope::decrypt($envelope,$source,$sourceId,$context);
        if($sourceId===$active['keyId'])return ['rotated'=>false,'envelope'=>$envelope];
        return ['rotated'=>true,'envelope'=>Envelope::encrypt($plain,$active['key'],$active['keyId'],$context)];
    }
}
