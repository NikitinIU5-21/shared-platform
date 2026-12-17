<?php
declare(strict_types=1);
foreach(['KeyLifecycle','PdoPagedSqlInventory','CombinedKeyInventory'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\CombinedKeyInventory;
use SharedPlatform\Security\PdoPagedSqlInventory;
function combinedCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Combined inventory test failed');}
function fixture():array{
    $sources=PdoPagedSqlInventory::sources();
    return [
        'metadata'=>['coverage'=>'partial','authenticated'=>false,'counts'=>array_map(fn($s)=>['source'=>$s,'total'=>$s==='mediaPending'?'0':'1','matches'=>'0','unknown'=>'0'],[...$sources,'mediaCurrent','mediaPending'])],
        'sql'=>['coverage'=>'partial','phase'=>'complete','complete'=>true,'retirementAuthorized'=>false,'counts'=>array_map(fn($s)=>['source'=>$s,'total'=>1,'verified'=>1,'matches'=>0,'unknown'=>0],$sources)],
        'media'=>['phase'=>'complete','retirementAuthorized'=>false,'counts'=>['metadata'=>1,'matched'=>1,'missing'=>0,'verified'=>1,'pending'=>0,'failed'=>0,'usesKey'=>0],'filesystem'=>['files'=>1,'temporary'=>0,'unexpected'=>0],'orphan'=>0,'clean'=>true]
    ];
}
$check=fn($f)=>CombinedKeyInventory::summarize($f['metadata'],$f['sql'],$f['media']);
$f=fixture();combinedCheck($check($f)===['coverage'=>'shared-envelope-only','sharedEnvelopeChecksClear'=>true,'blockers'=>[],'retirementAuthorized'=>false]);
$f=fixture();$f['sql']['counts'][0]['matches']=1;combinedCheck(in_array('sqlCountMismatch',$check($f)['blockers'],true));
$f=fixture();$f['metadata']['counts'][0]['unknown']='1';combinedCheck(in_array('metadataUnknown',$check($f)['blockers'],true));
$f=fixture();$f['media']['counts']['usesKey']=1;combinedCheck(in_array('mediaReferences',$check($f)['blockers'],true)&&in_array('mediaCountMismatch',$check($f)['blockers'],true));
$f=fixture();$f['media']['filesystem']['files']=2;$f['media']['orphan']=1;$f['media']['clean']=false;combinedCheck(in_array('mediaUnclean',$check($f)['blockers'],true));
$f=fixture();$f['sql']['phase']='scanning';combinedCheck(in_array('sqlIncomplete',$check($f)['blockers'],true));
$f=fixture();array_pop($f['metadata']['counts']);combinedCheck(in_array('invalidEvidence',$check($f)['blockers'],true));
$f=fixture();$f['sql']['counts'][0]['unknown']=1;combinedCheck(in_array('invalidEvidence',$check($f)['blockers'],true));
$f=fixture();$allow=true;$seen=0;
$input=['applicationId'=>'app','environment'=>'test','purpose'=>'media','keyId'=>'old','fenceId'=>'f','sqlCampaignId'=>str_repeat('a',64),'mediaCampaignId'=>str_repeat('b',64)];
$inspect=new CombinedKeyInventory(function($s)use($f,$input,&$seen){combinedCheck($s['sqlCampaignId']===$input['sqlCampaignId']);$seen++;return $f['metadata'];},function()use($f,&$seen){$seen++;return $f['sql'];},function()use($f,&$seen){$seen++;return $f['media'];},fn()=>true,function()use(&$allow){return $allow;});
combinedCheck($inspect->inspect($input)['sharedEnvelopeChecksClear']&&$seen===3);
$interrupted=new CombinedKeyInventory(function()use($f,&$allow){$allow=false;return $f['metadata'];},fn()=>throw new LogicException('must not run'),fn()=>$f['media'],fn()=>true,function()use(&$allow){return $allow;});
try{$interrupted->inspect($input);throw new LogicException('Expected denial');}catch(RuntimeException $e){combinedCheck($e->getMessage()==='Combined inventory denied');}
