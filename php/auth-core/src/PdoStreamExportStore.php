<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoStreamExportStore implements StreamExportStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function args(array $c):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||!AccountLifecycle::validRequest($c['archiveId']??null))throw new \InvalidArgumentException('Invalid stream scope');
        return [$c['applicationId'],$c['subjectId'],$c['archiveId']];
    }
    private static function index(mixed $v):bool{return is_int($v)&&$v>=0&&$v<256;}
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(array $c,callable $fn):mixed
    {
        $a=self::args($c);if($this->pdo->inTransaction())throw new \LogicException('Nested stream transaction');
        $this->pdo->beginTransaction();try{
            if($this->run('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',array_slice($a,0,2))->fetchColumn()!=='active')throw new \RuntimeException('Stream export account unavailable');
            $r=$fn($a);$this->pdo->commit();return $r;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private function building(array $a):array
    {
        $r=$this->run("SELECT chunk_count,size_bytes,expires_at FROM shared_stream_exports WHERE application_id=? AND subject_id=? AND archive_id=? AND state='building' AND expires_at>UNIX_TIMESTAMP() FOR UPDATE",$a)->fetch(\PDO::FETCH_ASSOC);
        if(!$r)throw new \RuntimeException('Stream export unavailable');return $r;
    }
    public function begin(array $c):bool
    {
        if(!is_int($c['ttlSeconds']??null)||$c['ttlSeconds']<60||$c['ttlSeconds']>86400)throw new \InvalidArgumentException('Invalid stream TTL');
        return $this->tx($c,function(array $a)use($c):bool{
            if((int)$this->run('SELECT count(*) FROM shared_stream_exports WHERE application_id=? AND subject_id=?',array_slice($a,0,2))->fetchColumn()>=2)throw new \RuntimeException('Stream export quota exceeded');
            $now=(int)$this->pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();
            return $this->run('INSERT INTO shared_stream_exports(application_id,subject_id,archive_id,created_at,expires_at) VALUES(?,?,?,?,?)',[...$a,$now,$now+$c['ttlSeconds']])->rowCount()===1;
        });
    }
    public function append(array $c):bool
    {
        if(!self::index($c['index']??null)||!is_int($c['sizeBytes']??null)||$c['sizeBytes']<1||$c['sizeBytes']>1048576||!is_array($c['envelope']??null))throw new \InvalidArgumentException('Invalid stream chunk');
        return $this->tx($c,function(array $a)use($c):bool{
            $r=$this->building($a);
            if((int)$r['chunk_count']!==$c['index']||(int)$r['size_bytes']!==$c['index']*1048576)throw new \RuntimeException('Invalid stream chunk sequence');
            $this->run('INSERT INTO shared_stream_export_chunks(application_id,archive_id,chunk_index,size_bytes,envelope) VALUES(?,?,?,?,?)',[$a[0],$a[2],$c['index'],$c['sizeBytes'],json_encode($c['envelope'],JSON_THROW_ON_ERROR)]);
            return $this->run('UPDATE shared_stream_exports SET chunk_count=chunk_count+1,size_bytes=size_bytes+? WHERE application_id=? AND subject_id=? AND archive_id=?',[$c['sizeBytes'],...$a])->rowCount()===1;
        });
    }
    public function finish(array $c):array
    {
        if(!is_int($c['chunkCount']??null)||$c['chunkCount']<1||$c['chunkCount']>256||!is_int($c['sizeBytes']??null)||$c['sizeBytes']<1024||$c['sizeBytes']>268435456||intdiv($c['sizeBytes']+1048575,1048576)!==$c['chunkCount']||!is_array($c['seal']??null))throw new \InvalidArgumentException('Invalid stream completion');
        return $this->tx($c,function(array $a)use($c):array{
            $r=$this->building($a);if((int)$r['chunk_count']!==$c['chunkCount']||(int)$r['size_bytes']!==$c['sizeBytes'])throw new \RuntimeException('Invalid stream completion');
            $this->run("UPDATE shared_stream_exports SET state='ready',seal=? WHERE application_id=? AND subject_id=? AND archive_id=?",[json_encode($c['seal'],JSON_THROW_ON_ERROR),...$a]);
            return ['archiveId'=>$c['archiveId'],'chunkCount'=>$c['chunkCount'],'sizeBytes'=>$c['sizeBytes'],'expiresAt'=>(int)$r['expires_at']];
        });
    }
    public function read(array $c):?array
    {
        $r=$this->run("SELECT e.seal,e.chunk_count,e.size_bytes,e.expires_at FROM shared_stream_exports e JOIN shared_auth_accounts a ON a.application_id=e.application_id AND a.subject_id=e.subject_id WHERE e.application_id=? AND e.subject_id=? AND e.archive_id=? AND a.status='active' AND e.state='ready' AND e.expires_at>UNIX_TIMESTAMP()",self::args($c))->fetch(\PDO::FETCH_ASSOC);
        return $r?['seal'=>json_decode($r['seal'],true,16,JSON_THROW_ON_ERROR),'chunkCount'=>(int)$r['chunk_count'],'sizeBytes'=>(int)$r['size_bytes'],'expiresAt'=>(int)$r['expires_at']]:null;
    }
    public function readChunk(array $c):?array
    {
        $a=self::args($c);if(!self::index($c['index']??null))throw new \InvalidArgumentException('Invalid stream chunk index');
        $r=$this->run("SELECT ch.envelope,ch.size_bytes FROM shared_stream_export_chunks ch JOIN shared_stream_exports e ON e.application_id=ch.application_id AND e.archive_id=ch.archive_id JOIN shared_auth_accounts a ON a.application_id=e.application_id AND a.subject_id=e.subject_id WHERE e.application_id=? AND e.subject_id=? AND e.archive_id=? AND ch.chunk_index=? AND a.status='active' AND e.state='ready' AND e.expires_at>UNIX_TIMESTAMP()",[...$a,$c['index']])->fetch(\PDO::FETCH_ASSOC);
        return $r?['envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR),'sizeBytes'=>(int)$r['size_bytes']]:null;
    }
    public function prune(array $c):int
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!is_int($c['limit']??null)||$c['limit']<1||$c['limit']>10)throw new \InvalidArgumentException('Invalid stream prune scope');
        return $this->run('DELETE FROM shared_stream_exports WHERE application_id=? AND expires_at<=UNIX_TIMESTAMP() ORDER BY expires_at,archive_id LIMIT '.$c['limit'],[$c['applicationId']])->rowCount();
    }
    public function listMediaPage(array $c):array
    {
        if(!AccountLifecycle::validId($c['applicationId']??null)||!AccountLifecycle::validId($c['subjectId']??null)||!is_string($c['after']??null)||($c['after']!==''&&!preg_match('/\A[a-f0-9-]{36}\z/D',$c['after'])))throw new \InvalidArgumentException('Invalid media page scope');
        $rows=$this->run("SELECT object_id,mime_type,size_bytes FROM shared_media_objects WHERE application_id=? AND owner_id=? AND status='active' AND object_id>? ORDER BY object_id LIMIT 50",[$c['applicationId'],$c['subjectId'],$c['after']])->fetchAll(\PDO::FETCH_ASSOC);
        return array_map(static fn($r)=>['objectId'=>$r['object_id'],'mimeType'=>$r['mime_type'],'sizeBytes'=>(int)$r['size_bytes']],$rows);
    }
}
