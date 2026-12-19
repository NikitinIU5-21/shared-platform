<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlKeyProvider.php';
use SharedPlatform\Backup\BackupControlKeyProvider as Provider;
$scope=['applicationId'=>'synthetic','environment'=>'test','purpose'=>'backup-control-catalog-v1'];
$version=1;$revoked=false;
$row=static function(int $v)use($scope,&$version,&$revoked):array{return $scope+['keyId'=>'control','version'=>$v,'state'=>$v===$version?'active':($revoked?'revoked':'decrypt-only'),'key'=>str_repeat(chr($v),32)];};
$p=new Provider(static function()use(&$version,$row){return $row($version);},static fn($s,$id,$v)=>$row($v));
if($p->active($scope)['version']!==1)throw new RuntimeException('Initial key mismatch');
$version=2;
if($p->active($scope)['version']!==2||$p->resolve($scope,'control',1)['key']!==str_repeat(chr(1),32))throw new RuntimeException('Rotation mismatch');
$reject=static function(Closure $f):void{try{$f();}catch(InvalidArgumentException|RuntimeException){return;}throw new LogicException('Invalid key accepted');};
$reject(fn()=>$p->resolve($scope,'other',1));
$reject(fn()=>$p->active(array_replace($scope,['environment'=>'other'])));
$reject(fn()=>$p->resolve($scope,'control',0));
$revoked=true;
$reject(fn()=>$p->resolve($scope,'control',1));
if($p->resolve($scope,'control',2)['version']!==2)throw new RuntimeException('Active key unavailable');
