<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once __DIR__.'/../src/ExternalIdentityStore.php';
require_once __DIR__.'/../src/ExternalIdentityService.php';
use SharedPlatform\Auth\ExternalIdentityStore;
use SharedPlatform\Auth\ExternalIdentityService;
function extCheck(bool $ok):void{if(!$ok)throw new RuntimeException('External identity test failed');}
$accounts=['user-1'=>['status'=>'active','password'=>true],'user-2'=>['status'=>'active','password'=>false],'disabled'=>['status'=>'disabled','password'=>true]];
$links=[];
$key=static fn($app,$provider,$subject)=>json_encode([$app,$provider,$subject],JSON_THROW_ON_ERROR);
$store=new class($accounts,$links,$key) implements ExternalIdentityStore {
    public function __construct(private array &$accounts,private array &$links,private \Closure $key){}
    public function find(string $app,string $provider,string $providerSubject):?array {
        $r=$this->links[($this->key)($app,$provider,$providerSubject)]??null;
        if($r===null)return null;
        return ['applicationId'=>$app,'provider'=>$provider,'providerSubject'=>$providerSubject,
            'subjectId'=>$r['subjectId'],'accountStatus'=>$this->accounts[$r['subjectId']]['status']??null];
    }
    public function link(array $r):bool {
        if(($this->accounts[$r['subjectId']]['status']??null)!=='active')return false;
        $k=($this->key)($r['applicationId'],$r['provider'],$r['providerSubject']);
        if(isset($this->links[$k]))return $this->links[$k]['subjectId']===$r['subjectId'];
        foreach($this->links as $x)if($x['applicationId']===$r['applicationId']&&$x['provider']===$r['provider']&&$x['subjectId']===$r['subjectId'])return false;
        $this->links[$k]=$r;return true;
    }
    public function unlink(array $r):bool {
        $k=($this->key)($r['applicationId'],$r['provider'],$r['providerSubject']);$x=$this->links[$k]??null;
        if($x===null||$x['subjectId']!==$r['subjectId']||($this->accounts[$r['subjectId']]['status']??null)!=='active')return false;
        $others=0;foreach($this->links as $otherKey=>$other)if($otherKey!==$k&&$other['applicationId']===$r['applicationId']&&$other['subjectId']===$r['subjectId'])$others++;
        if(!($this->accounts[$r['subjectId']]['password']??false)&&$others===0)return false;
        unset($this->links[$k]);return true;
    }
};
$service=new ExternalIdentityService($store,'app',['yandex','vk','google','apple']);
$good=['authenticatedSubjectId'=>'user-1','sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true];
extCheck($service->link('yandex','psuid-1',array_replace($good,['confirmed'=>false]))===['linked'=>false]);
extCheck($service->link('yandex','psuid-1',$good)===['linked'=>true]);
extCheck($service->resolve('yandex','psuid-1')===['subjectId'=>'user-1']);
extCheck($service->resolve('Yandex','psuid-1')===null&&$service->resolve('unknown','psuid-1')===null);
extCheck($service->link('vk','123',$good)===['linked'=>true]);
extCheck($service->link('vk','123',array_replace($good,['authenticatedSubjectId'=>'user-2']))===['linked'=>false]);
extCheck($service->link('vk','456',$good)===['linked'=>false]);
extCheck($service->resolve('vk','123')===['subjectId'=>'user-1']);
extCheck($service->link('google','sub-1',array_replace($good,['authenticatedSubjectId'=>'disabled']))===['linked'=>false]);
$second=['authenticatedSubjectId'=>'user-2','sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true];
extCheck($service->link('vk','only-provider',$second)===['linked'=>true]);
extCheck($service->unlink('vk','only-provider',$second)===['unlinked'=>false]);
extCheck($service->link('yandex','second-provider',$second)===['linked'=>true]);
extCheck($service->unlink('vk','only-provider',array_replace($second,['reauthenticated'=>false]))===['unlinked'=>false]);
extCheck($service->unlink('vk','only-provider',$second)===['unlinked'=>true]);
extCheck($service->resolve('vk','only-provider')===null);
extCheck($service->link('apple','apple-sub',$good)===['linked'=>true]);
extCheck($service->unlink('apple','apple-sub',$good)===['unlinked'=>true]);
echo "External identity tests passed\n";
