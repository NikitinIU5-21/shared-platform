<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/MaxLinkStore.php';
require __DIR__.'/../src/MaxLink.php';
require __DIR__.'/../src/MaxTransport.php';
use SharedPlatform\Notification\MaxLink;
use SharedPlatform\Notification\MaxLinkStore;
use SharedPlatform\Notification\MaxTransport;
function maxCheck(bool $ok):void{if(!$ok)throw new RuntimeException('MAX test failed');}
$requests=[];
$sender=MaxTransport::create('synthetic-max-access-token-123456',5000,static function($url,$token,$json,$timeout)use(&$requests){
    $requests[]=[$url,$token,json_decode($json,true,16,JSON_THROW_ON_ERROR),$timeout];
    parse_str((string)parse_url($url,PHP_URL_QUERY),$q);
    return ['message'=>['body'=>['mid'=>'message-1'],'recipient'=>['chat_type'=>'dialog','user_id'=>$q['user_id']]]];
});
$msg=['channel'=>'max','destination'=>'12345','subject'=>'Reminder','body'=>'Practice tomorrow','kind'=>'reminder'];
maxCheck($sender($msg));
maxCheck(str_starts_with($requests[0][0],'https://platform-api2.max.ru/messages?user_id=12345&disable_link_preview=true'));
maxCheck($requests[0][1]==='synthetic-max-access-token-123456'&&$requests[0][2]===['text'=>"Reminder\n\nPractice tomorrow"]);
maxCheck(!$sender(array_replace($msg,['destination'=>'@user']))&&!$sender(array_replace($msg,['kind'=>'contact_verification']))&&!$sender(array_replace($msg,['subject'=>"bad\nheader"])));
$codeSender=MaxTransport::linkCodeSender('synthetic-max-access-token-123456',5000,static function($url,$token,$json,$timeout)use(&$requests){
    $requests[]=[$url,$token,json_decode($json,true,16,JSON_THROW_ON_ERROR),$timeout];
    parse_str((string)parse_url($url,PHP_URL_QUERY),$q);
    return ['message'=>['body'=>['mid'=>'code-1'],'recipient'=>['chat_type'=>'dialog','user_id'=>$q['user_id']]]];
});
maxCheck($codeSender(['userId'=>'12345','code'=>'001234'])&&!$codeSender(['userId'=>'@user','code'=>'001234'])&&!$codeSender(['userId'=>'12345','code'=>'12345']));
$verify=MaxTransport::webhookVerifier(str_repeat('x',32));
maxCheck($verify(str_repeat('x',32))&&!$verify(str_repeat('y',32)));
$store=new class implements MaxLinkStore{
    public int $now=1000;public ?array $row=null;public ?string $binding=null;
    public function begin(array $c):?array{$this->row=$c+['expiresAt'=>$this->now+$c['ttlSeconds'],'tries'=>5];return ['expiresAt'=>$this->row['expiresAt']];}
    public function claim(array $c):bool{if(!$this->row||$this->row['expiresAt']<=$this->now||isset($this->row['codeDigest']))return false;foreach(['applicationId','botId','attemptId']as $k)if($this->row[$k]!==$c[$k])return false;$this->row=array_replace($this->row,$c);return true;}
    public function confirm(array $c):bool{if(!$this->row||$this->row['expiresAt']<=$this->now||$this->row['tries']<=0||!isset($this->row['codeDigest']))return false;foreach(['applicationId','botId','attemptId','subjectId','sessionDigest']as $k)if($this->row[$k]!==$c[$k])return false;$this->row['tries']--;if($this->row['codeDigest']!==$c['codeDigest'])return false;$this->binding=$this->row['userId'];$this->row=null;return true;}
    public function revokeByUserId(string $userId):bool{if($this->binding===$userId)$this->binding=null;if(($this->row['userId']??null)===$userId){$this->row['tries']=0;$this->row['userId']=null;$this->row['codeDigest']=null;}return true;}
};
$secret=str_repeat('x',32);$svc=new MaxLink($store,'demo','DemoBot',123,$secret,str_repeat('k',32));
$ctx=['subjectId'=>'user','sessionBinding'=>str_repeat('a',64),'sessionVerified'=>true,'reauthenticated'=>true,'confirmed'=>true];
maxCheck(!$svc->begin(array_replace($ctx,['reauthenticated'=>false]))['issued']);
$issued=$svc->begin($ctx);parse_str(parse_url($issued['url'],PHP_URL_QUERY),$q);$token=$q['start'];
maxCheck(str_starts_with($issued['url'],'https://max.ru/DemoBot?start=')&&strlen($token)===64&&$token!==$issued['attemptId']);
$update=['update_type'=>'bot_started','timestamp'=>1000000,'chat_id'=>12345,'user'=>['user_id'=>12345,'is_bot'=>false],'payload'=>$token];
maxCheck(!$svc->claim($update,str_repeat('z',32))['claimed']);
$bad=$update;$bad['update_type']='message_created';maxCheck(!$svc->claim($bad,$secret)['claimed']);
$bad=$update;$bad['user']['is_bot']=true;maxCheck(!$svc->claim($bad,$secret)['claimed']);
$claimed=$svc->claim($update,$secret);maxCheck($claimed['claimed']&&preg_match('/\A[0-9]{6}\z/D',$claimed['code'])===1&&$store->binding===null);
maxCheck(!$svc->claim($update,$secret)['claimed']);
$proof=['attemptId'=>$issued['attemptId'],'code'=>$claimed['code']];
maxCheck(!$svc->confirm($proof,array_replace($ctx,['sessionBinding'=>str_repeat('b',64)]))['linked']);
maxCheck(!$svc->confirm($proof,array_replace($ctx,['subjectId'=>'other']))['linked']);
maxCheck(!$svc->confirm($proof,array_replace($ctx,['confirmed'=>false]))['linked']);
maxCheck($svc->confirm($proof,$ctx)['linked']&&$store->binding==='12345'&&!$svc->confirm($proof,$ctx)['linked']);
$stopped=['update_type'=>'bot_stopped','timestamp'=>1000000,'chat_id'=>12345,'user'=>['user_id'=>12345,'is_bot'=>false]];
maxCheck(!$svc->stop($stopped,str_repeat('z',32))['processed']);
$badStop=$stopped;$badStop['user']['is_bot']=true;maxCheck(!$svc->stop($badStop,$secret)['processed']);
maxCheck($svc->stop($stopped,$secret)['processed']&&$store->binding===null);
maxCheck($svc->stop($stopped,$secret)['processed']);
$next=$svc->begin($ctx);parse_str(parse_url($next['url'],PHP_URL_QUERY),$q);$store->now+=600;$update['payload']=$q['start'];
maxCheck(!$svc->claim($update,$secret)['claimed']);
$bound=true;$boundCalls=[];
$boundSender=MaxTransport::boundCreate('synthetic-max-access-token-123456',
    static function(string $id)use(&$bound):bool{return $bound&&$id==='12345';},5000,
    static function($url,$token,$json,$timeout)use(&$boundCalls){$boundCalls[]=[$url,$json];return ['message'=>['body'=>['mid'=>'bound-1'],'recipient'=>['chat_type'=>'dialog','user_id'=>12345]]];});
maxCheck($boundSender($msg));$bound=false;maxCheck(!$boundSender($msg)&&count($boundCalls)===1);
echo "MAX notification tests passed\n";
