<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class BackupControlKeyProvider
{
    public function __construct(private readonly \Closure $activeReader,private readonly \Closure $resolveReader){}
    private static function scope(array $c):array{
        foreach(['applicationId'=>256,'environment'=>128] as $field=>$max){
            $v=$c[$field]??null;
            if(!is_string($v)||strlen($v)>$max||!preg_match('/\A[\x21-\x7e]+\z/D',$v))throw new \InvalidArgumentException('Invalid control key scope');
        }
        if(($c['purpose']??null)!=='backup-control-catalog-v1')throw new \InvalidArgumentException('Invalid control key purpose');
        return ['applicationId'=>$c['applicationId'],'environment'=>$c['environment'],'purpose'=>$c['purpose']];
    }
    private static function reference(mixed $id,mixed $version):void{
        if(!is_string($id)||!preg_match('/\A[A-Za-z0-9_-]{1,64}\z/D',$id)||!is_int($version)||$version<1||$version>9007199254740991)throw new \InvalidArgumentException('Invalid control key reference');
    }
    private static function validate(mixed $row,array $scope,bool $write,?array $expected=null):array{
        if(!is_array($row))throw new \RuntimeException('Control key unavailable');
        foreach($scope as $field=>$value)if(($row[$field]??null)!==$value)throw new \RuntimeException('Control key scope mismatch');
        self::reference($row['keyId']??null,$row['version']??null);
        if($expected!==null&&[$row['keyId'],$row['version']]!==$expected)throw new \RuntimeException('Control key reference mismatch');
        $state=$row['state']??null;
        if($state!=='active'&&($write||$state!=='decrypt-only'))throw new \RuntimeException('Control key unavailable');
        if(!is_string($row['key']??null)||strlen($row['key'])!==32)throw new \RuntimeException('Invalid control key material');
        return ['keyId'=>$row['keyId'],'version'=>$row['version'],'key'=>$row['key']];
    }
    public function active(array $context):array{
        $scope=self::scope($context);
        return self::validate(($this->activeReader)($scope),$scope,true);
    }
    public function resolve(array $context,string $keyId,int $version):array{
        $scope=self::scope($context);self::reference($keyId,$version);
        return self::validate(($this->resolveReader)($scope,$keyId,$version),$scope,false,[$keyId,$version]);
    }
}
