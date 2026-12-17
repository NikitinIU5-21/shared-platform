<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class PdoProfileRotationStore implements ProfileRotationStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    private static function fields(array $c):array
    {
        if(!ProfileRotation::validId($c['applicationId']??null)||!ProfileRotation::validId($c['sourceKeyId']??null,128)||!ProfileRotation::validId($c['targetKeyId']??null,128)||$c['sourceKeyId']===$c['targetKeyId'])throw new \InvalidArgumentException('Invalid rotation scope');
        return match($c['kind']??null){
            'profiles'=>['shared_auth_profiles','profile_envelope','subject_id',"'profile' AS object_id"],
            'contacts'=>['shared_auth_contacts','contact_envelope','contact_id','contact_id AS object_id'],
            default=>throw new \InvalidArgumentException('Invalid rotation kind')
        };
    }
    private function run(string $sql,array $a):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($a);return $s;}
    private static function filter(string $column):string{return "application_id=? AND CAST(JSON_UNQUOTE(JSON_EXTRACT($column,'$.keyId')) AS BINARY)=CAST(? AS BINARY)";}
    public function countRemaining(array $c):int
    {
        [$table,$column]=self::fields($c);return (int)$this->run("SELECT count(*) FROM $table WHERE ".self::filter($column),[$c['applicationId'],$c['sourceKeyId']])->fetchColumn();
    }
    public function rotateOne(array $c,\Closure $transform):bool
    {
        [$table,$column,$pk,$object]=self::fields($c);
        if($this->pdo->inTransaction())throw new \LogicException('Nested rotation transaction');
        $this->pdo->beginTransaction();try{
            $r=$this->run("SELECT subject_id,$pk AS row_id,$object,$column AS envelope FROM $table WHERE ".self::filter($column)." ORDER BY $pk LIMIT 1 FOR UPDATE",[$c['applicationId'],$c['sourceKeyId']])->fetch(\PDO::FETCH_ASSOC);
            if(!$r){$this->pdo->commit();return false;}
            $out=$transform(['subjectId'=>$r['subject_id'],'objectId'=>$r['object_id'],'envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR)]);
            if(!is_array($out)||($out['keyId']??null)!==$c['targetKeyId'])throw new \RuntimeException('Invalid rotation target');
            if($this->run("UPDATE $table SET $column=? WHERE application_id=? AND $pk=?",[json_encode($out,JSON_THROW_ON_ERROR),$c['applicationId'],$r['row_id']])->rowCount()!==1)throw new \RuntimeException('Rotation write failed');
            $this->pdo->commit();return true;
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
