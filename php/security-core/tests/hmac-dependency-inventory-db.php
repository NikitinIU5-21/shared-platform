<?php
declare(strict_types=1);
foreach(['KeyLifecycle','PdoHmacDependencyInventory'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\PdoHmacDependencyInventory;
function hmacCheck(bool $ok):void{if(!$ok)throw new RuntimeException('HMAC inventory assertion failed');}
foreach(['MYSQL','PG'] as $prefix){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $app=bin2hex(random_bytes(16));$old=str_repeat(chr(7),32);$next=str_repeat(chr(8),32);
    $c=['applicationId'=>$app,'environment'=>'test','purpose'=>'hmac','fenceId'=>'test','keyId'=>'old'];
    $tag=fn($key,$marker,...$extra)=>hash_hmac('sha256',implode("\0",[$marker,$app,...$extra]),$key);
    $allow=true;$inv=new PdoHmacDependencyInventory($pdo,fn($s)=>$s['applicationId']===$app,function()use(&$allow){return $allow;},fn($s)=>$s['keyId']==='old'?$old:$next);
    $tables=['shared_auth_contact_lookup_campaigns','shared_bot_lookup_rotations','shared_notification_owner_rotations','shared_notification_idempotency_keys','shared_notification_rate_keys'];
    try{
        hmacCheck($inv->inspect($c+['domain'=>'rate'])['status']==='unregistered');
        $pdo->prepare("INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag,active_index,consolidation_state) VALUES(?,?,?,'target','done')")->execute([$app,$tag($old,'contact-lookup-staging-v1'),$tag($next,'contact-lookup-staging-v1')]);
        foreach(['telegram','max'] as $channel)$pdo->prepare("INSERT INTO shared_bot_lookup_rotations(application_id,channel,bot_id,source_tag,target_tag,state,phase,total) VALUES(?,?,'1',?,?,'done','complete',0)")->execute([$app,$channel,$tag($old,'bot-lookup-rotation-v1',$channel,'1'),$tag($next,'bot-lookup-rotation-v1',$channel,'1')]);
        $pdo->prepare("INSERT INTO shared_notification_owner_rotations(application_id,source_tag,target_tag,state) VALUES(?,?,?,'done')")->execute([$app,$tag($old,'notification-owner-key-v1'),$tag($next,'notification-owner-key-v1')]);
        $pdo->prepare("INSERT INTO shared_notification_idempotency_keys(application_id,active_tag,previous_tag) VALUES(?,?,?)")->execute([$app,$tag($next,'notification-idempotency-key-v1'),$tag($old,'notification-idempotency-key-v1')]);
        $pdo->prepare("INSERT INTO shared_notification_rate_keys(application_id,active_tag) VALUES(?,?)")->execute([$app,$tag($next,'notification-rate-key-v1')]);
        foreach(['contact','telegram','max','owner','idempotency','rate'] as $domain){
            $scope=$c+['domain'=>$domain]+(in_array($domain,['telegram','max'],true)?['botId'=>'1']:[]);
            $a=$inv->inspect($scope);$b=$inv->inspect(array_replace($scope,['keyId'=>'new']));
            hmacCheck($a['status']===($domain==='idempotency'?'dependent':($domain==='rate'?'not_recorded':'historical'))&&$b['status']==='active'&&!$a['retirementAuthorized']);
        }
        $pdo->prepare("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='running' WHERE application_id=?")->execute([$app]);
        hmacCheck($inv->inspect($c+['domain'=>'contact'])['status']==='dependent');
        hmacCheck($inv->inspect($c+['domain'=>'telegram','botId'=>'2'])['status']==='unregistered');
        $allow=false;try{$inv->inspect($c+['domain'=>'rate']);throw new LogicException('Expected denial');}catch(RuntimeException $e){hmacCheck($e->getMessage()==='HMAC inventory denied');}
    }finally{foreach($tables as $t)$pdo->prepare("DELETE FROM $t WHERE application_id=?")->execute([$app]);}
}
