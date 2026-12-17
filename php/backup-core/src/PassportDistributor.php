<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class PassportDistributor
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid passport distribution input');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function targetId(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$v)===1;}
    public function __construct(private array $stores,private BackupRecoveryPassport $passport,private \Closure $authorize){
        if(count($stores)<1||count($stores)>32)self::invalid();
        foreach($stores as $name=>$store)if(!self::targetId($name)||!($store instanceof RecoveryPassportStorage))self::invalid();
    }
    public function publish(array $v,string $bytes):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!is_string($v['backupId']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$v['backupId'])||strlen($bytes)<35||strlen($bytes)>16384)self::invalid();
        $c=['applicationId'=>$v['applicationId'],'environment'=>$v['environment'],'backupId'=>$v['backupId'],'actor'=>$v['actor']??null];
        $names=$v['targets']??null;
        if(!is_array($names)||!array_is_list($names)||count($names)<1||count($names)>32)self::invalid();
        $seen=[];foreach($names as $t){if(!self::targetId($t)||!isset($this->stores[$t])||in_array($t,$seen,true))self::invalid();$seen[]=$t;}
        $gate=fn($target,$action)=>($this->authorize)($c+compact('target','action'))===true;
        if(!$gate(null,'backup_passport_distribute'))throw new \RuntimeException('Passport distribution denied');
        $this->passport->open($c,$bytes);
        $results=[];$verifiedTargets=[];
        foreach($names as $target){
            $store=$this->stores[$target];
            try{
                if(!$gate($target,'backup_passport_distribute_write'))$status='denied';
                else{
                    if(!in_array($store->put($c,$bytes),['stored','exists'],true))throw new \RuntimeException('Invalid passport storage result');
                    if(!$gate($target,'backup_passport_distribute_verify'))$status='unverified';
                    else{
                        $actual=$store->get($c);
                        $status=$actual===$bytes&&$gate($target,'backup_passport_distribute_verify')?'verified':'unverified';
                    }
                }
            }catch(\Throwable){$status='unavailable';}
            $results[]=compact('target','status');if($status==='verified')$verifiedTargets[]=$target;
        }
        if(!$gate(null,'backup_passport_distribute'))throw new \RuntimeException('Passport distribution denied');
        return ['digest'=>hash('sha256',$bytes),'size'=>strlen($bytes),'results'=>$results,'verifiedTargets'=>$verifiedTargets,'allVerified'=>count($verifiedTargets)===count($names),'restoreVerified'=>false];
    }
}
