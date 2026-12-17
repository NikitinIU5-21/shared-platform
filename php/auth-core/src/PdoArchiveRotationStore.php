<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoArchiveRotationStore implements ArchiveRotationStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function fields(array $c):array
    {
        if(!ArchiveRotation::validId($c['applicationId']??null)||!ArchiveRotation::validId($c['sourceKeyId']??null,128)||!ArchiveRotation::validId($c['targetKeyId']??null,128)||$c['sourceKeyId']===$c['targetKeyId'])throw new \InvalidArgumentException('Invalid archive rotation scope');
        return match($c['kind']??null){
            'archives'=>['shared_export_archives','envelope',false],
            'stream_seals'=>['shared_stream_exports','seal',false],
            'stream_chunks'=>['shared_stream_export_chunks','envelope',true],
            default=>throw new \InvalidArgumentException('Invalid archive rotation kind')
        };
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private static function filter(string $column):string{return "CAST(JSON_UNQUOTE(JSON_EXTRACT($column,'$.keyId')) AS BINARY)=CAST(? AS BINARY)";}
    public function countRemaining(array $c):int
    {
        [$table,$column]=self::fields($c);return (int)$this->run("SELECT count(*) FROM $table WHERE application_id=? AND ".self::filter($column),[$c['applicationId'],$c['sourceKeyId']])->fetchColumn();
    }
    public function rotateOne(array $c,\Closure $transform):bool
    {
        [$table,$column,$chunk]=self::fields($c);
        if($this->pdo->inTransaction())throw new \LogicException('Nested rotation transaction');
        $this->pdo->beginTransaction();try{
            // Sort only identifiers; sorting multi-MiB JSON payloads can exhaust MySQL sort memory.
            $select=$chunk?"SELECT archive_id,chunk_index FROM $table WHERE application_id=? AND ".self::filter($column)." ORDER BY archive_id,chunk_index LIMIT 1 FOR UPDATE":"SELECT archive_id FROM $table WHERE application_id=? AND ".self::filter($column)." ORDER BY archive_id LIMIT 1 FOR UPDATE";
            $candidate=$this->run($select,[$c['applicationId'],$c['sourceKeyId']])->fetch(\PDO::FETCH_ASSOC);
            if(!$candidate){$this->pdo->commit();return false;}
            $a=[$c['applicationId'],$candidate['archive_id']];
            if($chunk)$a[]=$candidate['chunk_index'];
            $read=$chunk?"SELECT p.subject_id,r.archive_id,r.chunk_index,r.envelope FROM $table r JOIN shared_stream_exports p ON p.application_id=r.application_id AND p.archive_id=r.archive_id WHERE r.application_id=? AND r.archive_id=? AND r.chunk_index=? FOR UPDATE":"SELECT subject_id,archive_id,$column AS envelope FROM $table WHERE application_id=? AND archive_id=? FOR UPDATE";
            $r=$this->run($read,$a)->fetch(\PDO::FETCH_ASSOC);
            if(!$r)throw new \RuntimeException('Archive rotation row unavailable');
            $out=$transform(['subjectId'=>$r['subject_id'],'archiveId'=>$r['archive_id'],'index'=>$chunk?(int)$r['chunk_index']:null,'envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR)]);
            if(!is_array($out)||($out['keyId']??null)!==$c['targetKeyId'])throw new \RuntimeException('Invalid rotation target');
            $a=[json_encode($out,JSON_THROW_ON_ERROR),$c['applicationId'],$r['archive_id']];if($chunk)$a[]=$r['chunk_index'];
            if($this->run("UPDATE $table SET $column=? WHERE application_id=? AND archive_id=?".($chunk?' AND chunk_index=?':''),$a)->rowCount()!==1)throw new \RuntimeException('Archive rotation write failed');
            $this->pdo->commit();return true;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
