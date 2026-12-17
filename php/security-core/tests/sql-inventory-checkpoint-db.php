<?php
declare(strict_types=1);
foreach(['Envelope','KeyProvider','PdoPagedSqlInventory','SqlInventoryCampaign','PdoSqlInventoryCheckpoint'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\PdoPagedSqlInventory;
use SharedPlatform\Security\SqlInventoryCampaign;
use SharedPlatform\Security\PdoSqlInventoryCheckpoint;
function sqlInvCheck(bool $ok):void{if(!$ok)throw new RuntimeException('SQL inventory checkpoint assertion failed');}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo->exec(str_replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS',file_get_contents(__DIR__.'/../../../database/'.$dialect.'/028_sql_inventory_checkpoints.sql')));
    $c=['applicationId'=>'sql-inv-'.bin2hex(random_bytes(8)),'campaignId'=>bin2hex(random_bytes(32)),'keyId'=>'old','fenceId'=>'test-fence','limit'=>1];$key=str_repeat('k',32);
    try{
        foreach(['a','b'] as $subject){
            $pdo->prepare('INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES(?,?,0,0)')->execute([$c['applicationId'],$subject]);
            $env=Envelope::encrypt('{}',$key,'old',['applicationId'=>$c['applicationId'],'ownerId'=>$subject==='a'?'a':'wrong','objectId'=>'profile']);
            $pdo->prepare('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES(?,?,1,?,0)')->execute([$c['applicationId'],$subject,json_encode($env,JSON_THROW_ON_ERROR)]);
        }
        $store=new PdoSqlInventoryCheckpoint($pdo);$allowed=true;
        $authorize=fn($s)=>$s['applicationId']===$c['applicationId'];$gate=function()use(&$allowed){return $allowed;};
        $pager=new PdoPagedSqlInventory($pdo,new KeyProvider('old',fn()=>$key),$authorize,$gate);
        $page=fn($s)=>$pager->page($s['applicationId'],$s['keyId'],$s['source'],$s['after'],$s['limit'],$s['actor']);
        $factory=fn()=>new SqlInventoryCampaign($store,$page,$authorize,$gate);
        $first=$factory()->step($c);sqlInvCheck($first['counts'][0]['matches']===1&&$first['source']==='profiles');
        $stale=$store->read($c);sqlInvCheck($stale['progress']['after']===['a']);
        $second=$factory()->step($c);sqlInvCheck($second['counts'][0]['total']===2&&$second['counts'][0]['unknown']===1);
        sqlInvCheck(!$store->advance($c,$stale['revision'],SqlInventoryCampaign::initial()));
        for($i=0;$i<10;$i++)$final=$factory()->step($c);
        sqlInvCheck($final['phase']==='complete'&&!$final['complete']&&!$final['retirementAuthorized']&&$final['counts'][0]['total']===2);
        sqlInvCheck(!$factory()->step($c)['advanced']);
        foreach(['keyId','fenceId'] as $field){
            try{$factory()->step(array_replace($c,[$field=>'different']));throw new LogicException('Expected scope mismatch');}catch(RuntimeException $e){sqlInvCheck($e->getMessage()==='SQL inventory checkpoint scope mismatch');}
        }
        $allowed=false;try{$factory()->step($c);throw new LogicException('Expected denial');}catch(RuntimeException $e){sqlInvCheck($e->getMessage()==='SQL inventory campaign denied');}
    }finally{
        $pdo->prepare('DELETE FROM shared_sql_inventory_checkpoints WHERE application_id=?')->execute([$c['applicationId']]);
        $pdo->prepare('DELETE FROM shared_auth_accounts WHERE application_id=?')->execute([$c['applicationId']]);
    }
}
