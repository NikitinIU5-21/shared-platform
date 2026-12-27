<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class ContactService {
 public static function production(string $applicationId,ContactStore $store,\Closure $authorize,DisplayNameCodec $displayNameCodec,\Closure $writeBarrier):self{return new self($applicationId,$store,$authorize,$displayNameCodec,$writeBarrier);}
 public function __construct(private string $applicationId,private ContactStore $store,private \Closure $authorize,?DisplayNameCodec $displayNameCodec=null,private ?\Closure $writeBarrier=null){self::id($applicationId);if($displayNameCodec!==null)$this->store=new ProtectedContactStore($store,$displayNameCodec->seal(...),$displayNameCodec->open(...));}
 private function write(array $s,\Closure $work):array{return $this->writeBarrier===null?$work():($this->writeBarrier)(['applicationId'=>$s['applicationId'],'workspaceId'=>$s['workspaceId']],$work);}
 private static function id(string $v):string{if(!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new \InvalidArgumentException('Invalid identifier');return $v;}
 private static function name(string $v):string{$v=trim($v);if($v===''||!preg_match('//u',$v)||strlen($v)>800||preg_match_all('/./us',$v)>200)throw new \InvalidArgumentException('Invalid display name');return $v;}
 private static function now():string{return(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');}
 private function scope(array $ctx,string $action,?string $contactId=null):array{$s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']),'actorId'=>self::id($ctx['actorId'])];if(($this->authorize)($s+['action'=>$action,'contactId'=>$contactId])!==true)throw new \RuntimeException('CRM access denied');return $s;}
 public function create(array $ctx,array $input):array{$s=$this->scope($ctx,'contact.create');$now=self::now();$b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);$id=vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));return $this->write($s,fn()=>$this->store->create($s,['id'=>$id,'displayName'=>self::name($input['displayName']),'status'=>'active','revision'=>1,'createdAt'=>$now,'updatedAt'=>$now]));}
 public function get(array $ctx,string $id):?array{return $this->store->get($this->scope($ctx,'contact.read',self::id($id)),$id);}
 public function update(array $ctx,string $id,int $revision,array $input):array{self::revision($revision);$s=$this->scope($ctx,'contact.update',self::id($id));return $this->write($s,fn()=>$this->store->update($s,$id,$revision,['displayName'=>self::name($input['displayName']),'updatedAt'=>self::now()]));}
 public function archive(array $ctx,string $id,int $revision):array{self::revision($revision);$s=$this->scope($ctx,'contact.archive',self::id($id));return $this->write($s,fn()=>$this->store->update($s,$id,$revision,['status'=>'archived','updatedAt'=>self::now()]));}
 public function restore(array $ctx,string $id,int $revision):array{self::revision($revision);$s=$this->scope($ctx,'contact.restore',self::id($id));return $this->write($s,fn()=>$this->store->update($s,$id,$revision,['status'=>'active','updatedAt'=>self::now()]));}
 private static function revision(int $v):void{if($v<1||$v>9007199254740991)throw new \InvalidArgumentException('Invalid revision');}
 public function list(array $ctx,?string $after=null,int $limit=50):array{if($after!==null)self::id($after);if($limit<1||$limit>100)throw new \InvalidArgumentException('Invalid limit');return $this->store->list($this->scope($ctx,'contact.list'),$after,$limit);}
}
