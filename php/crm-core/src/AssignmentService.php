<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
final class AssignmentService {
 public function __construct(private string $applicationId,private PdoAssignmentStore $store,private Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/',$v))throw new RuntimeException('Invalid CRM identifier');
  return $v;
 }
 public function set(array $ctx,string $contactId,?string $assigneeId,int $expectedRevision):array{
  if($expectedRevision<0||$expectedRevision>=9007199254740991)throw new RuntimeException('Invalid CRM assignment revision');
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'assigneeId'=>$assigneeId===null?null:self::id($assigneeId),'expectedRevision'=>$expectedRevision,'action'=>'contact.assign'];
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM assignment denied');
  return $this->store->setAssignment($s);
 }
}
