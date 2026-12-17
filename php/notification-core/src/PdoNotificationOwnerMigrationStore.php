<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationOwnerMigrationStore implements NotificationOwnerMigrationStore{
    private const C='shared_notification_owner_rotations';
    private const M='shared_notification_owner_rotation_map';
    private const J='shared_notification_jobs';
    private const P='shared_notification_preferences';
    public function __construct(private \PDO $pdo){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn,bool $begin=false):mixed{
        if(!NotificationOwnerMigration::id($c['applicationId']??null)||!NotificationOwnerMigration::hex($c['sourceTag']??null)||!NotificationOwnerMigration::hex($c['targetTag']??null)||$c['sourceTag']===$c['targetTag'])throw new \InvalidArgumentException('Invalid owner migration scope');
        if($this->pdo->inTransaction())throw new \LogicException('Nested owner migration transaction');
        $app=$c['applicationId'];$this->pdo->beginTransaction();try{
            $m=$this->run('SELECT * FROM '.self::C.' WHERE application_id=? FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
            if(!$begin&&(!$m||$m['source_tag']!==$c['sourceTag']||$m['target_tag']!==$c['targetTag']))throw new \RuntimeException('Notification owner campaign mismatch');
            $out=$fn($app,$m?:null);$this->pdo->commit();return $out;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function view(array $m):array{return ['state'=>$m['state'],'jobs'=>(int)$m['jobs'],'ownedJobs'=>(int)$m['owned_jobs'],'preferences'=>(int)$m['prefs'],'movedJobs'=>(int)$m['moved_jobs'],'movedPreferences'=>(int)$m['moved_prefs']];}
    private function progress(string $app):array{return self::view($this->run('SELECT * FROM '.self::C.' WHERE application_id=?',[$app])->fetch(\PDO::FETCH_ASSOC));}
    private function counts(string $app):array{
        $j=self::J;$p=self::P;
        $r=$this->run("SELECT (SELECT count(*) FROM $j WHERE application_id=?) AS jobs,(SELECT count(*) FROM $j WHERE application_id=? AND owner_digest IS NOT NULL) AS owned_jobs,(SELECT count(*) FROM $j WHERE application_id=? AND status='processing') AS processing,(SELECT count(*) FROM $p WHERE application_id=?) AS prefs",[$app,$app,$app,$app])->fetch(\PDO::FETCH_ASSOC);
        return array_map('intval',$r);
    }
    private static function state(array $m,string $want):void{if($m['state']!==$want)throw new \RuntimeException('Notification owner migration state mismatch');}
    public function begin(array $c):array{return $this->tx($c,function($app,$m)use($c){
        if($m&&($m['state']!=='done'||$m['target_tag']!==$c['sourceTag']||$m['source_tag']===$c['targetTag']))throw new \RuntimeException('Notification owner campaign mismatch');
        if($this->run('SELECT 1 FROM '.self::M.' WHERE application_id=? LIMIT 1',[$app])->fetchColumn()!==false)throw new \RuntimeException('Owner mapping not empty');
        if($this->counts($app)['processing'])throw new \RuntimeException('Notification processing jobs remain');
        if($m)$this->run("UPDATE ".self::C." SET source_tag=?,target_tag=?,state='staging',jobs=0,owned_jobs=0,prefs=0,moved_jobs=0,moved_prefs=0 WHERE application_id=?",[$c['sourceTag'],$c['targetTag'],$app]);
        else $this->run("INSERT INTO ".self::C."(application_id,source_tag,target_tag,state) VALUES(?,?,?,'staging')",[$app,$c['sourceTag'],$c['targetTag']]);
        return $this->progress($app);
    },true);}
    public function stage(array $c,array $entries):array{
        if(!array_is_list($entries)||count($entries)<1||count($entries)>1000)throw new \InvalidArgumentException('Invalid owner mapping');
        foreach($entries as $r)if(!NotificationOwnerMigration::hex($r['source']??null)||!NotificationOwnerMigration::hex($r['target']??null)||$r['source']===$r['target'])throw new \InvalidArgumentException('Invalid owner mapping');
        return $this->tx($c,function($app,$m)use($entries){
            self::state($m,'staging');foreach($entries as $r){
                $prev=$this->run('SELECT target_digest FROM '.self::M.' WHERE application_id=? AND source_digest=?',[$app,$r['source']])->fetchColumn();
                if($prev!==false){if($prev!==$r['target'])throw new \RuntimeException('Owner mapping conflict');continue;}
                $this->run('INSERT INTO '.self::M.'(application_id,source_digest,target_digest) VALUES(?,?,?)',[$app,$r['source'],$r['target']]);
            }return ['mapped'=>count($entries)];
        });
    }
    public function seal(array $c):array{return $this->tx($c,function($app,$m){
        self::state($m,'staging');$r=$this->counts($app);if($r['processing'])throw new \RuntimeException('Notification processing jobs remain');
        $map=self::M;
        if($this->run("SELECT 1 FROM $map a JOIN $map b ON a.application_id=b.application_id AND a.target_digest=b.source_digest WHERE a.application_id=? LIMIT 1",[$app])->fetchColumn()!==false)throw new \RuntimeException('Owner mapping collision');
        foreach([self::J,self::P] as $table)if($this->run("SELECT 1 FROM $table r WHERE r.application_id=? AND r.owner_digest IS NOT NULL AND NOT EXISTS(SELECT 1 FROM $map m WHERE m.application_id=r.application_id AND m.source_digest=r.owner_digest) LIMIT 1",[$app])->fetchColumn()!==false)throw new \RuntimeException('Unknown notification owner');
        $this->run("UPDATE ".self::C." SET state='running',jobs=?,owned_jobs=?,prefs=? WHERE application_id=?",[$r['jobs'],$r['owned_jobs'],$r['prefs'],$app]);return $this->progress($app);
    });}
    public function move(array $c,int $limit):array{
        if($limit<1||$limit>50)throw new \InvalidArgumentException('Invalid owner migration limit');
        return $this->tx($c,function($app,$m)use($limit){
            self::state($m,'running');$r=$this->run('SELECT source_digest,target_digest FROM '.self::M.' WHERE application_id=? ORDER BY source_digest LIMIT 1 FOR UPDATE',[$app])->fetch(\PDO::FETCH_ASSOC);
            if(!$r)return self::view($m)+['batchMoved'=>0,'hasMapping'=>false];
            $a=[$r['target_digest'],$app,$r['source_digest']];
            $j=$this->run("UPDATE ".self::J." SET owner_digest=? WHERE application_id=? AND owner_digest=? AND status<>'processing' ORDER BY job_id LIMIT ".$limit,$a)->rowCount();
            $p=$j===$limit?0:$this->run('UPDATE '.self::P.' SET owner_digest=? WHERE application_id=? AND owner_digest=? ORDER BY preference_key LIMIT '.($limit-$j),$a)->rowCount();
            $remaining=$this->run('SELECT 1 FROM '.self::J.' WHERE application_id=? AND owner_digest=? UNION ALL SELECT 1 FROM '.self::P.' WHERE application_id=? AND owner_digest=? LIMIT 1',[$app,$r['source_digest'],$app,$r['source_digest']])->fetchColumn()!==false;
            if(!$remaining)$this->run('DELETE FROM '.self::M.' WHERE application_id=? AND source_digest=?',[$app,$r['source_digest']]);
            elseif($j+$p===0)throw new \RuntimeException('Owner migration blocked');
            $this->run('UPDATE '.self::C.' SET moved_jobs=moved_jobs+?,moved_prefs=moved_prefs+? WHERE application_id=?',[$j,$p,$app]);
            return $this->progress($app)+['batchMoved'=>$j+$p,'hasMapping'=>true];
        });
    }
    public function status(array $c):array{return $this->tx($c,static fn($app,$m)=>self::view($m));}
    public function finish(array $c):array{return $this->tx($c,function($app,$m){
        self::state($m,'running');$r=$this->counts($app);
        if($r['processing']||$r['jobs']!==(int)$m['jobs']||$r['owned_jobs']!==(int)$m['owned_jobs']||$r['prefs']!==(int)$m['prefs']||(int)$m['moved_jobs']!==$r['owned_jobs']||(int)$m['moved_prefs']!==$r['prefs']||$this->run('SELECT 1 FROM '.self::M.' WHERE application_id=? LIMIT 1',[$app])->fetchColumn()!==false)throw new \RuntimeException('Notification owner migration incomplete');
        $this->run("UPDATE ".self::C." SET state='done' WHERE application_id=?",[$app]);return $this->progress($app);
    });}
}
