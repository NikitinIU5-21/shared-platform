<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
final class AccountLinkService {
 public function __construct(private string $applicationId,private PdoAccountLinkStore $store,private Closure $authorize,private Closure $verifyEvidence){self::id($applicationId);}
 private static function id(mixed $v): string {
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new RuntimeException('Invalid CRM identifier');
  return $v;
 }
 public function link(array $ctx,string $contactId,string $accountId,string $evidenceId): array {
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'accountId'=>self::id($accountId),'evidenceId'=>self::id($evidenceId),'action'=>'contact.linkAccount'];
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM account link denied');
  $e=($this->verifyEvidence)($s);
  if(!is_array($e)||($e['verified']??null)!==true)throw new RuntimeException('CRM account link evidence rejected');
  foreach(['applicationId','workspaceId','contactId','accountId','evidenceId','actorId'] as $k)if(($e[$k]??null)!==$s[$k])throw new RuntimeException('CRM account link evidence rejected');
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM account link denied');
  return $this->store->linkVerified($s);
 }
}
