<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoSqlInventoryCheckpoint
{
    private string $driver;
    public function __construct(private \PDO $pdo){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    private static function args(array $c):array{$s=SqlInventoryCampaign::scope($c);return [$s['applicationId'],$s['campaignId'],$s['keyId'],$s['fenceId']];}
    private function run(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    public function ensure(array $c):void{
        $sql='INSERT INTO shared_sql_inventory_checkpoints(application_id,campaign_id,key_id,fence_id,progress) VALUES(?,?,?,?,?)';
        $sql.=$this->driver==='pgsql'?' ON CONFLICT(application_id,campaign_id) DO NOTHING':' ON DUPLICATE KEY UPDATE campaign_id=campaign_id';
        $this->run($sql,[...self::args($c),json_encode(SqlInventoryCampaign::initial(),JSON_THROW_ON_ERROR)]);
    }
    public function read(array $c):array{
        $row=$this->run('SELECT revision,progress FROM shared_sql_inventory_checkpoints WHERE application_id=? AND campaign_id=? AND key_id=? AND fence_id=?',self::args($c))->fetch(\PDO::FETCH_ASSOC);
        if(!$row)throw new \RuntimeException('SQL inventory checkpoint scope mismatch');
        $v=$row['revision'];if(!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',(string)$v)||(int)$v>9007199254740991)throw new \RuntimeException('Invalid checkpoint revision');
        return ['revision'=>(int)$v,'progress'=>json_decode($row['progress'],true,16,JSON_THROW_ON_ERROR)];
    }
    public function advance(array $c,int $revision,array $progress):bool{
        if($revision<0||$revision>=9007199254740991)throw new \InvalidArgumentException('Invalid revision');
        return $this->run('UPDATE shared_sql_inventory_checkpoints SET revision=revision+1,progress=? WHERE application_id=? AND campaign_id=? AND key_id=? AND fence_id=? AND revision=?',[json_encode($progress,JSON_THROW_ON_ERROR),...self::args($c),$revision])->rowCount()===1;
    }
}
