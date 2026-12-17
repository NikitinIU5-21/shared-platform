<?php
declare(strict_types=1);
foreach(['Envelope','KeyProvider','PdoAuthenticatedServiceInventory','PdoPagedSqlInventory'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\PdoAuthenticatedServiceInventory;
use SharedPlatform\Security\PdoPagedSqlInventory;
function serviceCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Authenticated service inventory assertion failed');}
foreach(['MYSQL','PG'] as $prefix){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $app=bin2hex(random_bytes(16));$other=bin2hex(random_bytes(16));$owner='owner';$id=str_repeat('a',64);
    $keys=['old'=>str_repeat('a',32),'new'=>str_repeat('b',32)];
    $seal=fn($ownerId,$objectId,$keyId='old')=>json_encode(Envelope::encrypt('fixture',$keys[$keyId],$keyId,['applicationId'=>$app,'ownerId'=>$ownerId,'objectId'=>$objectId]),JSON_THROW_ON_ERROR);
    $maintain=true;$inv=new PdoAuthenticatedServiceInventory($pdo,new KeyProvider('new',fn($k)=>$keys[$k]??null),fn($s)=>$s['applicationId']===$app,function()use(&$maintain){return $maintain;});
    try{
        $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES(?,?,0,0)")->execute([$app,$owner]);
        $queue=$pdo->prepare("INSERT INTO shared_notification_jobs(application_id,job_id,idempotency_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,max_attempts,available_at_ms,created_at_ms,updated_at_ms) VALUES(?,?,?,'email','system',?,0,?,'failed',1,0,0,0)");
        $queue->execute([$app,$id,$id,$id,$seal('notification-queue',$id)]);
        $queue->execute([$other,$id,$id,$id,$seal('notification-queue',$id)]);
        foreach([['telegram','chat_digest','chat_envelope'],['max','user_digest','user_envelope']] as [$kind,$digest,$field]){
            $pdo->prepare("INSERT INTO shared_{$kind}_bindings(application_id,bot_id,subject_id,attempt_id,$digest,$field,linked_at) VALUES(?,'1',?,?,?,?,0)")->execute([$app,$owner,$id,$id,$seal($owner,$kind.':1:'.$id)]);
            $pdo->prepare("INSERT INTO shared_{$kind}_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left,$digest,$field,code_digest) VALUES(?,'1',?,?,?,0,600,0,1,1,?,?,?)")->execute([$app,$owner,$id,$id,$id,$seal($owner,$kind.':1:'.$id),$id]);
        }
        $pdo->prepare("INSERT INTO shared_export_archives(application_id,subject_id,archive_id,envelope,size_bytes,created_at,expires_at) VALUES(?,?,?,?,1024,0,60)")->execute([$app,$owner,$id,$seal($owner,'export:'.$id)]);
        $pdo->prepare("INSERT INTO shared_stream_exports(application_id,subject_id,archive_id,state,chunk_count,size_bytes,seal,created_at,expires_at) VALUES(?,?,?,'ready',1,1,?,0,60)")->execute([$app,$owner,$id,$seal($owner,'stream-export:'.$id.':seal')]);
        $pdo->prepare("INSERT INTO shared_stream_export_chunks(application_id,archive_id,chunk_index,size_bytes,envelope) VALUES(?,?,0,1,?)")->execute([$app,$id,$seal($owner,'stream-export:'.$id.':chunk:0')]);
        $paged=new PdoPagedSqlInventory($pdo,new KeyProvider('new',fn($k)=>$keys[$k]??null),fn($s)=>$s['applicationId']===$app,function()use(&$maintain){return $maintain;});
        foreach(array_slice(PdoPagedSqlInventory::sources(),2) as $source){
            $first=$paged->page($app,'old',$source,null,1);
            serviceCheck(!$first['done']&&$first['counts']['matches']===1);
            $last=$paged->page($app,'old',$source,$first['nextAfter'],1);
            serviceCheck($last['done']&&$last['counts']['total']===0);
        }
        $good=$inv->inspect($app,'old');serviceCheck($good['complete']&&count($good['counts'])===8&&!$good['retirementAuthorized']);
        foreach($good['counts'] as $c)serviceCheck($c['total']===1&&$c['verified']===1&&$c['matches']===1&&$c['unknown']===0);
        $pdo->prepare('UPDATE shared_max_attempts SET user_envelope=? WHERE application_id=?')->execute([$seal($owner,'wrong','new'),$app]);
        $bad=$inv->inspect($app,'old');serviceCheck(!$bad['complete']&&$bad['counts'][4]===['source'=>'maxAttempts','total'=>1,'verified'=>0,'matches'=>0,'unknown'=>1]);
        $id2=str_repeat('b',64);$queue->execute([$app,$id2,$id2,$id2,$seal('notification-queue',$id2)]);
        $p1=$paged->page($app,'old','notificationJobs',null,1);
        $p2=$paged->page($app,'old','notificationJobs',$p1['nextAfter'],1);
        serviceCheck($p2['counts']['matches']===1&&$p1['nextAfter']!==$p2['nextAfter']);
        serviceCheck($inv->inspect($app,'old',null,1)===['coverage'=>'partial','complete'=>false,'reason'=>'limit_exceeded','retirementAuthorized'=>false]);
        $maintain=false;try{$inv->inspect($app,'old');throw new LogicException('Expected denial');}catch(RuntimeException $e){serviceCheck($e->getMessage()==='Authenticated inventory denied');}
    }finally{$pdo->prepare('DELETE FROM shared_notification_jobs WHERE application_id IN (?,?)')->execute([$app,$other]);$pdo->prepare('DELETE FROM shared_auth_accounts WHERE application_id=?')->execute([$app]);}
}
