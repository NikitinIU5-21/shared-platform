<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Trusted caller must resolve subject from an authorized session. */
final class DisplayNameService
{
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId))
            throw new \InvalidArgumentException('Invalid display name configuration');
    }
    public function get(string $subjectId):?array
    {
        $s=$this->pdo->prepare("SELECT display_name FROM shared_auth_accounts WHERE application_id=? AND subject_id=? AND status IN ('pending','active')");
        $s->execute([$this->applicationId,$subjectId]);
        $row=$s->fetch(\PDO::FETCH_ASSOC);
        return $row===false?null:['displayName'=>$row['display_name']];
    }
    public function update(string $subjectId,string $name):bool
    {
        if(!preg_match('//u',$name)||preg_match('/[\x00-\x1f\x7f]/',$name))
            throw new \InvalidArgumentException('Invalid display name');
        $name=trim($name);
        if($name===''||strlen($name)>160)throw new \InvalidArgumentException('Invalid display name');
        $s=$this->pdo->prepare("UPDATE shared_auth_accounts SET display_name=?,updated_at=GREATEST(updated_at,UNIX_TIMESTAMP()) WHERE application_id=? AND subject_id=? AND status IN ('pending','active')");
        $s->execute([$name,$this->applicationId,$subjectId]);
        return $s->rowCount()>0||$this->get($subjectId)!==null;
    }
}
