<?php
declare(strict_types=1);
namespace SharedPlatform\Billing;
require_once __DIR__.'/Ledger.php';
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

 private function run(array $s,string $method,mixed $input,bool $write): mixed {
 return $this->transaction($s,function()use($s,$method,$input,$write){
 $scope=$this->scope($s);$prices=[];
 foreach($this->query('SELECT id,service_id,amount,currency FROM billing_price WHERE application_id=? AND workspace_id=?',$scope) as $p){$amount=filter_var($p['amount'],FILTER_VALIDATE_INT);if($amount===false||$amount<0||$amount>9007199254740991)throw new \RuntimeException('Invalid stored amount');$prices[$p['id']]=['amount'=>$amount,'currency'=>$p['currency'],'serviceId'=>$p['service_id']];}
 $ledger=new Ledger($prices);$seq=0;$seen=false;
 foreach($this->query('SELECT sequence_no,idempotency_key,payload FROM billing_operation WHERE application_id=? AND workspace_id=? ORDER BY sequence_no',$scope) as $row){$data=json_decode($row['payload'],true,512,JSON_THROW_ON_ERROR);$ledger->apply($data['method'],$data['input']);$seq=(int)$row['sequence_no'];if($write&&$row['idempotency_key']===$input['idempotencyKey'])$seen=true;}
 if(!$write)return match($method){'getBalance'=>$ledger->balance($input),'getPackage'=>$ledger->packageBalance($input),'listOperations'=>$ledger->history($input),default=>throw new \RuntimeException('Invalid read')};
 $result=$ledger->apply($method,$input);
 if(!$seen){if($seq===PHP_INT_MAX)throw new \RuntimeException('Ledger exhausted');$this->execute('INSERT INTO billing_operation (application_id,workspace_id,sequence_no,id,idempotency_key,actor_id,contact_id,kind,payload) VALUES (?,?,?,?,?,?,?,?,?)',[...$scope,$seq+1,$result['id'],$input['idempotencyKey'],$s['actorId'],$result['contactId'],$result['kind'],json_encode(['method'=>$method,'input'=>$input],JSON_THROW_ON_ERROR)]);}
 return $result;
 });
 }
 public function charge(array $s,array $r): array {return $this->run($s,'charge',$r,true);}
 public function recordPayment(array $s,array $r): array {return $this->run($s,'recordPayment',$r,true);}
 public function refund(array $s,array $r): array {return $this->run($s,'refund',$r,true);}
 public function grantPackage(array $s,array $r): array {return $this->run($s,'grantPackage',$r,true);}
 public function consumeLesson(array $s,array $r): array {return $this->run($s,'consumeLesson',$r,true);}
 public function getBalance(array $s,string $id): ?array {return $this->run($s,'getBalance',$id,false);}
 public function getPackage(array $s,string $id): ?array {return $this->run($s,'getPackage',$id,false);}
 public function listOperations(array $s,array $r): array {return $this->run($s,'listOperations',$r,false);}
}
