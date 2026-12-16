<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/NotificationService.php';
use SharedPlatform\Notification\NotificationService;
function notificationCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Notification test failed');}
function notificationReject(callable $fn):void{
    try{$fn();}catch(InvalidArgumentException){return;}
    throw new RuntimeException('Expected validation failure');
}
$sent=[];
$svc=new NotificationService('Demo',['email'=>static function(array $m)use(&$sent):bool{$sent[]=$m;return true;}],'ru',static fn()=>1000);
notificationCheck($svc->deliverContactVerification(['channel'=>'email','destination'=>'test@example.test','code'=>'012345','expiresAt'=>1600]));
notificationCheck(str_contains($sent[0]['body'],'012345')&&$sent[0]['destination']==='test@example.test');
notificationCheck($svc->send(['channel'=>'email','to'=>'test@example.test','kind'=>'password_changed'])===['accepted'=>true]);
foreach(['12345','12345678','12a456'] as $code)notificationReject(fn()=>$svc->deliverContactVerification(['channel'=>'email','destination'=>'test@example.test','code'=>$code,'expiresAt'=>1600]));
notificationReject(fn()=>$svc->deliverContactVerification(['channel'=>'email','destination'=>'test@example.test','code'=>'012345','expiresAt'=>1000]));
notificationCheck(count($sent)===2);
$messages=[];
$router=new NotificationService('Demo',[
    'phone'=>static function(){throw new RuntimeException('private upstream details');},
    'telegram'=>static function(array $m)use(&$messages):bool{$messages[]=$m;return true;},
    'max'=>static function(array $m)use(&$messages):bool{$messages[]=$m;return false;}
],'en');
$data=['title'=>'Reminder','body'=>'Practice tomorrow'];
notificationCheck($router->send(['channel'=>'phone','to'=>'+12025550100','kind'=>'reminder','data'=>$data])===['accepted'=>false,'reason'=>'delivery_failed']);
notificationCheck($router->send(['channel'=>'email','to'=>'test@example.test','kind'=>'system','data'=>$data])===['accepted'=>false,'reason'=>'channel_disabled']);
notificationCheck($router->send(['channel'=>'telegram','to'=>'12345','kind'=>'reminder','data'=>$data])===['accepted'=>true]);
notificationCheck($router->send(['channel'=>'max','to'=>'user-123','kind'=>'system','data'=>$data])===['accepted'=>false,'reason'=>'delivery_failed']);
notificationCheck(count($messages)===2&&$messages[0]['subject']==='Demo: Reminder');
notificationReject(fn()=>$router->send(['channel'=>'telegram','to'=>'@username','kind'=>'system','data'=>$data]));
notificationReject(fn()=>$router->send(['channel'=>'telegram','to'=>'12345','kind'=>'contact_verification','data'=>['code'=>'123456','expiresAt'=>1600]]));
notificationReject(fn()=>$router->send(['channel'=>'max','to'=>'user-123','kind'=>'reminder','data'=>['title'=>"bad\r\nheader",'body'=>'test']]));
notificationCheck(count($messages)===2);
echo "Notification tests passed\n";
