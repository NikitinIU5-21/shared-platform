<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoKeyLifecycleStore
{
    private string $driver;
    public function __construct(private \PDO $pdo){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    private static function args(array $c):array{return array_values(KeyLifecycle::scope($c));}
    private function run(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    public function ensure(array $c):void{
        $sql='INSERT INTO shared_key_lifecycle_registry(application_id,environment,purpose,registry) VALUES(?,?,?,?)';
        $sql.=$this->driver==='pgsql'?' ON CONFLICT(application_id,environment,purpose) DO NOTHING':' ON DUPLICATE KEY UPDATE purpose=purpose';
        $this->run($sql,[...self::args($c),'[]']);
    }
    public function read(array $c):array{
        $r=$this->run('SELECT revision,registry FROM shared_key_lifecycle_registry WHERE application_id=? AND environment=? AND purpose=?',self::args($c))->fetch(\PDO::FETCH_ASSOC);
        if(!$r)throw new \RuntimeException('Registry not found');
        $v=$r['revision'];if(!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',(string)$v)||(int)$v>9007199254740991)throw new \RuntimeException('Invalid registry revision');
        return ['revision'=>(int)$v,'registry'=>json_decode($r['registry'],true,16,JSON_THROW_ON_ERROR)];
    }
    public function advance(array $c,int $revision,array $registry):bool{
        if($revision<0||$revision>=9007199254740991)throw new \InvalidArgumentException('Invalid revision');
        return $this->run('UPDATE shared_key_lifecycle_registry SET revision=revision+1,registry=? WHERE application_id=? AND environment=? AND purpose=? AND revision=?',[json_encode($registry,JSON_THROW_ON_ERROR),...self::args($c),$revision])->rowCount()===1;
    }
}
