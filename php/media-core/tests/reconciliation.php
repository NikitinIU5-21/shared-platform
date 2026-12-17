<?php
declare(strict_types=1);
require __DIR__.'/../src/MediaReconciliation.php';
use SharedPlatform\Media\MediaReconciliation;
function reconCheck(bool $ok):void{if(!$ok)throw new RuntimeException('Reconciliation assertion failed');}
$root=sys_get_temp_dir().'/media-recon-'.bin2hex(random_bytes(8));mkdir($root,0700);
$app='app';$a='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';$b='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ac';$c='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ad';
$hash=hash('sha256',$app);$dir=$root.'/'.substr($hash,0,2).'/'.$hash;mkdir($dir,0700,true);
$ids=[$a,$b];$allow=true;$maintain=true;$inspected=0;
$run=new MediaReconciliation($root,$app,function($s)use(&$ids,$app){reconCheck($s['applicationId']===$app);return array_slice($ids,0,$s['limit']);},function($s)use(&$inspected,$a){reconCheck($s['objectId']===$a);$inspected++;return ['status'=>'pending','verified'=>true,'usesKey'=>true];},function()use(&$allow){return $allow;},function()use(&$maintain){return $maintain;});
try{
    file_put_contents($dir.'/'.hash('sha256',$a).'.json','{}');
    file_put_contents($dir.'/'.hash('sha256',$c).'.json','{}');
    file_put_contents($dir.'/.tmp-'.str_repeat('a',32),'{}');
    symlink('/nonexistent',$dir.'/link');
    reconCheck($run->run('old')===['complete'=>true,'counts'=>['metadata'=>2,'files'=>2,'matched'=>1,'missing'=>1,'orphan'=>1,'temporary'=>1,'unexpected'=>1,'verified'=>1,'pending'=>1,'failed'=>0,'usesKey'=>1],'clean'=>false,'retirementAuthorized'=>false]);
    reconCheck($inspected===1);
    reconCheck($run->run('old',null,1)===['complete'=>false,'reason'=>'metadata_limit']);
    reconCheck($run->run('old',null,2)===['complete'=>false,'reason'=>'filesystem_limit']);
    $allow=false;try{$run->run('old');throw new LogicException('Expected denial');}catch(RuntimeException $e){reconCheck($e->getMessage()==='Media reconciliation denied');}
    $allow=true;$maintain=false;try{$run->run('old');throw new LogicException('Expected denial');}catch(RuntimeException $e){reconCheck($e->getMessage()==='Media reconciliation denied');}
    $maintain=true;$ids=[$a,$a];try{$run->run('old');throw new LogicException('Expected invalid inventory');}catch(RuntimeException $e){reconCheck($e->getMessage()==='Invalid metadata inventory');}
}finally{
    $it=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
    foreach($it as $item){if($item->isDir()&&!$item->isLink())rmdir($item->getPathname());else unlink($item->getPathname());}rmdir($root);
}
