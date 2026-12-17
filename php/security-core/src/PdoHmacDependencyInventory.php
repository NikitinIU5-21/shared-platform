<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoHmacDependencyInventory
{
    private const SPECS=[
        'contact'=>['contact-lookup-staging-v1','shared_auth_contact_lookup_campaigns','source_tag,target_tag,active_index,consolidation_state,consolidation_total,consolidation_moved',[['shadow','shared_auth_contact_lookup_shadow','']]],
        'telegram'=>['bot-lookup-rotation-v1','shared_bot_lookup_rotations','source_tag,target_tag,state,phase,total,moved',[]],
        'max'=>['bot-lookup-rotation-v1','shared_bot_lookup_rotations','source_tag,target_tag,state,phase,total,moved',[]],
        'owner'=>['notification-owner-key-v1','shared_notification_owner_rotations','source_tag,target_tag,state,owned_jobs,prefs,moved_jobs,moved_prefs',[['mapping','shared_notification_owner_rotation_map','']]],
        'idempotency'=>['notification-idempotency-key-v1','shared_notification_idempotency_keys','active_tag,previous_tag',[['candidateJobs','shared_notification_jobs',' AND idempotency_key_tag=?'],['untaggedJobs','shared_notification_jobs',' AND idempotency_key_tag IS NULL']]],
        'rate'=>['notification-rate-key-v1','shared_notification_rate_keys','active_tag',[['pendingJobs','shared_notification_jobs'," AND status IN ('queued','retry','processing')"],['rateBuckets','shared_notification_rate_limits','']]]
    ];
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v)===1;}
    private static function number(mixed $v):int{
        if((!is_int($v)&&!is_string($v))||!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',(string)$v)||(int)$v>9007199254740991)throw new \RuntimeException('Invalid HMAC count');
        return (int)$v;
    }
    public static function classify(string $domain,?array $row,string $tag,array $counts):string{
        if(!isset(self::SPECS[$domain])||!self::hex($tag))throw new \InvalidArgumentException('Invalid HMAC diagnostic');
        if($row===null)return 'unregistered';
        if(in_array($domain,['idempotency','rate'],true)){
            if(!self::hex($row['active_tag']??null)||($domain==='idempotency'&&(!array_key_exists('previous_tag',$row)||($row['previous_tag']!==null&&!self::hex($row['previous_tag'])))))throw new \RuntimeException('Invalid HMAC state');
            if($row['active_tag']===$tag)return 'active';
            if($domain==='idempotency'&&($row['previous_tag']===$tag||$counts['candidateJobs']>0))return 'dependent';
            return $domain==='idempotency'&&($row['previous_tag']!==null||$counts['untaggedJobs']>0)?'uncertain':'not_recorded';
        }
        if(!self::hex($row['source_tag']??null)||!self::hex($row['target_tag']??null)||$row['source_tag']===$row['target_tag'])throw new \RuntimeException('Invalid HMAC state');
        if($domain==='contact'){
            if(!in_array($row['active_index'],['source','target'],true)||!in_array($row['consolidation_state'],['none','running','done'],true))throw new \RuntimeException('Invalid HMAC state');
            $done=$row['active_index']==='target'&&$row['consolidation_state']==='done'&&self::number($row['consolidation_total'])===self::number($row['consolidation_moved'])&&$counts['shadow']===0;
        }elseif($domain==='owner'){
            if(!in_array($row['state'],['staging','running','done'],true))throw new \RuntimeException('Invalid HMAC state');
            $done=$row['state']==='done'&&self::number($row['owned_jobs'])===self::number($row['moved_jobs'])&&self::number($row['prefs'])===self::number($row['moved_prefs'])&&$counts['mapping']===0;
        }else{
            if(!in_array($row['state'],['running','done'],true)||!in_array($row['phase'],['bindings','attempts','complete'],true))throw new \RuntimeException('Invalid HMAC state');
            $done=$row['state']==='done'&&$row['phase']==='complete'&&self::number($row['total'])===self::number($row['moved']);
        }
        if($row['target_tag']===$tag)return $done?'active':'dependent';
        if($row['source_tag']===$tag)return $done?'historical':'dependent';
        return $done?'not_recorded':'uncertain';
    }
    public function __construct(private \PDO $pdo,private \Closure $authorize,private \Closure $canMaintain,private \Closure $resolveCandidate){
        if(!in_array($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME),['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    private function query(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    public function inspect(array $input):array{
        $c=KeyLifecycle::scope($input);$domain=$input['domain']??null;$botId=$input['botId']??null;
        if(!is_string($domain)||!isset(self::SPECS[$domain])||!self::id($input['keyId']??null)||!self::id($input['fenceId']??null))throw new \InvalidArgumentException('Invalid HMAC inventory scope');
        $bot=in_array($domain,['telegram','max'],true);
        if($bot?(!is_string($botId)||!preg_match('/\A[1-9][0-9]{0,15}\z/D',$botId)):$botId!==null)throw new \InvalidArgumentException('Invalid bot scope');
        $scope=$c+['domain'=>$domain,'keyId'=>$input['keyId'],'fenceId'=>$input['fenceId'],'botId'=>$botId,'actor'=>$input['actor']??null,'action'=>'hmac_dependency_inventory'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('HMAC inventory denied');};
        $gate();$key=($this->resolveCandidate)($scope);
        if(!is_string($key)||strlen($key)<32||strlen($key)>4096)throw new \RuntimeException('HMAC key unavailable');
        [$marker,$table,$fields,$queries]=self::SPECS[$domain];$app=$c['applicationId'];
        $tag=hash_hmac('sha256',implode("\0",[$marker,$app,...($bot?[$domain,$botId]:[])]),$key);unset($key);
        $gate();$rows=$this->query("SELECT $fields FROM $table WHERE application_id=?".($bot?' AND channel=? AND bot_id=?':''),$bot?[$app,$domain,$botId]:[$app])->fetchAll(\PDO::FETCH_ASSOC);
        if(count($rows)>1)throw new \RuntimeException('Invalid HMAC state');
        $counts=[];foreach($queries as [$name,$table,$filter]){
            $gate();$counts[$name]=self::number($this->query("SELECT count(*) FROM $table WHERE application_id=?".$filter,str_contains($filter,'?')?[$app,$tag]:[$app])->fetchColumn());
        }
        $gate();return ['coverage'=>'hmac-metadata-only','domain'=>$domain,'status'=>self::classify($domain,$rows[0]??null,$tag,$counts),'counts'=>$counts,'retirementAuthorized'=>false];
    }
}
