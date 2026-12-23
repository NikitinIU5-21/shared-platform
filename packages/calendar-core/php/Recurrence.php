<?php
declare(strict_types=1);
namespace SharedPlatform\Calendar;
function expandWeekly(string $localStart,string $timeZone,int $count,int $durationMinutes): array {
 if(!preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/D',$localStart)||$count<1||$count>52||$durationMinutes<1||$durationMinutes>1440)throw new \InvalidArgumentException('Invalid recurrence');
 $utc=new \DateTimeZone('UTC');$zone=new \DateTimeZone($timeZone);
 $base=\DateTimeImmutable::createFromFormat('!Y-m-d\\TH:i',$localStart,$utc);
 if(!$base||$base->format('Y-m-d\\TH:i')!==$localStart)throw new \InvalidArgumentException('Invalid local date');
 $out=[];
 for($i=0;$i<$count;$i++){
  $target=$base->getTimestamp()+$i*604800;$label=gmdate('Y-m-d\\TH:i',$target);$offsets=[];
  for($h=-36;$h<=36;$h+=3){$t=new \DateTimeImmutable('@'.($target+$h*3600));$offsets[$zone->getOffset($t)]=true;}
  $matches=[];
  foreach(array_keys($offsets) as $offset){$t=$target-$offset;if((new \DateTimeImmutable('@'.$t))->setTimezone($zone)->format('Y-m-d\\TH:i')===$label)$matches[]=$t;}
  if(count($matches)!==1)throw new \RangeException('Ambiguous or nonexistent local time: '.$label);
  $out[]=['start'=>gmdate('Y-m-d\\TH:i:s',$matches[0]).'.000Z','end'=>gmdate('Y-m-d\\TH:i:s',$matches[0]+$durationMinutes*60).'.000Z'];
 }
 return $out;
}
