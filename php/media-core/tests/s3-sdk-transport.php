<?php
declare(strict_types=1);
namespace Psr\Http\Message { interface StreamInterface {public function eof();public function read($length);public function close();} }
namespace Aws\Exception { class AwsException extends \RuntimeException {public function __construct(private int $status,private string $codeName){parent::__construct($codeName);}public function getStatusCode(){return $this->status;}public function getAwsErrorCode(){return $this->codeName;}} }
namespace {
require __DIR__.'/../src/S3SdkTransport.php';
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Transport assertion failed');}
function reject(callable $fn):void{try{$fn();}catch(Throwable){return;}throw new RuntimeException('Expected rejection');}
class FixtureStream implements \Psr\Http\Message\StreamInterface {
 public bool $closed=false;private int $offset=0;
 public function __construct(private string $bytes){}
 public function eof(){return $this->offset>=strlen($this->bytes);}
 public function read($length){$s=substr($this->bytes,$this->offset,$length);$this->offset+=strlen($s);return $s;}
 public function close(){$this->closed=true;}
}
$client=new class {
 public array $calls=[];public array $response=[];public ?Throwable $error=null;
 public function putObject($r){$this->calls[]=$r;if($this->error)throw $this->error;}
 public function getObject($r){if($this->error)throw $this->error;return $this->response;}
 public function deleteObject($r){$this->calls[]=$r;}
};
$t=new SharedPlatform\Media\S3SdkTransport($client,'private-test');
check($t->put(['key'=>'x','body'=>'a','ifNoneMatch'=>'*']));
check($t->put(['key'=>'x','body'=>'b','ifMatch'=>'etag']));
check($client->calls[0]['IfNoneMatch']==='*'&&!isset($client->calls[0]['ACL']));
check($client->calls[1]['IfMatch']==='etag');
reject(fn()=>$t->put(['key'=>'x','body'=>'a']));
$client->error=new \Aws\Exception\AwsException(412,'PreconditionFailed');
check(!$t->put(['key'=>'x','body'=>'a','ifNoneMatch'=>'*']));
$client->error=new \Aws\Exception\AwsException(404,'NoSuchKey');
check($t->get(['key'=>'x','maxBytes'=>4])===null);
$client->error=new \Aws\Exception\AwsException(403,'AccessDenied');
reject(fn()=>$t->get(['key'=>'x','maxBytes'=>4]));
$client->error=null;
foreach([['abcd',4,true],['abcde',null,false],['ab',3,false],['a',100,false]] as [$bytes,$length,$ok]){
 $stream=new FixtureStream($bytes);$client->response=['Body'=>$stream,'ETag'=>'etag','ContentLength'=>$length];
 if($ok)check($t->get(['key'=>'x','maxBytes'=>4])===['body'=>'abcd','etag'=>'etag']);
 else reject(fn()=>$t->get(['key'=>'x','maxBytes'=>4]));
 check($stream->closed);
}
check($t->delete(['key'=>'x']));
echo "PHP S3 transport contract tests passed\n";
}
