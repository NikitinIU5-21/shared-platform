<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Registry metadata only; this class does not operate on secret material.
final class KeyLifecycle
{
    private const STATES=['staged','active','decrypt_only','retirement_pending','retired'];
    public function __construct(private PdoKeyLifecycleStore $store,private \Closure $authorize,private \Closure $canMaintain,private \Closure $assess){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    public static function scope(array $c):array{
        foreach(['applicationId'=>256,'environment'=>128,'purpose'=>128] as $k=>$max)if(!self::id($c[$k]??null,$max))throw new \InvalidArgumentException('Invalid lifecycle scope');
        return ['applicationId'=>$c['applicationId'],'environment'=>$c['environment'],'purpose'=>$c['purpose']];
    }
    private static function validate(array $rows):array{
        if(!array_is_list($rows)||count($rows)>128)throw new \RuntimeException('Invalid key registry');
        $seen=[];$active=0;$out=[];
        foreach($rows as $r){
            if(!is_array($r)||!self::id($r['keyId']??null,128)||in_array($r['keyId'],$seen,true)||!in_array($r['state']??null,self::STATES,true))throw new \RuntimeException('Invalid key registry');
            $seen[]=$r['keyId'];if($r['state']==='active'&&++$active>1)throw new \RuntimeException('Multiple active keys');
            $out[]=['keyId'=>$r['keyId'],'state'=>$r['state']];
        }return $out;
    }
    public function transition(array $input):array{
        $c=self::scope($input);$keyId=$input['keyId']??null;$action=$input['action']??null;$actor=$input['actor']??null;$fenceId=$input['fenceId']??null;
        if(!self::id($keyId,128)||!self::id($fenceId,128)||!in_array($action,['stage','activate','request_retirement','cancel_retirement','finalize_retirement'],true))throw new \InvalidArgumentException('Invalid lifecycle transition');
        $scope=$c+compact('keyId','action','actor','fenceId');
        $gate=function()use($scope):void{if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Key lifecycle denied');};
        $gate();$this->store->ensure($c);$row=$this->store->read($c);
        $rows=self::validate($row['registry']);$revision=$row['revision'];
        if($revision>=9007199254740991)throw new \RuntimeException('Invalid registry revision');
        $index=null;foreach($rows as $i=>$r)if($r['keyId']===$keyId)$index=$i;
        $state=$index===null?null:$rows[$index]['state'];
        if($action==='stage'){
            if($index!==null||count($rows)===128)throw new \RuntimeException('Key ID already registered or registry full');
            $rows[]=['keyId'=>$keyId,'state'=>'staged'];
        }elseif($action==='activate'){
            if($state!=='staged')throw new \RuntimeException('Invalid lifecycle transition');
            foreach($rows as &$r)if($r['state']==='active')$r['state']='decrypt_only';unset($r);
            $rows[$index]['state']='active';
        }elseif($action==='request_retirement'||$action==='finalize_retirement'){
            $finalizing=$action==='finalize_retirement';
            if($state!==($finalizing?'retirement_pending':'decrypt_only'))throw new \RuntimeException('Invalid lifecycle transition');
            if($finalizing&&($input['expectedRevision']??null)!==$revision)throw new \RuntimeException('Stale retirement revision');
            $e=($this->assess)($c+compact('keyId','actor','fenceId','revision','action'));
            if(($e['ready']??null)!==true||($e['blockers']??null)!==[])return ['status'=>'blocked','changed'=>false,'retirementAuthorized'=>false];
            $rows[$index]['state']=$finalizing?'retired':'retirement_pending';
        }else{
            if($state!=='retirement_pending')throw new \RuntimeException('Invalid lifecycle transition');
            $rows[$index]['state']='decrypt_only';
        }
        $gate();if(!$this->store->advance($c,$revision,self::validate($rows)))return ['status'=>'conflict','changed'=>false,'retirementAuthorized'=>false];
        return ['status'=>'recorded','changed'=>true,'revision'=>$revision+1,'registry'=>$rows,'retirementAuthorized'=>false];
    }
}
