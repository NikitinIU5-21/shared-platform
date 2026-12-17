<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class KeyDependencyReview
{
    private const DOMAINS=['contact','telegram','max','owner','idempotency','rate'];
    private const STATUSES=['active','dependent','historical','uncertain','not_recorded','unregistered','unavailable'];
    private const FIELDS=['contact'=>['shadow'],'telegram'=>[],'max'=>[],'owner'=>['mapping'],'idempotency'=>['candidateJobs','untaggedJobs'],'rate'=>['pendingJobs','rateBuckets']];
    private const ENVELOPE_CODES=['metadataReferences','metadataUnknown','sqlIncomplete','sqlUnknown','sqlReferences','sqlCountMismatch','mediaIncomplete','mediaUnclean','mediaReferences','mediaCountMismatch','invalidEvidence'];
    private const REMAINING=['authenticatedHmacAndReplayEvidence','runtimeKeyIsolation','applicationSpecificDependencies','replicasAndExternalStores','realBackupRecovery','continuousMaintenanceAndAudit'];
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v)===1;}
    private static function roster(mixed $v):?array{
        if(!is_array($v)||!is_bool($v['complete']??null))return null;
        $result=['complete'=>$v['complete']];
        foreach(['telegram','max'] as $domain){
            $ids=$v[$domain]??null;
            if(!is_array($ids)||!array_is_list($ids)||count($ids)>100)return null;
            $seen=[];
            foreach($ids as $id){if(!is_string($id)||!preg_match('/\A[1-9][0-9]{0,15}\z/D',$id)||in_array($id,$seen,true))return null;$seen[]=$id;}
            sort($seen,SORT_STRING);$result[$domain]=$seen;
        }return $result;
    }
    private static function status(mixed $r,string $domain):string{
        if(!is_array($r)||($r['coverage']??null)!=='hmac-metadata-only'||($r['domain']??null)!==$domain||($r['retirementAuthorized']??null)!==false||!in_array($r['status']??null,array_slice(self::STATUSES,0,-1),true))return 'unavailable';
        $fields=self::FIELDS[$domain];$c=$r['counts']??null;
        if(!is_array($c)||count($c)!==count($fields))return 'unavailable';
        foreach($fields as $k)if(!is_int($c[$k]??null)||$c[$k]<0||$c[$k]>9007199254740991)return 'unavailable';
        if($domain==='idempotency'&&$c['candidateJobs']>0&&!in_array($r['status'],['active','dependent','unregistered'],true))return 'unavailable';
        return $r['status'];
    }
    private static function envelope(mixed $r):?array{
        if(!is_array($r)||($r['coverage']??null)!=='shared-envelope-only'||($r['retirementAuthorized']??null)!==false||!is_bool($r['sharedEnvelopeChecksClear']??null)||!is_array($r['blockers']??null)||!array_is_list($r['blockers']))return null;
        $seen=[];foreach($r['blockers'] as $b){if(!in_array($b,self::ENVELOPE_CODES,true)||in_array($b,$seen,true))return null;$seen[]=$b;}
        if($r['sharedEnvelopeChecksClear']!==($seen===[]))return null;
        return ['clear'=>$r['sharedEnvelopeChecksClear'],'blockers'=>$seen];
    }
    public function __construct(private \Closure $readEnvelope,private \Closure $readBotRoster,private \Closure $readHmac,private \Closure $authorize,private \Closure $canMaintain){}
    public function inspect(array $input):array{
        $scope=KeyLifecycle::scope($input);
        foreach(['keyId','fenceId'] as $k)if(!self::id($input[$k]??null))throw new \InvalidArgumentException('Invalid dependency review scope');
        foreach(['sqlCampaignId','mediaCampaignId'] as $k)if(!is_string($input[$k]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$input[$k]))throw new \InvalidArgumentException('Invalid dependency review scope');
        $scope+=array_intersect_key($input,array_flip(['keyId','fenceId','sqlCampaignId','mediaCampaignId']));
        $scope+=['actor'=>$input['actor']??null,'action'=>'key_dependency_review'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Dependency review denied');};
        $read=function(\Closure $fn,array $extra=[])use($gate,$scope){$gate();try{$result=$fn($scope+$extra);}catch(\Throwable){$result=null;}$gate();return $result;};
        $envelope=self::envelope($read($this->readEnvelope));$bots=self::roster($read($this->readBotRoster));
        $blockers=[];$add=function(string $b)use(&$blockers){if(!in_array($b,$blockers,true))$blockers[]=$b;};
        if($envelope===null)$add('envelopeEvidenceUnavailable');elseif(!$envelope['clear'])$add('envelopeChecksBlocked');
        if(($bots['complete']??false)!==true)$add('botRosterUnconfirmed');
        $hmac=[];
        foreach(self::DOMAINS as $domain){
            $ids=in_array($domain,['telegram','max'],true)?($bots[$domain]??[]):[null];
            $counts=array_fill_keys(self::STATUSES,0);
            foreach($ids as $botId){$status=self::status($read($this->readHmac,compact('domain','botId')),$domain);$counts[$status]++;}
            if($counts['active'])$add('hmacActive');
            if($counts['dependent'])$add('hmacDependent');
            if($counts['uncertain']||$counts['not_recorded']||$counts['unregistered'])$add('hmacUnconfirmed');
            if($counts['unavailable'])$add('hmacEvidenceUnavailable');
            $hmac[]=['domain'=>$domain,'scopes'=>count($ids),'counts'=>$counts];
        }
        $gate();return ['coverage'=>'shared-key-diagnostic','envelope'=>$envelope,'hmac'=>$hmac,'botRosterConfirmed'=>($bots['complete']??false)===true,'blockers'=>$blockers,'remainingChecks'=>self::REMAINING,'retirementAuthorized'=>false];
    }
}
