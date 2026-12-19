<?php
declare(strict_types=1);
require __DIR__.'/../src/MediaQuotaReverseAudit.php';
use SharedPlatform\Media\MediaQuotaReverseAudit;
$ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
$list=fn($r)=>array_values(array_slice(array_filter($ids,fn($id)=>$r['after']===null||strcmp($id,$r['after'])>0),0,$r['limit']));
$meta=fn($a,$id)=>['applicationId'=>$a,'objectId'=>$id,'ownerId'=>'owner','sizeBytes'=>10,'status'=>'active'];
$quota=fn($r)=>$r['objectId']===$ids[1]?['objectId'=>$ids[1],'sizeBytes'=>10,'state'=>'committed']:null;
$audit=new MediaQuotaReverseAudit('app',$list,$meta,$quota,fn()=>true,fn()=>true);
$a=$audit->run(['ownerId'=>'owner','limit'=>1]);$b=$audit->run(['ownerId'=>'owner','limit'=>1,'after'=>$a['nextAfter']]);
if($a['done']||$a['entries'][0]['category']!=='metadata_without_quota'||!$b['done']||$b['entries'][0]['category']!=='quota_present'||$a['repairPerformed'])throw new RuntimeException('Reverse audit failed');
echo "PHP reverse audit passed\n";
