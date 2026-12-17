<?php
declare(strict_types=1);
foreach(['KeyLifecycle','KeyDependencyReview'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\KeyDependencyReview;
function reviewCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Dependency review test failed');}
$input=['applicationId'=>'app','environment'=>'test','purpose'=>'media','keyId'=>'old','fenceId'=>'f','sqlCampaignId'=>str_repeat('a',64),'mediaCampaignId'=>str_repeat('b',64)];
$envelope=['coverage'=>'shared-envelope-only','sharedEnvelopeChecksClear'=>true,'blockers'=>[],'retirementAuthorized'=>false];
$counts=['contact'=>['shadow'=>0],'telegram'=>[],'max'=>[],'owner'=>['mapping'=>0],'idempotency'=>['candidateJobs'=>0,'untaggedJobs'=>0],'rate'=>['pendingJobs'=>0,'rateBuckets'=>0]];
$hmac=fn($domain,$status='historical')=>['coverage'=>'hmac-metadata-only','domain'=>$domain,'status'=>$status,'counts'=>$counts[$domain],'retirementAuthorized'=>false];
$seen=[];
$inspect=new KeyDependencyReview(fn()=>$envelope,fn()=>['complete'=>true,'telegram'=>['2','1'],'max'=>[]],function($s)use(&$seen,$hmac,$input){
    reviewCheck($s['keyId']===$input['keyId']&&$s['fenceId']===$input['fenceId']);$seen[]=[$s['domain'],$s['botId']];
    return $hmac($s['domain'],match($s['domain']){'owner'=>'active','idempotency'=>'dependent','rate'=>'not_recorded',default=>'historical'});
},fn()=>true,fn()=>true);
$r=$inspect->inspect($input);
reviewCheck($seen===[['contact',null],['telegram','1'],['telegram','2'],['owner',null],['idempotency',null],['rate',null]]);
reviewCheck($r['botRosterConfirmed']&&count($r['hmac'])===6&&$r['hmac'][1]['counts']['historical']===2&&$r['hmac'][2]['scopes']===0);
reviewCheck($r['blockers']===['hmacActive','hmacDependent','hmacUnconfirmed']&&!$r['retirementAuthorized']&&in_array('realBackupRecovery',$r['remainingChecks'],true));
reviewCheck(!str_contains(json_encode($r,JSON_THROW_ON_ERROR),'botId'));
$bad=new KeyDependencyReview(fn()=>array_replace($envelope,['blockers'=>['secret']]),fn()=>['complete'=>true,'telegram'=>['1','1'],'max'=>[]],fn($s)=>match($s['domain']){'owner'=>$hmac('contact'),'rate'=>throw new RuntimeException('secret'),default=>$hmac($s['domain'],'unregistered')},fn()=>true,fn()=>true);
$r=$bad->inspect($input);
reviewCheck($r['envelope']===null&&!$r['botRosterConfirmed']);
foreach(['envelopeEvidenceUnavailable','botRosterUnconfirmed','hmacEvidenceUnavailable','hmacUnconfirmed'] as $b)reviewCheck(in_array($b,$r['blockers'],true));
reviewCheck(!str_contains(json_encode($r,JSON_THROW_ON_ERROR),'secret'));
$allow=true;$interrupted=new KeyDependencyReview(function()use(&$allow,$envelope){$allow=false;return $envelope;},fn()=>throw new LogicException('must not run'),fn()=>[],fn()=>true,function()use(&$allow){return $allow;});
try{$interrupted->inspect($input);throw new LogicException('Expected denial');}catch(RuntimeException $e){reviewCheck($e->getMessage()==='Dependency review denied');}
