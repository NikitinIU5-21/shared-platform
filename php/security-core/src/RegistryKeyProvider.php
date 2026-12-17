<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Revision-pinned provider. No secret mutation and no automatic runtime activation.
final class RegistryKeyProvider
{
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v)===1;}
    public static function create(array $scope,PdoKeyLifecycleStore $store,string $expectedActiveKeyId,\Closure $resolveKey,\Closure $allowRevision):KeyProvider{
        $c=KeyLifecycle::scope($scope);
        if(!self::id($expectedActiveKeyId))throw new \InvalidArgumentException('Invalid registry provider configuration');
        $row=$store->read($c);$revision=$row['revision']??null;$rows=$row['registry']??null;
        if(!is_int($revision)||$revision<0||$revision>9007199254740991||!is_array($rows)||!array_is_list($rows)||count($rows)>128)throw new \RuntimeException('Invalid key registry snapshot');
        $entries=[];$active=null;
        foreach($rows as $entry){
            if(!is_array($entry)||!self::id($entry['keyId']??null)||!in_array($entry['state']??null,['staged','active','decrypt_only','retirement_pending','retired'],true)||isset($entries['id:'.$entry['keyId']]))throw new \RuntimeException('Invalid key registry snapshot');
            $entries['id:'.$entry['keyId']]=$entry['state'];
            if($entry['state']==='active'){if($active!==null)throw new \RuntimeException('Multiple active keys');$active=$entry['keyId'];}
        }
        if($active!==$expectedActiveKeyId)throw new \RuntimeException('Active key configuration mismatch');
        $gate=function(string $keyId)use($c,$revision,$active,$entries,$allowRevision):void{
            $state=$entries['id:'.$keyId]??null;
            if(!in_array($state,['active','decrypt_only','retirement_pending'],true)||$allowRevision($c+['revision'=>$revision,'activeKeyId'=>$active,'keyId'=>$keyId,'state'=>$state])!==true)throw new \RuntimeException('Encryption key unavailable');
        };
        return new KeyProvider($active,function(string $keyId)use($c,$gate,$resolveKey){
            $gate($keyId);$key=$resolveKey($c+['keyId'=>$keyId]);$gate($keyId);return $key;
        });
    }
}
