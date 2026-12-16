<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/TelegramLinkStore.php';
require __DIR__.'/../src/TelegramLink.php';
use SharedPlatform\Notification\TelegramLink;
use SharedPlatform\Notification\TelegramLinkStore;
function linkCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Telegram link test failed');}
$store=new class implements TelegramLinkStore{
    public int $now=1000;
    public ?array $row=null;
    public ?string $binding=null;
    public function begin(array $c):?array{$this->row=$c+['expiresAt'=>$this->now+$c['ttlSeconds'],'tries'=>5];return ['expiresAt'=>$this->row['expiresAt']];}
    public function claim(array $c):bool{
        $r=$this->row;if(!$r||$r['expiresAt']<=$this->now||isset($r['codeDigest']))return false;
        foreach(['applicationId','botId','attemptId']as $k)if($r[$k]!==$c[$k])return false;
        $this->row=array_replace($r,$c);return true;
    }
    public function confirm(array $c):bool{
        $r=$this->row;if(!$r||$r['expiresAt']<=$this->now||$r['tries']<=0||!isset($r['codeDigest']))return false;
        foreach(['applicationId','botId','attemptId','subjectId','sessionDigest']as $k)if($r[$k]!==$c[$k])return false;
        $this->row['tries']--;if(!hash_equals($r['codeDigest'],$c['codeDigest']))return false;
        $this->binding=$r['chatId'];$this->row=null;return true;
    }
};
$secret=str_repeat('x',32);$svc=new TelegramLink($store,'demo','DemoBot',123,$secret,str_repeat('k',32));
$ctx=['subjectId'=>'user','sessionBinding'=>str_repeat('a',64),'sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true];
linkCheck(!$svc->begin(array_replace($ctx,['reauthenticated'=>false]))['issued']);
$issued=$svc->begin($ctx);parse_str(parse_url($issued['url'],PHP_URL_QUERY),$query);$token=$query['start'];
linkCheck(strlen($token)===64&&$token!==$issued['attemptId']&&!str_contains(json_encode($store->row),$token));
$update=['message'=>['chat'=>['id'=>12345,'type'=>'private'],'from'=>['id'=>12345,'is_bot'=>false],'text'=>'/start '.$token]];
linkCheck(!$svc->claim($update,str_repeat('z',32))['claimed']);
$group=$update;$group['message']['chat']['type']='group';linkCheck(!$svc->claim($group,$secret)['claimed']);
$claimed=$svc->claim($update,$secret);linkCheck($claimed['claimed']&&preg_match('/\A[0-9]{6}\z/D',$claimed['code'])===1&&$store->binding===null);
linkCheck(!$svc->claim($update,$secret)['claimed']);
$proof=['attemptId'=>$issued['attemptId'],'code'=>$claimed['code']];
linkCheck(!$svc->confirm($proof,array_replace($ctx,['sessionBinding'=>str_repeat('b',64)]))['linked']);
linkCheck(!$svc->confirm($proof,array_replace($ctx,['subjectId'=>'other']))['linked']);
linkCheck(!$svc->confirm($proof,array_replace($ctx,['confirmed'=>false]))['linked']);
linkCheck($svc->confirm($proof,$ctx)['linked']&&$store->binding==='12345');
linkCheck(!$svc->confirm($proof,$ctx)['linked']);
$next=$svc->begin($ctx);parse_str(parse_url($next['url'],PHP_URL_QUERY),$query);$store->now+=600;$update['message']['text']='/start '.$query['start'];
linkCheck(!$svc->claim($update,$secret)['claimed']);
echo "Telegram link tests passed\n";
