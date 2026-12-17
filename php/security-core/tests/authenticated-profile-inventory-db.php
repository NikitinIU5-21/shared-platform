<?php
declare(strict_types=1);
foreach(['Envelope','KeyProvider','PdoAuthenticatedProfileInventory','PdoPagedSqlInventory'] as $name)require __DIR__.'/../src/'.$name.'.php';
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\PdoAuthenticatedProfileInventory;
use SharedPlatform\Security\PdoPagedSqlInventory;
function authInvCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Authenticated inventory assertion failed');}
foreach(['MYSQL','PG'] as $prefix){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $pdo=new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $app=bin2hex(random_bytes(16));$other=bin2hex(random_bytes(16));$contact='12345678-1234-4234-8234-'.bin2hex(random_bytes(6));
    $keys=['old'=>str_repeat('a',32),'new'=>str_repeat('b',32)];
    $seal=fn($applicationId,$ownerId,$objectId,$keyId)=>json_encode(Envelope::encrypt('{}',$keys[$keyId],$keyId,compact('applicationId','ownerId','objectId')),JSON_THROW_ON_ERROR);
    $maintain=true;$inv=new PdoAuthenticatedProfileInventory($pdo,new KeyProvider('new',fn($id)=>$keys[$id]??null),fn($s)=>$s['applicationId']===$app,function()use(&$maintain){return $maintain;});
    try{
        $account=$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'disabled',0,0)");
        $profile=$pdo->prepare('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES(?,?,1,?,0)');
        foreach([[$app,'a','old','a'],[$app,'b','new','b'],[$app,'c','new','wrong'],[$other,'a','old','a']] as [$a,$s,$k,$owner]){
            $account->execute([$a,$s]);$profile->execute([$a,$s,$seal($a,$owner,'profile',$k)]);
        }
        $pdo->prepare("INSERT INTO shared_auth_contacts(application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,created_at,updated_at) VALUES(?,?,'a','email',?,?,0,0)")->execute([$app,$contact,str_repeat('a',64),$seal($app,'a',$contact,'old')]);
        $paged=new PdoPagedSqlInventory($pdo,new KeyProvider('new',fn($id)=>$keys[$id]??null),fn($s)=>$s['applicationId']===$app,function()use(&$maintain){return $maintain;});
        $after=null;$total=0;$unknown=0;
        for($i=0;$i<4;$i++){$p=$paged->page($app,'old','profiles',$after,1);$total+=$p['counts']['total'];$unknown+=$p['counts']['unknown'];$after=$p['nextAfter'];if($p['done'])break;}
        authInvCheck($total===3&&$unknown===1&&$after===null);
        authInvCheck($paged->page($app,'old','contacts')['counts']['matches']===1);
        $expected=['coverage'=>'partial','complete'=>false,'counts'=>[['source'=>'profiles','total'=>3,'verified'=>2,'matches'=>1,'unknown'=>1],['source'=>'contacts','total'=>1,'verified'=>1,'matches'=>1,'unknown'=>0]],'retirementAuthorized'=>false];
        authInvCheck($inv->inspect($app,'old')===$expected);
        authInvCheck($inv->inspect($app,'old',null,2)===['coverage'=>'partial','complete'=>false,'reason'=>'limit_exceeded','retirementAuthorized'=>false]);
        $pdo->prepare("DELETE FROM shared_auth_profiles WHERE application_id=? AND subject_id='c'")->execute([$app]);
        $good=$inv->inspect($app,'absent');authInvCheck($good['complete']&&!$good['retirementAuthorized']&&$good['counts'][0]['matches']===0);
        $maintain=false;try{$inv->inspect($app,'old');throw new LogicException('Expected denial');}catch(RuntimeException $e){authInvCheck($e->getMessage()==='Authenticated inventory denied');}
    }finally{$pdo->prepare('DELETE FROM shared_auth_accounts WHERE application_id IN (?,?)')->execute([$app,$other]);}
}
