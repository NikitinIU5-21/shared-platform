<?php
declare(strict_types=1);
namespace SharedPlatform\Billing;
final class Ledger {
 private array $entries=[];
 public function __construct(private array $prices){}
 private function find(string $kind,string $id): ?array {foreach($this->entries as $e)if($e['kind']===$kind&&$e['id']===$id)return $e;return null;}
 public function balance(string $id): ?array {$c=$this->find('charge',$id);if(!$c)return null;$paid=0;foreach($this->entries as $e)if(($e['chargeId']??null)===$id){if($e['kind']==='payment')$paid+=$e['amount'];if($e['kind']==='refund')$paid-=$e['amount'];}return ['chargeId'=>$id,'amount'=>$c['amount'],'paid'=>$paid,'outstanding'=>$c['amount']-$paid,'currency'=>$c['currency']];}
 public function packageBalance(string $id): ?array {$p=$this->find('package',$id);if(!$p)return null;$n=$p['lessons'];foreach($this->entries as $e)if($e['kind']==='lesson'&&$e['packageId']===$id)$n--;return $p+['remaining'=>$n];}
 public function apply(string $method,array $r): array {
 $kind=match($method){'charge'=>'charge','recordPayment'=>'payment','refund'=>'refund','grantPackage'=>'package','consumeLesson'=>'lesson',default=>throw new \RuntimeException('Invalid operation')};
 $key='k:'.$r['idempotencyKey'];$fields=match($kind){'charge'=>['contactId','priceId'],'payment'=>['chargeId','amount','currency'],'refund'=>['paymentId','amount','currency'],'package'=>['chargeId','lessons'],'lesson'=>['packageId','visitId']};
 if(isset($this->entries[$key])){$old=$this->entries[$key];if($old['kind']!==$kind)throw new \RuntimeException('Idempotency conflict');foreach($fields as $f)if($old[$f]!==$r[$f])throw new \RuntimeException('Idempotency conflict');return $old;}
 $e=['id'=>$r['id'],'kind'=>$kind];foreach($fields as $f)$e[$f]=$r[$f];
 if($kind==='charge'){$p=$this->prices[$r['priceId']]??null;if(!$p)throw new \RuntimeException('Price not found');$e+=['amount'=>$p['amount'],'currency'=>$p['currency']];}
 if($kind==='payment'){$c=$this->find('charge',$r['chargeId']);if(!$c||$c['currency']!==$r['currency']||$r['amount']<1||$r['amount']>$this->balance($c['id'])['outstanding'])throw new \RuntimeException('Invalid payment');$e['contactId']=$c['contactId'];}
 if($kind==='refund'){$p=$this->find('payment',$r['paymentId']);if(!$p||$p['currency']!==$r['currency'])throw new \RuntimeException('Invalid refund');$remaining=$p['amount'];foreach($this->entries as $v)if($v['kind']==='refund'&&$v['paymentId']===$p['id'])$remaining-=$v['amount'];if($r['amount']<1||$r['amount']>$remaining)throw new \RuntimeException('Invalid refund');$e+=['chargeId'=>$p['chargeId'],'contactId'=>$p['contactId']];}
 if($kind==='package'){$c=$this->find('charge',$r['chargeId']);if(!$c||$this->balance($c['id'])['outstanding']!==0||$r['lessons']<1||$r['lessons']>10000)throw new \RuntimeException('Charge unavailable');foreach($this->entries as $v)if($v['kind']==='package'&&$v['chargeId']===$c['id'])throw new \RuntimeException('Package already granted');$e+=['contactId'=>$c['contactId'],'serviceId'=>$this->prices[$c['priceId']]['serviceId']];}
 if($kind==='lesson'){$p=$this->packageBalance($r['packageId']);if(!$p||$p['remaining']<1||$this->balance($p['chargeId'])['outstanding']!==0)throw new \RuntimeException('Package unavailable');foreach($this->entries as $v)if($v['kind']==='lesson'&&$v['visitId']===$r['visitId']&&$v['contactId']===$p['contactId'])throw new \RuntimeException('Visit already consumed');$e['contactId']=$p['contactId'];}
 return $this->entries[$key]=$e;
 }
 public function history(array $r): array {$rows=array_values(array_filter($this->entries,fn($e)=>$e['contactId']===$r['contactId']));$offset=0;if($r['after']!==null){$found=false;foreach($rows as $i=>$e)if($e['id']===$r['after']){$offset=$i+1;$found=true;break;}if(!$found)throw new \RuntimeException('Invalid cursor');}return array_slice($rows,$offset,$r['limit']);}
}
