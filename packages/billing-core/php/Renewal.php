<?php
declare(strict_types=1);
namespace SharedPlatform\Billing;
final class Renewal {
 public function __construct(private BillingService $billing){}
 private static function key(string $kind,mixed $id,mixed $period): string {
 if(!is_string($id)||trim($id)===''||strlen($id)>128||!is_string($period)||!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D',$period))throw new \InvalidArgumentException('Invalid subscription period');
 return 'renewal:'.$kind.':'.hash('sha256',json_encode([$id,$period],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_LINE_TERMINATORS));
 }
 public function chargePeriod(array $ctx,array $r): array {return $this->billing->charge($ctx,['contactId'=>$r['contactId'],'priceId'=>$r['priceId'],'idempotencyKey'=>self::key('charge',$r['subscriptionId']??null,$r['period']??null)]);}
 public function activatePeriod(array $ctx,array $r): array {$c=$this->chargePeriod($ctx,$r);return $this->billing->grantPackage($ctx,['chargeId'=>$c['id'],'lessons'=>$r['lessons'],'idempotencyKey'=>self::key('package',$r['subscriptionId'],$r['period'])]);}
}
