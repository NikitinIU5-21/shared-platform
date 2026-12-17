<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoAuthenticatedProfileInventory
{
    private string $driver;
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    public function __construct(private \PDO $pdo,private KeyProvider $keys,private \Closure $authorize,private \Closure $canMaintain){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    public function inspect(string $applicationId,string $keyId,mixed $actor=null,int $limit=200):array{
        if(!self::id($applicationId,256)||!self::id($keyId,128)||$limit<1||$limit>500)throw new \InvalidArgumentException('Invalid inventory scope');
        $scope=compact('applicationId','keyId','actor')+['action'=>'authenticated_profile_inventory'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Authenticated inventory denied');};
        $gate();$counts=[];
        foreach([['profiles','shared_auth_profiles','profile_envelope','subject_id',"'profile'"],['contacts','shared_auth_contacts','contact_envelope','contact_id','contact_id']] as [$source,$table,$col,$pk,$obj]){
            $expr=$this->driver==='pgsql'?"octet_length({$col}::text)":"OCTET_LENGTH(CAST($col AS CHAR))";
            $sql="SELECT subject_id,$obj AS object_id,CASE WHEN $expr<=65536 THEN $col ELSE NULL END AS envelope FROM $table WHERE application_id=? ORDER BY $pk LIMIT ?";
            $s=$this->pdo->prepare($sql);$s->bindValue(1,$applicationId,\PDO::PARAM_STR);$s->bindValue(2,$limit+1,\PDO::PARAM_INT);$s->execute();$rows=$s->fetchAll(\PDO::FETCH_ASSOC);
            if(count($rows)>$limit)return ['coverage'=>'partial','complete'=>false,'reason'=>'limit_exceeded','retirementAuthorized'=>false];
            $count=['source'=>$source,'total'=>count($rows),'verified'=>0,'matches'=>0,'unknown'=>0];
            foreach($rows as $row){
                $gate();
                try{
                    $e=json_decode($row['envelope']??'',true,16,JSON_THROW_ON_ERROR);
                    if(!self::id($row['subject_id'],256)||!self::id($row['object_id'],256)||!is_array($e)||!self::id($e['keyId']??null,128)||!is_string($e['data']??null)||strlen($e['data'])>65536)throw new \RuntimeException('Invalid envelope');
                    $key=$this->keys->getKey($e['keyId']);
                    $plain=Envelope::decrypt($e,$key,$e['keyId'],['applicationId'=>$applicationId,'ownerId'=>$row['subject_id'],'objectId'=>$row['object_id']]);
                    $count['verified']++;if($e['keyId']===$keyId)$count['matches']++;
                }catch(\Throwable){$count['unknown']++;}
                finally{unset($key,$plain);}
            }
            $counts[]=$count;
        }
        $gate();return ['coverage'=>'partial','complete'=>!array_filter($counts,fn($c)=>$c['unknown']!==0),'counts'=>$counts,'retirementAuthorized'=>false];
    }
}
