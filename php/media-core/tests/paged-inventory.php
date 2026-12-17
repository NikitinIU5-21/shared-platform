<?php
declare(strict_types=1);
require __DIR__.'/../src/PagedMediaInventory.php';
use SharedPlatform\Media\PagedMediaInventory;
function pageCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Paged inventory assertion failed');}
$root=sys_get_temp_dir().'/media-pages-'.bin2hex(random_bytes(8));mkdir($root,0700);
$app='app';$ids=[];for($i=0;$i<2005;$i++)$ids[]='7f4e3b2a-1c9d-4f6e-8a7b-'.str_pad(dechex($i),12,'0',STR_PAD_LEFT);
$hash=hash('sha256',$app);$dir=$root.'/'.substr($hash,0,2).'/'.$hash;mkdir($dir,0700,true);
$maintain=true;$invalid=false;$inspected=0;
$inv=new PagedMediaInventory($root,$app,function($s)use($app,$ids,&$invalid){pageCheck($s['applicationId']===$app);return $invalid?[$ids[0],$ids[0]]:array_slice(array_values(array_filter($ids,fn($x)=>$s['after']===null||strcmp($x,$s['after'])>0)),0,$s['limit']);},function()use(&$inspected){$inspected++;return ['status'=>'verified','verified'=>true,'usesKey'=>true];},fn()=>true,function()use(&$maintain){return $maintain;});
try{
    file_put_contents($dir.'/'.hash('sha256',$ids[0]).'.json','{}');
    file_put_contents($dir.'/'.hash('sha256','orphan').'.json','{}');
    file_put_contents($dir.'/.tmp-'.str_repeat('a',32),'{}');
    symlink('/nonexistent',$dir.'/link');
    $after=null;$total=0;$matched=0;$missing=0;$pages=0;
    do{$p=$inv->metadataPage('old',null,$after,200);$total+=$p['counts']['metadata'];$matched+=$p['counts']['matched'];$missing+=$p['counts']['missing'];$pages++;$after=$p['nextAfter'];if($p['done'])break;}while($after!==null&&$pages<20);
    pageCheck([$total,$matched,$missing,$pages,$inspected]===[2005,1,2004,11,1]);
    pageCheck($inv->filesystemSummary('old')===['counts'=>['files'=>2,'temporary'=>1,'unexpected'=>1],'retirementAuthorized'=>false]);
    $invalid=true;try{$inv->metadataPage('old');throw new LogicException('Expected invalid page');}catch(RuntimeException $e){pageCheck($e->getMessage()==='Invalid metadata page');}
    $maintain=false;try{$inv->filesystemSummary('old');throw new LogicException('Expected denial');}catch(RuntimeException $e){pageCheck($e->getMessage()==='Media inventory denied');}
}finally{
    $it=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
    foreach($it as $item){if($item->isDir()&&!$item->isLink())rmdir($item->getPathname());else unlink($item->getPathname());}rmdir($root);
}
