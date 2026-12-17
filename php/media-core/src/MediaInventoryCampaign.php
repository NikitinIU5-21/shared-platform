<?php
declare(strict_types=1);
namespace SharedPlatform\Media;

final class MediaInventoryCampaign
{
    private const NAMES=['metadata','matched','missing','verified','pending','failed','usesKey'];
    private const FS=['files','temporary','unexpected'];
    private const MAX=9007199254740991;
    public function __construct(private PdoInventoryCheckpoint $store,private \Closure $metadataPage,private \Closure $filesystemSummary,private \Closure $authorize,private \Closure $canMaintain){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function uuid(mixed $v):bool{return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;}
    public static function scope(array $c):array{
        foreach(['applicationId'=>256,'keyId'=>128,'fenceId'=>128] as $k=>$max)if(!self::id($c[$k]??null,$max))throw new \InvalidArgumentException('Invalid inventory campaign scope');
        if(!is_string($c['campaignId']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c['campaignId']))throw new \InvalidArgumentException('Invalid inventory campaign scope');
        return array_intersect_key($c,array_flip(['applicationId','campaignId','keyId','fenceId']));
    }
    private static function counts(mixed $v,array $fields):array{
        $out=[];foreach($fields as $k){$n=$v[$k]??null;if(!is_int($n)||$n<0||$n>self::MAX)throw new \RuntimeException('Invalid inventory counts');$out[$k]=$n;}return $out;
    }
    private static function meta(mixed $v):array{
        $c=self::counts($v,self::NAMES);
        if($c['metadata']-$c['matched']!==$c['missing']||$c['matched']-$c['verified']!==$c['failed']||$c['pending']>$c['verified']||$c['usesKey']>$c['verified'])throw new \RuntimeException('Inconsistent inventory counts');return $c;
    }
    public static function initial():array{return ['phase'=>'metadata','after'=>null,'counts'=>array_fill_keys(self::NAMES,0),'filesystem'=>null];}
    private static function validate(array $p):array{
        if(!in_array($p['phase']??null,['metadata','filesystem','complete'],true)||!array_key_exists('after',$p)||($p['after']!==null&&!self::uuid($p['after']))||($p['phase']!=='metadata'&&$p['after']!==null)||!array_key_exists('filesystem',$p)||($p['phase']!=='complete'&&$p['filesystem']!==null))throw new \RuntimeException('Invalid inventory progress');
        $c=self::meta($p['counts']??null);$fs=$p['phase']==='complete'?self::counts($p['filesystem'],self::FS):null;
        if($fs!==null&&$fs['files']<$c['matched'])throw new \RuntimeException('Inconsistent filesystem inventory');
        return ['phase'=>$p['phase'],'after'=>$p['after'],'counts'=>$c,'filesystem'=>$fs];
    }
    private static function report(array $p):array{
        $r=['phase'=>$p['phase'],'counts'=>$p['counts'],'retirementAuthorized'=>false];
        if($p['phase']==='complete'){$fs=$p['filesystem'];$c=$p['counts'];$o=$fs['files']-$c['matched'];$r+=['filesystem'=>$fs,'orphan'=>$o,'clean'=>max($o,$fs['temporary'],$fs['unexpected'],$c['missing'],$c['pending'],$c['failed'])===0];}return $r;
    }
    public function step(array $input):array{
        $c=self::scope($input);$limit=$input['limit']??50;if(!is_int($limit)||$limit<1||$limit>200)throw new \InvalidArgumentException('Invalid inventory limit');
        $actor=$input['actor']??null;$scope=$c+['actor'=>$actor,'action'=>'media_inventory_campaign'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Inventory campaign denied');};
        $gate();$this->store->ensure($c);$row=$this->store->read($c);$p=self::validate($row['progress']);
        if($p['phase']==='complete'){$gate();return self::report($p)+['advanced'=>false];}
        if($p['phase']==='metadata'){
            $page=($this->metadataPage)(['keyId'=>$c['keyId'],'actor'=>$actor,'after'=>$p['after'],'limit'=>$limit]);
            $add=self::meta($page['counts']??null);$done=$page['done']??null;$after=$page['nextAfter']??null;
            if($add['metadata']>$limit||!is_bool($done)||!array_key_exists('nextAfter',$page)||($done?$after!==null:(!self::uuid($after)||($p['after']!==null&&strcmp($after,$p['after'])<=0)||$add['metadata']!==$limit)))throw new \RuntimeException('Invalid inventory page result');
            $total=[];foreach(self::NAMES as $k)$total[$k]=$p['counts'][$k]+$add[$k];
            $next=['phase'=>$done?'filesystem':'metadata','after'=>$after,'counts'=>self::meta($total),'filesystem'=>null];
        }else{$fs=($this->filesystemSummary)(['keyId'=>$c['keyId'],'actor'=>$actor]);$next=array_replace($p,['phase'=>'complete','filesystem'=>self::counts($fs['counts']??null,self::FS)]);}
        $next=self::validate($next);$gate();
        if(!$this->store->advance($c,$row['revision'],$next))return ['phase'=>'conflict','advanced'=>false,'retirementAuthorized'=>false];
        return self::report($next)+['advanced'=>true];
    }
}
