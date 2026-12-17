<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoIdempotencyRotationStore implements IdempotencyRotationStore{
    public function __construct(private \PDO $pdo){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn):array{
        if(!is_string($c['applicationId']??null)||!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$c['applicationId']))throw new \InvalidArgumentException('Invalid idempotency scope');
        foreach(['sourceTag','targetTag'] as $k)if(!is_string($c[$k]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c[$k]))throw new \InvalidArgumentException('Invalid idempotency scope');
        if($c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid idempotency scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested idempotency transaction');
        $app=$c['applicationId'];$this->pdo->beginTransaction();try{
            $m=$this->run('SELECT active_tag,previous_tag FROM shared_notification_idempotency_keys WHERE application_id=? FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
            $out=$fn($app,$m?:null);$this->pdo->commit();return $out;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private function remaining(string $app,string $tag):int{return (int)$this->run('SELECT count(*) FROM shared_notification_jobs WHERE application_id=? AND (idempotency_key_tag IS NULL OR idempotency_key_tag<>?)',[$app,$tag])->fetchColumn();}
    private static function match(?array $m,array $c):void{
        if(!$m||$m['active_tag']!==$c['targetTag']||($m['previous_tag']!==null&&$m['previous_tag']!==$c['sourceTag']))throw new \RuntimeException('Idempotency campaign mismatch');
    }
    public function begin(array $c):array{return $this->tx($c,function($app,$m)use($c){
        if($m&&($m['active_tag']!==$c['sourceTag']||$m['previous_tag']!==null))throw new \RuntimeException('Idempotency campaign mismatch');
        if($this->run('SELECT 1 FROM shared_notification_jobs WHERE application_id=? AND idempotency_key_tag IS NOT NULL AND idempotency_key_tag<>? LIMIT 1',[$app,$c['sourceTag']])->fetchColumn()!==false)throw new \RuntimeException('Unexpected idempotency job key');
        if($m)$this->run('UPDATE shared_notification_idempotency_keys SET active_tag=?,previous_tag=? WHERE application_id=?',[$c['targetTag'],$c['sourceTag'],$app]);
        else $this->run('INSERT INTO shared_notification_idempotency_keys(application_id,active_tag,previous_tag) VALUES(?,?,?)',[$app,$c['targetTag'],$c['sourceTag']]);
        return ['state'=>'transition','remaining'=>$this->remaining($app,$c['targetTag'])];
    });}
    public function status(array $c):array{return $this->tx($c,function($app,$m)use($c){
        self::match($m,$c);return ['state'=>$m['previous_tag']===null?'done':'transition','remaining'=>$this->remaining($app,$c['targetTag'])];
    });}
    public function finish(array $c):array{return $this->tx($c,function($app,$m)use($c){
        self::match($m,$c);if($m['previous_tag']!==$c['sourceTag'])throw new \RuntimeException('Idempotency campaign mismatch');
        if($this->remaining($app,$c['targetTag'])!==0)throw new \RuntimeException('Legacy idempotency jobs remain');
        $this->run('UPDATE shared_notification_idempotency_keys SET previous_tag=NULL WHERE application_id=?',[$app]);return ['state'=>'done','remaining'=>0];
    });}
}
