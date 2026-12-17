<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class DeletionOrchestrator
{
    private array $plan;
    private string $planHash;
    public function __construct(private string $applicationId,private DeletionOrchestratorStore $store,private \Closure $authorize,private \Closure $canRun,private \Closure $canFinalize,string $planVersion,array $steps,private int $leaseSeconds=300)
    {
        if(!AccountLifecycle::validId($applicationId)||!self::slug($planVersion)||!array_is_list($steps)||count($steps)<1||count($steps)>32||$leaseSeconds<30||$leaseSeconds>900)throw new \InvalidArgumentException('Invalid deletion orchestrator configuration');
        $names=[];$this->plan=[];
        foreach($steps as $s){
            if(!is_array($s)||!self::slug($s['name']??null)||!($s['run']??null) instanceof \Closure||!($s['verify']??null) instanceof \Closure||in_array($s['name'],$names,true))throw new \InvalidArgumentException('Invalid deletion steps');
            $names[]=$s['name'];$this->plan[]=['name'=>$s['name'],'run'=>$s['run'],'verify'=>$s['verify']];
        }
        $this->planHash=self::digest([$planVersion,...$names]);
    }
    private static function slug(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-z0-9][a-z0-9_.-]{0,63}\z/D',$v)===1;}
    private static function digest(array $v):string{return hash('sha256',json_encode($v,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));}
    private function scope(array $input,string $action):array
    {
        if(!AccountLifecycle::validId($input['subjectId']??null)||!AccountLifecycle::validRequest($input['requestId']??null)||(array_key_exists('applicationId',$input)&&$input['applicationId']!==$this->applicationId))throw new \InvalidArgumentException('Invalid deletion orchestration scope');
        $c=['applicationId'=>$this->applicationId,'subjectId'=>$input['subjectId'],'requestId'=>$input['requestId'],'planHash'=>$this->planHash,'stepCount'=>count($this->plan)];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Deletion orchestration forbidden');
        return $c;
    }
    private function report(?array $r):array
    {
        if($r===null)return ['status'=>'not_started','completed'=>0,'total'=>count($this->plan),'next'=>$this->plan[0]['name']];
        $i=$r['stepIndex']??null;if(!is_int($i)||$i<0||$i>count($this->plan))throw new \RuntimeException('Invalid deletion progress');
        return ['status'=>$r['status'],'completed'=>$i,'total'=>count($this->plan),'next'=>$this->plan[$i]['name']??null];
    }
    public function status(array $input):array{return $this->report($this->store->status($this->scope($input,'orchestration_status')));}
    public function runNext(array $input):array
    {
        $c=$this->scope($input,'orchestration_run');$context=$input['context']??null;
        if(($this->canRun)($c+['context'=>$context])!==true)return ['status'=>'held'];
        $token=bin2hex(random_bytes(32));$r=$this->store->claim($c+['token'=>$token,'leaseSeconds'=>$this->leaseSeconds]);
        if($r['status']!=='claimed')return $this->report($r);
        $step=$this->plan[$r['stepIndex']]??null;if(!$step)throw new \RuntimeException('Invalid claimed deletion step');
        $execution=$c+['context'=>$context,'step'=>$step['name'],'leaseToken'=>$token,'attempt'=>$r['attempts'],'idempotencyKey'=>self::digest([$this->applicationId,$c['subjectId'],$c['requestId'],$this->planHash,$step['name']])];
        $done=false;$failed=false;
        try{if(($this->canRun)($c+['context'=>$context])===true)$done=($step['run'])($execution)===true;}catch(\Throwable){$failed=true;}
        $saved=$this->store->settle($c+['token'=>$token,'stepIndex'=>$r['stepIndex'],'done'=>$done,'delaySeconds'=>$done?0:($failed?30:5)]);
        if(!$saved)return ['status'=>'lease_lost'];
        $out=$this->report($saved);$out['status']=$done?($saved['stepIndex']===count($this->plan)?'complete':'advanced'):($failed?'retry':'pending');return $out;
    }
    public function canErase(array $input):bool
    {
        $c=$this->scope($input,'orchestration_finalize');$context=$input['context']??null;
        if(($this->canFinalize)($c+['context'=>$context])!==true)return false;
        $r=$this->store->status($c);if(!$r||$r['status']!=='complete'||$r['stepIndex']!==count($this->plan))return false;
        foreach($this->plan as $step)if(($step['verify'])($c+['context'=>$context,'step'=>$step['name']])!==true)return false;
        return ($this->canFinalize)($c+['context'=>$context])===true;
    }
}
