<?php
declare(strict_types=1);
namespace SharedPlatform\Billing;
final class PdoBillingStore {
 public function __construct(private \PDO $pdo){if(PHP_INT_SIZE<8)throw new \RuntimeException('64-bit PHP required');}
 private function scope(array $s): array {return [$s['applicationId'],$s['workspaceId']];}
 private function query(string $sql,array $p): array {$q=$this->pdo->prepare($sql);if(!$q->execute($p))throw new \RuntimeException('SQL failed');return $q->fetchAll(\PDO::FETCH_ASSOC);}
 private function execute(string $sql,array $p): void {$q=$this->pdo->prepare($sql);if(!$q->execute($p))throw new \RuntimeException('SQL failed');}
 private function transaction(array $s,callable $fn): mixed {
 if($this->pdo->inTransaction())throw new \RuntimeException('Nested transaction unsupported');
 if(!$this->pdo->beginTransaction())throw new \RuntimeException('Transaction failed');
 try {if(count($this->query('SELECT workspace_id FROM billing_scope WHERE application_id=? AND workspace_id=? FOR UPDATE',$this->scope($s)))!==1)throw new \RuntimeException('Billing scope not provisioned');$r=$fn();if(!$this->pdo->commit())throw new \RuntimeException('Commit failed');return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
 }
 public function createService(array $s,array $r): array {return $this->transaction($s,function()use($s,$r){$this->execute('INSERT INTO billing_service (application_id,workspace_id,id,name) VALUES (?,?,?,?)',[...$this->scope($s),$r['id'],$r['name']]);return $r;});}
 public function addPrice(array $s,array $r): array {return $this->transaction($s,function()use($s,$r){if(count($this->query('SELECT id FROM billing_service WHERE application_id=? AND workspace_id=? AND id=?',[...$this->scope($s),$r['serviceId']]))!==1)throw new \RuntimeException('Service not found');$this->execute('INSERT INTO billing_price (application_id,workspace_id,id,service_id,amount,currency) VALUES (?,?,?,?,?,?)',[...$this->scope($s),$r['id'],$r['serviceId'],$r['amount'],$r['currency']]);return $r;});}
 public function getPrice(array $s,string $id): ?array {$rows=$this->query('SELECT id,service_id,amount,currency FROM billing_price WHERE application_id=? AND workspace_id=? AND id=?',[...$this->scope($s),$id]);if(!$rows)return null;$r=$rows[0];$amount=filter_var($r['amount'],FILTER_VALIDATE_INT);if($amount===false||$amount<0||$amount>9007199254740991)throw new \RuntimeException('Invalid stored amount');return ['id'=>$r['id'],'serviceId'=>$r['service_id'],'amount'=>$amount,'currency'=>$r['currency']];}
}
