<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;
final class PersonalDataExport
{
    private const FIELDS=['firstName','lastName','middleName','birthDate'];
    public function __construct(private string $applicationId,private PersonalSnapshotStore $store,private \Closure $getEncryptionKey,private \Closure $authorize)
    {
        if(!AccountLifecycle::validId($applicationId))throw new \InvalidArgumentException('Invalid export application');
    }
    private function open(array $e,string $subjectId,string $objectId):array
    {
        $keyId=$e['keyId']??null;if(!AccountLifecycle::validId($keyId))throw new \RuntimeException('Invalid export envelope');
        $key=($this->getEncryptionKey)($keyId);if(!is_string($key)||strlen($key)!==32)throw new \RuntimeException('Missing export key');
        $raw=json_decode(Envelope::decrypt($e,$key,$keyId,['applicationId'=>$this->applicationId,'ownerId'=>$subjectId,'objectId'=>$objectId]),false,16,JSON_THROW_ON_ERROR);
        if($objectId==='profile'&&$raw===[])return [];
        if(!$raw instanceof \stdClass)throw new \RuntimeException('Invalid export payload');
        return (array)$raw;
    }
    public function exportAuth(string $subjectId,mixed $context):?array
    {
        if(!AccountLifecycle::validId($subjectId))throw new \InvalidArgumentException('Invalid export subject');
        if(($this->authorize)(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'action'=>'export_personal_data','context'=>$context])!==true)throw new \RuntimeException('Personal export forbidden');
        $r=$this->store->exportPersonalSnapshot(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId]);if($r===null)return null;
        if(($r['account']['subjectId']??null)!==$subjectId||!is_array($r['contacts']??null)||!array_key_exists('profileRecord',$r))throw new \RuntimeException('Invalid export snapshot');
        $profile=null;
        if($r['profileRecord']!==null){
            $p=$r['profileRecord'];if($p['schemaVersion']!==1)throw new \RuntimeException('Unsupported profile schema');
            $raw=$this->open($p['envelope'],$subjectId,'profile');$profile=[];
            foreach($raw as $k=>$v){if(!in_array($k,self::FIELDS,true)||($v!==null&&!is_string($v)))throw new \RuntimeException('Unsupported profile field');$profile[$k]=$v;}
            $profile=(object)$profile;
        }
        $contacts=[];
        foreach($r['contacts'] as $c){
            if(!AccountLifecycle::validId($c['contactId']??null)||!in_array($c['channel']??null,['email','phone','telegram','max'],true))throw new \RuntimeException('Invalid contact record');
            $raw=$this->open($c['envelope'],$subjectId,$c['contactId']);if(!is_string($raw['value']??null))throw new \RuntimeException('Invalid contact value');
            $contacts[]=['contactId'=>$c['contactId'],'channel'=>$c['channel'],'value'=>$raw['value'],'isPrimary'=>$c['isPrimary'],'verifiedAt'=>$c['verifiedAt'],'createdAt'=>$c['createdAt'],'updatedAt'=>$c['updatedAt']];
        }
        $a=$r['account'];
        return ['schemaVersion'=>1,'scope'=>'auth_personal_data','account'=>['subjectId'=>$a['subjectId'],'login'=>$a['login'],'displayName'=>$a['displayName'],'status'=>$a['status'],'createdAt'=>$a['createdAt'],'updatedAt'=>$a['updatedAt']],'profile'=>$profile,'contacts'=>$contacts,'providers'=>array_map(static fn($p)=>['provider'=>$p['provider'],'createdAt'=>$p['createdAt']],$r['providers']),'consents'=>array_map(static fn($c)=>['purpose'=>$c['purpose'],'documentVersion'=>$c['documentVersion'],'acceptedAt'=>$c['acceptedAt'],'withdrawnAt'=>$c['withdrawnAt']],$r['consents'])];
    }
}
