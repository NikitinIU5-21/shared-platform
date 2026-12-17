<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class PdoMediaRotationStore implements MediaRotationStore
{
    public function __construct(private \PDO $pdo)
    {
        if(!in_array($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME),['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    private static function args(array $c):array
    {
        if(!MediaRotation::validId($c['applicationId']??null)||!MediaRotation::validId($c['sourceKeyId']??null,128)||!MediaRotation::validId($c['targetKeyId']??null,128)||$c['sourceKeyId']===$c['targetKeyId'])throw new \InvalidArgumentException('Invalid media rotation scope');
        return [$c['applicationId'],$c['sourceKeyId'],$c['targetKeyId']];
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private function tx(callable $fn):mixed
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested rotation transaction');
        $this->pdo->beginTransaction();try{$r=$fn();$this->pdo->commit();return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function countRemaining(array $c):int
    {
        self::args($c);return (int)$this->run('SELECT count(*) FROM shared_media_objects WHERE application_id=? AND (key_id=? OR rotation_target_key_id=?)',[$c['applicationId'],$c['sourceKeyId'],$c['sourceKeyId']])->fetchColumn();
    }
    public function rotateOne(array $c,\Closure $replace):bool
    {
        $a=self::args($c);
        $objectId=$this->tx(function()use($a,$c):?string{
            $row=$this->run("SELECT object_id FROM shared_media_objects m WHERE application_id=? AND key_id=? AND status='active' AND (rotation_target_key_id IS NULL OR rotation_target_key_id=?) AND NOT EXISTS (SELECT 1 FROM shared_media_holds h WHERE h.application_id=m.application_id AND h.object_id=m.object_id) ORDER BY object_id LIMIT 1 FOR UPDATE",$a)->fetchColumn();
            if($row===false)return null;
            $this->run('UPDATE shared_media_objects SET rotation_target_key_id=? WHERE application_id=? AND object_id=?',[$c['targetKeyId'],$c['applicationId'],$row]);return $row;
        });
        if($objectId===null)return false;
        return $this->tx(function()use($objectId,$c,$replace):bool{
            $loc=[$c['applicationId'],$objectId];
            $row=$this->run('SELECT owner_id,size_bytes,mime_type,key_id,status,rotation_target_key_id FROM shared_media_objects WHERE application_id=? AND object_id=? FOR UPDATE',$loc)->fetch(\PDO::FETCH_ASSOC);
            if(!$row||$row['status']!=='active'||$row['key_id']!==$c['sourceKeyId']||$row['rotation_target_key_id']!==$c['targetKeyId'])return false;
            if($this->run('SELECT 1 FROM shared_media_holds WHERE application_id=? AND object_id=? LIMIT 1',$loc)->fetchColumn()!==false)return false;
            $replace(['objectId'=>$objectId,'ownerId'=>$row['owner_id'],'sizeBytes'=>(int)$row['size_bytes'],'mimeType'=>$row['mime_type']]);
            if($this->run('UPDATE shared_media_objects SET key_id=?,rotation_target_key_id=NULL WHERE application_id=? AND object_id=?',[$c['targetKeyId'],...$loc])->rowCount()!==1)throw new \RuntimeException('Media rotation metadata write failed');
            return true;
        });
    }
}
