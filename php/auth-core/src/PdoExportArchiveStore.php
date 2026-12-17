<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoExportArchiveStore implements ExportArchiveStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function scope(array $c,bool $archive=true):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||($archive&&!AccountLifecycle::validRequest($c['archiveId']??null)))throw new \InvalidArgumentException('Invalid archive scope');
        return [$c['applicationId'],$c['subjectId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    public function create(array $c):array
    {
        $a=self::scope($c);
        if(!is_int($c['sizeBytes']??null)||$c['sizeBytes']<1024||$c['sizeBytes']>8388608||!is_int($c['ttlSeconds']??null)||$c['ttlSeconds']<60||$c['ttlSeconds']>86400||!is_array($c['envelope']??null))throw new \InvalidArgumentException('Invalid archive record');
        if($this->pdo->inTransaction())throw new \LogicException('Nested archive transaction');
        $this->pdo->beginTransaction();try{
            if($this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',$a)->fetchColumn()!=='active')throw new \RuntimeException('Archive account unavailable');
            if((int)$this->run('SELECT count(*) FROM shared_export_archives WHERE application_id=? AND subject_id=?',$a)->fetchColumn()>=5)throw new \RuntimeException('Archive quota exceeded');
            $now=(int)$this->pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();$expires=$now+$c['ttlSeconds'];
            $this->run('INSERT INTO shared_export_archives(application_id,subject_id,archive_id,envelope,size_bytes,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',[...$a,$c['archiveId'],json_encode($c['envelope'],JSON_THROW_ON_ERROR),$c['sizeBytes'],$now,$expires]);
            $this->pdo->commit();return ['archiveId'=>$c['archiveId'],'sizeBytes'=>$c['sizeBytes'],'expiresAt'=>$expires];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function read(array $c):?array
    {
        $a=self::scope($c);
        $r=$this->run("SELECT e.envelope,e.size_bytes,e.expires_at FROM shared_export_archives e JOIN shared_auth_accounts a ON a.application_id=e.application_id AND a.subject_id=e.subject_id WHERE e.application_id=? AND e.subject_id=? AND e.archive_id=? AND a.status='active' AND e.expires_at>UNIX_TIMESTAMP()",[...$a,$c['archiveId']])->fetch(\PDO::FETCH_ASSOC);
        return $r?['envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR),'sizeBytes'=>(int)$r['size_bytes'],'expiresAt'=>(int)$r['expires_at']]:null;
    }
    public function prune(array $c):int
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!is_int($c['limit']??null)||$c['limit']<1||$c['limit']>1000)throw new \InvalidArgumentException('Invalid archive cleanup scope');
        return $this->run('DELETE FROM shared_export_archives WHERE application_id=? AND expires_at<=UNIX_TIMESTAMP() ORDER BY expires_at,archive_id LIMIT '.$c['limit'],[$c['applicationId']])->rowCount();
    }
    public function listOwnedMedia(array $c):array
    {
        $a=self::scope($c,false);if(!is_int($c['limit']??null)||$c['limit']<1||$c['limit']>101)throw new \InvalidArgumentException('Invalid media export limit');
        $rows=$this->run("SELECT object_id,mime_type,size_bytes FROM shared_media_objects WHERE application_id=? AND owner_id=? AND status='active' ORDER BY object_id LIMIT ".$c['limit'],$a)->fetchAll(\PDO::FETCH_ASSOC);
        return array_map(static fn($r)=>['objectId'=>$r['object_id'],'mimeType'=>$r['mime_type'],'sizeBytes'=>(int)$r['size_bytes']],$rows);
    }
}
