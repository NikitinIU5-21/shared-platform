<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class SqlInventoryCampaign
{
    private const FIELDS=['total','verified','matches','unknown'];
    public function __construct(private PdoSqlInventoryCheckpoint $store,private \Closure $page,private \Closure $authorize,private \Closure $canMaintain){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function nat(mixed $v):bool{return is_int($v)&&$v>=0&&$v<=9007199254740991;}
    public static function scope(array $c):array{
        foreach(['applicationId'=>256,'keyId'=>128,'fenceId'=>128] as $k=>$max)if(!self::id($c[$k]??null,$max))throw new \InvalidArgumentException('Invalid SQL inventory campaign scope');
        if(!is_string($c['campaignId']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c['campaignId']))throw new \InvalidArgumentException('Invalid SQL inventory campaign scope');
        return ['applicationId'=>$c['applicationId'],'campaignId'=>$c['campaignId'],'keyId'=>$c['keyId'],'fenceId'=>$c['fenceId']];
    }
    private static function zero(string $source):array{return ['source'=>$source,'total'=>0,'verified'=>0,'matches'=>0,'unknown'=>0];}
    private static function counts(mixed $c,string $source):array{
        if(!is_array($c)||($c['source']??null)!==$source)throw new \RuntimeException('Invalid SQL inventory counts');
        $out=['source'=>$source];foreach(self::FIELDS as $k){if(!self::nat($c[$k]??null))throw new \RuntimeException('Invalid SQL inventory counts');$out[$k]=$c[$k];}
        if($out['total']-$out['verified']!==$out['unknown']||$out['matches']>$out['verified'])throw new \RuntimeException('Invalid SQL inventory counts');
        return $out;
    }
    private static function cursorValid(mixed $c,string $source):bool{
        $bot=str_starts_with($source,'telegram')||str_starts_with($source,'max');$chunk=$source==='streamChunks';
        return is_array($c)&&array_is_list($c)&&count($c)===($bot||$chunk?2:1)&&self::id($c[0],256)&&(!($bot||$chunk)||($chunk?self::nat($c[1])&&$c[1]<=255:self::id($c[1],256)));
    }
    private static function later(array $a,array $b):bool{
        foreach($a as $i=>$v)if($v!==$b[$i])return is_int($v)?$v>$b[$i]:strcmp($v,$b[$i])>0;
        return false;
    }
    public static function initial():array{return ['version'=>1,'index'=>0,'after'=>null,'counts'=>array_map(self::zero(...),PdoPagedSqlInventory::sources())];}
    private static function validate(array $p):array{
        $sources=PdoPagedSqlInventory::sources();$i=$p['index']??null;$after=$p['after']??null;
        if(($p['version']??null)!==1||!self::nat($i)||$i>count($sources)||!array_key_exists('after',$p)||!is_array($p['counts']??null)||!array_is_list($p['counts'])||count($p['counts'])!==count($sources)||!($after===null||$i<count($sources)&&self::cursorValid($after,$sources[$i])))throw new \RuntimeException('Invalid SQL inventory progress');
        $rows=[];foreach($sources as $j=>$s)$rows[]=self::counts($p['counts'][$j],$s);
        for($j=$i;$j<count($rows);$j++){
            if($j===$i&&$after!==null){if($rows[$j]['total']===0)throw new \RuntimeException('Invalid SQL inventory progress');}
            elseif($rows[$j]['total']!==0)throw new \RuntimeException('Invalid SQL inventory progress');
        }
        return ['version'=>1,'index'=>$i,'after'=>$after,'counts'=>$rows];
    }
    private static function report(array $p,bool $advanced):array{
        $sources=PdoPagedSqlInventory::sources();$done=$p['index']===count($sources);
        return ['coverage'=>'partial','phase'=>$done?'complete':'scanning','source'=>$done?null:$sources[$p['index']],'counts'=>$p['counts'],'complete'=>$done&&!array_filter($p['counts'],fn($c)=>$c['unknown']!==0),'advanced'=>$advanced,'retirementAuthorized'=>false];
    }
    public function step(array $input):array{
        $c=self::scope($input);$limit=$input['limit']??20;$actor=$input['actor']??null;
        if(!is_int($limit)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid SQL inventory limit');
        $gate=function()use($c,$actor){$s=$c+['actor'=>$actor,'action'=>'sql_inventory_campaign'];if(($this->authorize)($s)!==true||($this->canMaintain)($s)!==true)throw new \RuntimeException('SQL inventory campaign denied');};
        $gate();$this->store->ensure($c);$row=$this->store->read($c);$p=self::validate($row['progress']);$sources=PdoPagedSqlInventory::sources();
        if($p['index']===count($sources)){$gate();return self::report($p,false);}
        $source=$sources[$p['index']];$result=($this->page)($c+['source'=>$source,'after'=>$p['after'],'limit'=>$limit,'actor'=>$actor]);
        $add=self::counts($result['counts']??null,$source);$done=$result['done']??null;$next=$result['nextAfter']??null;
        if(($result['coverage']??null)!=='partial'||($result['retirementAuthorized']??null)!==false||!is_bool($done)||!array_key_exists('nextAfter',$result)||$add['total']>$limit||($done?($next!==null||$add['total']>=$limit):(!self::cursorValid($next,$source)||$add['total']!==$limit||$p['after']!==null&&!self::later($next,$p['after']))))throw new \RuntimeException('Invalid SQL inventory page result');
        $i=$p['index'];foreach(self::FIELDS as $k)$p['counts'][$i][$k]+=$add[$k];
        $p['index']+=$done?1:0;$p['after']=$next;$p=self::validate($p);
        $gate();if($row['revision']>=9007199254740991)throw new \RuntimeException('SQL inventory revision exhausted');
        if(!$this->store->advance($c,$row['revision'],$p))return ['phase'=>'conflict','advanced'=>false,'retirementAuthorized'=>false];
        return self::report($p,true);
    }
}
