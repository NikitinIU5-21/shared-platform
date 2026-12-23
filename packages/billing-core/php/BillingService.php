<?php
declare(strict_types=1);
namespace SharedPlatform\Billing;
final class BillingService {
 public function __construct(private string $applicationId, private object $store, private \Closure $authorize){self::ref($applicationId);}
 private static function ref(mixed $v): string {if(!is_string($v)||trim($v)===''||strlen($v)>128)throw new \InvalidArgumentException('Invalid reference');return $v;}
 private static function id(): string {$b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);return vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));}
 private function scope(array $ctx,string $action): array {$s=['applicationId'=>$this->applicationId,'workspaceId'=>self::ref($ctx['workspaceId']??null),'actorId'=>self::ref($ctx['actorId']??null)];if(($this->authorize)($s,$action)!==true)throw new \RuntimeException('Forbidden');return $s;}
 public static function money(mixed $amount,mixed $currency): array {if(!is_int($amount)||$amount<0||$amount>9007199254740991||!is_string($currency)||!preg_match('/^[A-Z]{3}$/D',$currency))throw new \InvalidArgumentException('Invalid money');return compact('amount','currency');}
 public function createService(array $ctx,array $r): array {return $this->store->createService($this->scope($ctx,'catalog.create'),['id'=>self::id(),'name'=>self::ref($r['name']??null)]);}
 public function addPrice(array $ctx,array $r): array {return $this->store->addPrice($this->scope($ctx,'price.create'),['id'=>self::id(),'serviceId'=>self::ref($r['serviceId']??null)]+self::money($r['amount']??null,$r['currency']??null));}
 public function getPrice(array $ctx,string $id): ?array {return $this->store->getPrice($this->scope($ctx,'price.read'),self::ref($id));}
 private function operation(array $ctx,array $r,string $action,string $method,array $refs,bool $money=false): array {$s=$this->scope($ctx,$action);$input=['id'=>self::id(),'idempotencyKey'=>self::ref($r['idempotencyKey']??null)];foreach($refs as $k)$input[$k]=self::ref($r[$k]??null);if($money){$m=self::money($r['amount']??null,$r['currency']??null);if(!$m['amount'])throw new \InvalidArgumentException('Invalid amount');$input+=$m;}return $this->store->$method($s,$input);}
 public function charge(array $ctx,array $r): array {return $this->operation($ctx,$r,'charge.create','charge',['contactId','priceId']);}
 public function recordPayment(array $ctx,array $r): array {return $this->operation($ctx,$r,'payment.record','recordPayment',['chargeId'],true);}
 public function refund(array $ctx,array $r): array {return $this->operation($ctx,$r,'refund.record','refund',['paymentId'],true);}
 public function grantPackage(array $ctx,array $r): array {$s=$this->scope($ctx,'package.grant');$n=$r['lessons']??null;if(!is_int($n)||$n<1||$n>10000)throw new \InvalidArgumentException('Invalid lessons');return $this->store->grantPackage($s,['id'=>self::id(),'chargeId'=>self::ref($r['chargeId']??null),'lessons'=>$n,'idempotencyKey'=>self::ref($r['idempotencyKey']??null)]);}
 public function consumeLesson(array $ctx,array $r): array {return $this->operation($ctx,$r,'package.consume','consumeLesson',['packageId','visitId']);}
 public function getPackage(array $ctx,string $id): ?array {return $this->store->getPackage($this->scope($ctx,'package.read'),self::ref($id));}
 public function listOperations(array $ctx,array $r): array {$s=$this->scope($ctx,'history.read');$limit=$r['limit']??100;if(!is_int($limit)||$limit<1||$limit>500)throw new \InvalidArgumentException('Invalid limit');return $this->store->listOperations($s,['contactId'=>self::ref($r['contactId']??null),'limit'=>$limit,'after'=>isset($r['after'])?self::ref($r['after']):null]);}
 public function getBalance(array $ctx,string $id): ?array {return $this->store->getBalance($this->scope($ctx,'balance.read'),self::ref($id));}
}
