<?php
declare(strict_types=1);
require __DIR__.'/../../../vendor/autoload.php';
use SharedPlatform\Auth\TelegramContactProof as Proof;
function check(bool $ok,string $label):void {if(!$ok)throw new RuntimeException($label);echo "OK $label\n";}
$u=['message'=>['chat'=>['type'=>'private','id'=>12345],'from'=>['id'=>12345,'is_bot'=>false],'contact'=>['user_id'=>12345,'phone_number'=>'79991234567']]];
check(Proof::matches($u,'+79991234567','12345'),'own contact');
check(!Proof::matches($u,'+79991234568','12345'),'wrong phone');
check(!Proof::matches($u,'+79991234567','12346'),'wrong chat binding');
$v=$u;$v['message']['contact']['user_id']=12346;
check(!Proof::matches($v,'+79991234567','12345'),'other contact');
$v=$u;unset($v['message']['contact']['user_id']);
check(!Proof::matches($v,'+79991234567','12345'),'missing contact owner');
$v=$u;$v['message']['forward_origin']=['type'=>'user'];
check(!Proof::matches($v,'+79991234567','12345'),'forwarded contact');
$v=$u;$v['message']['chat']['type']='group';
check(!Proof::matches($v,'+79991234567','12345'),'group rejected');
$key=str_repeat('a',32);
check(Proof::webhookAuthenticated($key,$key),'valid webhook');
check(!Proof::webhookAuthenticated($key,str_repeat('b',32)),'invalid webhook');
check(!Proof::webhookAuthenticated('short','short'),'weak webhook secret');
