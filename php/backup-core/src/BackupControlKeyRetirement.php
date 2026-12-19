<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlKeyRetirement
{
    private static function result(bool $eligible,string $reason):array{
        return ['eligible'=>$eligible,'reason'=>$reason,'destructionAuthorized'=>false];
    }
    private static function reference(mixed $id,mixed $v):bool{
        return is_string($id)&&preg_match('/\A[A-Za-z0-9_-]{1,64}\z/D',$id)===1&&is_int($v)&&$v>=1&&$v<=9007199254740991;
    }
    public static function assess(array $input):array{
        $s=$input['scope']??null;$id=$input['keyId']??null;$v=$input['version']??null;
        if(!is_array($s)||!is_string($s['applicationId']??null)||$s['applicationId']===''||!is_string($s['environment']??null)||$s['environment']===''||($s['purpose']??null)!=='backup-control-catalog-v1'||!self::reference($id,$v))return self::result(false,'invalid-reference');
        $i=$input['inventory']??null;
        if(!is_array($i)||($i['complete']??null)!==true||!is_array($i['scope']??null))return self::result(false,'inventory-unverified');
        foreach(['applicationId','environment','purpose'] as $f)if(($i['scope'][$f]??null)!==$s[$f])return self::result(false,'inventory-unverified');
        $deps=$i['dependencies']??null;
        if(!is_array($deps)||!array_is_list($deps)||count($deps)>100000)return self::result(false,'inventory-unverified');
        foreach($deps as $d){
            if(!is_array($d)||!self::reference($d['keyId']??null,$d['version']??null)||!in_array($d['kind']??null,['snapshot','replica','hold','recovery-passport'],true))return self::result(false,'inventory-invalid');
            if($d['keyId']===$id&&$d['version']===$v)return self::result(false,'dependency-present');
        }
        return self::result(true,'no-reported-dependencies');
    }
}
