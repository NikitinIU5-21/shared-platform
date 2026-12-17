<?php
declare(strict_types=1);
require __DIR__.'/../src/MediaInventoryCampaign.php';
require __DIR__.'/../src/PdoInventoryCheckpoint.php';
use SharedPlatform\Media\MediaInventoryCampaign;
use SharedPlatform\Media\PdoInventoryCheckpoint;
function invCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Inventory checkpoint test failed');}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo->exec(str_replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS',file_get_contents(__DIR__.'/../../../database/'.$dialect.'/026_media_inventory_checkpoints.sql')));
    try{
        $store=new PdoInventoryCheckpoint($pdo);
        $c=['applicationId'=>'inventory-app','campaignId'=>bin2hex(random_bytes(32)),'keyId'=>'old','fenceId'=>'fence-1','limit'=>1];
        $cursor='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
        $counts=['metadata'=>1,'matched'=>1,'missing'=>0,'verified'=>1,'pending'=>0,'failed'=>0,'usesKey'=>1];
        $allowed=true;
        $page=fn($s)=>['counts'=>$counts,'done'=>$s['after']!==null,'nextAfter'=>$s['after']===null?$cursor:null];
        $fs=fn()=>['counts'=>['files'=>3,'temporary'=>0,'unexpected'=>0]];
        $gate=function()use(&$allowed){return $allowed;};
        $factory=fn()=>new MediaInventoryCampaign($store,$page,$fs,fn()=>true,$gate);
        invCheck($factory()->step($c)['counts']['metadata']===1);
        $stale=$store->read($c);invCheck($stale['progress']['after']===$cursor);
        $second=$factory()->step($c);invCheck($second['phase']==='filesystem'&&$second['counts']['metadata']===2);
        invCheck(!$store->advance($c,$stale['revision'],MediaInventoryCampaign::initial()));
        $final=$factory()->step($c);invCheck($final['orphan']===1&&!$final['clean']&&!$final['retirementAuthorized']);
        invCheck(!$factory()->step($c)['advanced']);
        try{$factory()->step(array_replace($c,['fenceId'=>'new-fence']));throw new LogicException('Expected scope rejection');}catch(RuntimeException $e){invCheck($e->getMessage()==='Inventory checkpoint scope mismatch');}
        $allowed=false;try{$factory()->step($c);throw new LogicException('Expected denial');}catch(RuntimeException $e){invCheck($e->getMessage()==='Inventory campaign denied');}
    }finally{if(isset($c))$pdo->prepare('DELETE FROM shared_media_inventory_checkpoints WHERE application_id=? AND campaign_id=?')->execute([$c['applicationId'],$c['campaignId']]);}
}
