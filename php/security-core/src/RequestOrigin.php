<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class RequestOrigin
{
    private const SAFE_METHODS=['GET','HEAD','OPTIONS'];
    private static function canonicalOrigin(mixed $value):bool
    {
        if(!is_string($value)||strlen($value)<8||strlen($value)>512||preg_match('/[\x00-\x20\x7f]/',$value))return false;
        $parts=parse_url($value);
        if(!is_array($parts)||!in_array(strtolower($parts['scheme']??''),['http','https'],true)||empty($parts['host'])||isset($parts['user'])||isset($parts['pass'])||isset($parts['path'])||isset($parts['query'])||isset($parts['fragment']))return false;
        $canonical=strtolower($parts['scheme']).'://'.strtolower($parts['host']);
        if(isset($parts['port']))$canonical.=':'.$parts['port'];
        return $canonical===$value;
    }
    public static function allows(mixed $method,mixed $origin,array $allowedOrigins,mixed $fetchSite=null):bool
    {
        if(!is_string($method)||!$allowedOrigins)return false;
        foreach($allowedOrigins as $allowed)if(!self::canonicalOrigin($allowed))return false;
        if(in_array(strtoupper($method),self::SAFE_METHODS,true))return true;
        if($fetchSite==='cross-site'||!self::canonicalOrigin($origin))return false;
        foreach($allowedOrigins as $allowed)if(hash_equals($allowed,$origin))return true;
        return false;
    }
}
