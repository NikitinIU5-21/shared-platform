<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class CombinedKeyInventory
{
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function nat(mixed $v):bool{return is_int($v)&&$v>=0&&$v<=9007199254740991;}
    private static function decimal(mixed $v):bool{return is_string($v)&&preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',$v)===1&&(int)$v<=9007199254740991;}
    private static function indexed(mixed $rows,array $names):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)!==count($names))throw new \RuntimeException('Invalid inventory report');
        $out=[];foreach($rows as $row){
            if(!is_array($row)||!in_array($row['source']??null,$names,true)||isset($out[$row['source']]))throw new \RuntimeException('Invalid inventory report');
            $out[$row['source']]=$row;
        }return $out;
    }
    private static function naturals(mixed $c,array $fields):void{
        if(!is_array($c))throw new \RuntimeException('Invalid inventory counts');
        foreach($fields as $k)if(!self::nat($c[$k]??null))throw new \RuntimeException('Invalid inventory counts');
    }
    public static function summarize(mixed $metadata,mixed $sql,mixed $media):array{
        $blockers=[];$flag=function(string $name,bool $condition)use(&$blockers){if($condition&&!in_array($name,$blockers,true))$blockers[]=$name;};
        try{
            $sources=PdoPagedSqlInventory::sources();
            if(($metadata['coverage']??null)!=='partial'||($metadata['authenticated']??null)!==false)throw new \RuntimeException('Invalid metadata report');
            $m=self::indexed($metadata['counts']??null,[...$sources,'mediaCurrent','mediaPending']);
            foreach($m as $c){
                foreach(['total','matches','unknown'] as $k)if(!self::decimal($c[$k]??null))throw new \RuntimeException('Invalid metadata counts');
                if((int)$c['matches']+(int)$c['unknown']>(int)$c['total'])throw new \RuntimeException('Invalid metadata counts');
                $flag('metadataReferences',$c['matches']!=='0');$flag('metadataUnknown',$c['unknown']!=='0');
            }
            if(($sql['coverage']??null)!=='partial'||($sql['retirementAuthorized']??null)!==false||($sql['phase']??null)!=='complete')$blockers[]='sqlIncomplete';
            else{
                $s=self::indexed($sql['counts']??null,$sources);$complete=true;
                foreach($s as $c){
                    self::naturals($c,['total','verified','matches','unknown']);
                    if($c['total']-$c['verified']!==$c['unknown']||$c['matches']>$c['verified'])throw new \RuntimeException('Invalid SQL counts');
                    $flag('sqlUnknown',$c['unknown']!==0);$flag('sqlReferences',$c['matches']!==0);$complete=$complete&&$c['unknown']===0;
                    $raw=$m[$c['source']];$flag('sqlCountMismatch',(string)$c['total']!==$raw['total']||(string)$c['matches']!==$raw['matches']);
                }
                if(($sql['complete']??null)!==$complete)throw new \RuntimeException('Invalid SQL completion');
            }
            if(($media['retirementAuthorized']??null)!==false||($media['phase']??null)!=='complete')$blockers[]='mediaIncomplete';
            else{
                $c=$media['counts']??null;$f=$media['filesystem']??null;
                self::naturals($c,['metadata','matched','missing','verified','pending','failed','usesKey']);self::naturals($f,['files','temporary','unexpected']);
                if(!self::nat($media['orphan']??null)||$c['metadata']-$c['matched']!==$c['missing']||$c['matched']-$c['verified']!==$c['failed']||$c['pending']>$c['verified']||$c['usesKey']>$c['verified']||$f['files']-$c['matched']!==$media['orphan'])throw new \RuntimeException('Invalid media counts');
                $clean=!array_filter([$media['orphan'],$f['temporary'],$f['unexpected'],$c['missing'],$c['pending'],$c['failed']],fn($n)=>$n!==0);
                if(($media['clean']??null)!==$clean)throw new \RuntimeException('Invalid media completion');
                $flag('mediaUnclean',!$clean);$flag('mediaReferences',$c['usesKey']!==0);
                $flag('mediaCountMismatch',(string)$c['metadata']!==$m['mediaCurrent']['total']||$m['mediaPending']['total']!=='0'||(string)$c['usesKey']!==$m['mediaCurrent']['matches']);
            }
        }catch(\Throwable){$flag('invalidEvidence',true);}
        return ['coverage'=>'shared-envelope-only','sharedEnvelopeChecksClear'=>$blockers===[],'blockers'=>$blockers,'retirementAuthorized'=>false];
    }
    public function __construct(private \Closure $readMetadata,private \Closure $readSql,private \Closure $readMedia,private \Closure $authorize,private \Closure $canMaintain){}
    public function inspect(array $input):array{
        $scope=KeyLifecycle::scope($input);
        foreach(['keyId','fenceId'] as $k)if(!self::id($input[$k]??null,128))throw new \InvalidArgumentException('Invalid combined inventory scope');
        foreach(['sqlCampaignId','mediaCampaignId'] as $k)if(!is_string($input[$k]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$input[$k]))throw new \InvalidArgumentException('Invalid combined inventory scope');
        $scope+=array_intersect_key($input,array_flip(['keyId','fenceId','sqlCampaignId','mediaCampaignId']));
        $scope+=['actor'=>$input['actor']??null,'action'=>'combined_key_inventory'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Combined inventory denied');};
        $read=function(\Closure $f)use($scope){try{return $f($scope);}catch(\Throwable){return null;}};
        $gate();$metadata=$read($this->readMetadata);
        $gate();$sql=$read($this->readSql);
        $gate();$media=$read($this->readMedia);
        $gate();return self::summarize($metadata,$sql,$media);
    }
}
