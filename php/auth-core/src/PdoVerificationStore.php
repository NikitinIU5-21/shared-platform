<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoVerificationStore implements ContactVerificationStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL PDO with native prepares');
    }
    private function run(string $sql,array $args=[]):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function tx(callable $fn):mixed{
        if($this->pdo->inTransaction())throw new \LogicException('Nested transaction');
        $this->pdo->beginTransaction();
        try{$r=$fn();$this->pdo->commit();return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private function lock(array $c):?array{
        $a=$this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',[$c['applicationId'],$c['subjectId']])->fetchColumn();
        if($a!=='active')return null;
        $r=$this->run('SELECT channel,lookup_digest,contact_envelope,verified_at,created_at FROM shared_auth_contacts WHERE application_id=? AND contact_id=? AND subject_id=? FOR UPDATE',[$c['applicationId'],$c['contactId'],$c['subjectId']])->fetch(\PDO::FETCH_ASSOC);
        return $r&&$r['verified_at']===null&&in_array($r['channel'],$c['channels'],true)?$r:null;
    }
    private function clock():int{return (int)$this->run('SELECT UNIX_TIMESTAMP()')->fetchColumn();}
    private function challenge(array $c):?array{
        $r=$this->run('SELECT * FROM shared_auth_contact_challenges WHERE application_id=? AND contact_id=? FOR UPDATE',[$c['applicationId'],$c['contactId']])->fetch(\PDO::FETCH_ASSOC);
        return $r?:null;
    }
    public function begin(array $c):?array{return $this->tx(function()use($c):?array{
        $r=$this->lock($c);if($r===null)return null;
        $prev=$this->challenge($c);$now=$this->clock();
        if($prev&&$now-(int)$prev['issued_at']<60)return null;
        $same=$prev&&$now-(int)$prev['window_started_at']<3600;
        $count=$same?(int)$prev['send_count']+1:1;if($count>5)return null;
        $expires=$now+600;$start=$same?(int)$prev['window_started_at']:$now;
        $this->run('INSERT INTO shared_auth_contact_challenges(application_id,contact_id,challenge_id,lookup_digest,code_digest,issued_at,expires_at,window_started_at,send_count,attempts_left) VALUES(?,?,?,?,?,?,?,?,?,5) ON DUPLICATE KEY UPDATE challenge_id=VALUES(challenge_id),lookup_digest=VALUES(lookup_digest),code_digest=VALUES(code_digest),issued_at=VALUES(issued_at),expires_at=VALUES(expires_at),window_started_at=VALUES(window_started_at),send_count=VALUES(send_count),attempts_left=5',
            [$c['applicationId'],$c['contactId'],$c['challengeId'],$r['lookup_digest'],$c['codeDigest'],$now,$expires,$start,$count]);
        return ['channel'=>$r['channel'],'envelope'=>json_decode($r['contact_envelope'],true,16,JSON_THROW_ON_ERROR),'expiresAt'=>$expires];
    });}
    public function confirm(array $c):bool{return $this->tx(function()use($c):bool{
        $r=$this->lock($c);if($r===null)return false;
        $v=$this->challenge($c);$now=$this->clock();
        if(!$v||$v['challenge_id']!==$c['challengeId']||$v['lookup_digest']!==$r['lookup_digest']||(int)$v['attempts_left']<=0||$now>=(int)$v['expires_at']||$now<(int)$v['issued_at'])return false;
        $ok=hash_equals($v['code_digest'],$c['codeDigest']);
        $this->run('UPDATE shared_auth_contact_challenges SET attempts_left=? WHERE application_id=? AND contact_id=?',[$ok?0:(int)$v['attempts_left']-1,$c['applicationId'],$c['contactId']]);
        if(!$ok)return false;
        $changed=$this->run('UPDATE shared_auth_contacts SET verified_at=?,updated_at=? WHERE application_id=? AND contact_id=? AND subject_id=? AND verified_at IS NULL',[$now,$now,$c['applicationId'],$c['contactId'],$c['subjectId']]);
        if($changed->rowCount()!==1)throw new \RuntimeException('Contact verification conflict');
        return true;
    });}
}
