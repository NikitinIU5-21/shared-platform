<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoBotLookupRotationStore implements BotLookupRotationStore{
    public function __construct(private \PDO $pdo){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn,bool $begin=false):mixed{
        if(!BotLookupRotation::id($c['applicationId']??null)||!in_array($c['channel']??null,['telegram','max'],true)||!BotLookupRotation::numeric($c['botId']??null)||!BotLookupRotation::hex($c['sourceTag']??null)||!BotLookupRotation::hex($c['targetTag']??null)||$c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid bot rotation scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested rotation transaction');
        $a=[$c['applicationId'],$c['channel'],$c['botId']];$this->pdo->beginTransaction();
        try{
            $m=$this->run('SELECT * FROM shared_bot_lookup_rotations WHERE application_id=? AND channel=? AND bot_id=? FOR UPDATE',$a)->fetch(\PDO::FETCH_ASSOC);
            if(!$begin&&(!$m||$m['source_tag']!==$c['sourceTag']||$m['target_tag']!==$c['targetTag']))throw new \RuntimeException('Bot rotation campaign mismatch');
            $out=$fn($a,$m?:null);$this->pdo->commit();return $out;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function fields(array $c,string $phase):array{
        if(!in_array($phase,['bindings','attempts'],true))throw new \RuntimeException('Invalid rotation phase');
        return ['shared_'.$c['channel'].'_'.$phase,$c['channel']==='telegram'?'chat':'user'];
    }
    private static function view(array $m):array{return ['state'=>$m['state'],'phase'=>$m['phase'],'total'=>(int)$m['total'],'moved'=>(int)$m['moved']];}
    private function count(array $c,array $a):int{
        $total=0;foreach(['bindings','attempts'] as $phase){[$table,$col]=self::fields($c,$phase);$total+=(int)$this->run("SELECT count(*) FROM $table WHERE application_id=? AND bot_id=? AND {$col}_digest IS NOT NULL",[$a[0],$a[2]])->fetchColumn();}return $total;
    }
    public function begin(array $c):array{return $this->tx($c,function($a,$m)use($c){
        if($m&&($m['state']!=='done'||$m['target_tag']!==$c['sourceTag']||$m['source_tag']===$c['targetTag']))throw new \RuntimeException('Bot rotation campaign mismatch');
        $total=$this->count($c,$a);
        if($m)$this->run("UPDATE shared_bot_lookup_rotations SET source_tag=?,target_tag=?,state='running',phase='bindings',cursor_subject='',total=?,moved=0 WHERE application_id=? AND channel=? AND bot_id=?",[$c['sourceTag'],$c['targetTag'],$total,...$a]);
        else $this->run("INSERT INTO shared_bot_lookup_rotations(application_id,channel,bot_id,source_tag,target_tag,state,phase,total) VALUES(?,?,?,?,?,'running','bindings',?)",[...$a,$c['sourceTag'],$c['targetTag'],$total]);
        return ['state'=>'running','phase'=>'bindings','total'=>$total,'moved'=>0];
    },true);}
    public function status(array $c):array{return $this->tx($c,static fn($a,$m)=>self::view($m));}
    public function moveOne(array $c,\Closure $transform):bool{return $this->tx($c,function($a,$m)use($c,$transform){
        if($m['state']!=='running')throw new \RuntimeException('Bot rotation not running');
        $phase=$m['phase'];$cursor=$m['cursor_subject'];
        while($phase!=='complete'){
            [$table,$col]=self::fields($c,$phase);
            $r=$this->run("SELECT subject_id,attempt_id,{$col}_digest AS digest,{$col}_envelope AS envelope FROM $table WHERE application_id=? AND bot_id=? AND subject_id>? AND {$col}_digest IS NOT NULL ORDER BY subject_id LIMIT 1 FOR UPDATE",[$a[0],$a[2],$cursor])->fetch(\PDO::FETCH_ASSOC);
            if(!$r){$phase=$phase==='bindings'?'attempts':'complete';$cursor='';continue;}
            $d=$transform(['subjectId'=>$r['subject_id'],'attemptId'=>$r['attempt_id'],'digest'=>$r['digest'],'envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR)]);
            if(!BotLookupRotation::hex($d))throw new \RuntimeException('Invalid target digest');
            if($this->run("UPDATE $table SET {$col}_digest=? WHERE application_id=? AND bot_id=? AND subject_id=?",[$d,$a[0],$a[2],$r['subject_id']])->rowCount()!==1)throw new \RuntimeException('Bot rotation write failed');
            $this->run('UPDATE shared_bot_lookup_rotations SET phase=?,cursor_subject=?,moved=moved+1 WHERE application_id=? AND channel=? AND bot_id=?',[$phase,$r['subject_id'],...$a]);return true;
        }
        $this->run("UPDATE shared_bot_lookup_rotations SET phase='complete',cursor_subject='' WHERE application_id=? AND channel=? AND bot_id=?",$a);return false;
    });}
    public function finish(array $c):array{return $this->tx($c,function($a,$m)use($c){
        if($m['state']!=='running'||$m['phase']!=='complete'||(string)$m['moved']!==(string)$m['total']||$this->count($c,$a)!==(int)$m['total'])throw new \RuntimeException('Bot rotation incomplete');
        $this->run("UPDATE shared_bot_lookup_rotations SET state='done' WHERE application_id=? AND channel=? AND bot_id=?",$a);return array_replace(self::view($m),['state'=>'done']);
    });}
}
