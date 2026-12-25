<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/Transports.php';
use SharedPlatform\Notification\Transports;
function transportCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Transport test failed');}
$clients=[];
$factory=static function()use(&$clients){
    $m=new #[AllowDynamicProperties] class {
        public function isSMTP():void{}
        public function isHTML(bool $v):void{$this->html=$v;}
        public function setFrom(string $v):bool{$this->from=$v;return true;}
        public function addAddress(string $v):bool{$this->to=$v;return true;}
        public function send():bool{return true;}
    };
    $clients[]=$m;return $m;
};
$send=Transports::smtp($factory,'smtp.example.test','synthetic','synthetic','app@example.test',587);
$m=['channel'=>'email','destination'=>'test@example.test','subject'=>'Test','body'=>'Code 012345','kind'=>'contact_verification'];
transportCheck($send($m));$c=$clients[0];
transportCheck($c->SMTPSecure==='tls'&&$c->SMTPOptions['ssl']['verify_peer']&&$c->SMTPDebug===0&&$c->html===false&&$c->to===$m['destination']);
transportCheck(!$send(array_replace($m,['destination'=>'test@example.test,other@example.test'])));
transportCheck(!$send(array_replace($m,['subject'=>"bad\nheader"]))&&count($clients)===1);
$calls=[];
$token='123:'.str_repeat('a',32);
$telegram=Transports::telegram($token,5000,static function($url,$json,$timeout)use(&$calls){
    $calls[]=json_decode($json,true,16,JSON_THROW_ON_ERROR);
    return ['ok'=>true,'result'=>['message_id'=>1,'chat'=>['id'=>12345,'type'=>'private']]];
});
$m=['channel'=>'telegram','destination'=>'12345','subject'=>'Reminder','body'=>'Practice tomorrow','kind'=>'reminder'];
transportCheck($telegram($m));
transportCheck($calls[0]['chat_id']===12345&&$calls[0]['protect_content']&&$calls[0]['link_preview_options']['is_disabled']&&!isset($calls[0]['parse_mode'],$calls[0]['allow_paid_broadcast']));
foreach(['@user','-123',"123\n",'9007199254740991'] as $bad)transportCheck(!$telegram(array_replace($m,['destination'=>$bad])));
transportCheck(!$telegram(array_replace($m,['kind'=>'contact_verification']))&&count($calls)===1);
$fail=Transports::telegram($token,5000,static fn()=>['ok'=>false]);transportCheck(!$fail($m));
$mismatch=Transports::telegram($token,5000,static fn()=>['ok'=>true,'result'=>['message_id'=>1,'chat'=>['id'=>9,'type'=>'private']]]);transportCheck(!$mismatch($m));
echo "Notification transport tests passed\n";

$requests=[];
$request=Transports::telegramContactRequest($token,5000,static function($url,$json,$timeout)use(&$requests){
    $requests[]=json_decode($json,true,16,JSON_THROW_ON_ERROR);
    return ['ok'=>true,'result'=>['message_id'=>1,'chat'=>['id'=>12345,'type'=>'private']]];
});
transportCheck($request('12345'));
transportCheck($requests[0]['reply_markup']['keyboard'][0][0]['request_contact']===true);
transportCheck($requests[0]['protect_content']===true&&!isset($requests[0]['allow_paid_broadcast']));
foreach(['-123','@user','9007199254740991'] as $bad)transportCheck(!$request($bad));
transportCheck(count($requests)===1);
$fail=Transports::telegramContactRequest($token,5000,static fn()=>['ok'=>false]);transportCheck(!$fail('12345'));
$wrong=Transports::telegramContactRequest($token,5000,static fn()=>['ok'=>true,'result'=>['message_id'=>1,'chat'=>['id'=>9,'type'=>'private']]]);transportCheck(!$wrong('12345'));
echo "Telegram contact request transport tests passed\n";
