<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class AccountLifecycle
{
    public function __construct(private string $applicationId,private AccountLifecycleStore $store,private \Closure $authorize,private \Closure $canErase)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid lifecycle application');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function validRequest(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private function scope(string $subjectId,string $action,mixed $context):array
    {
        if(!self::validId($subjectId))throw new \InvalidArgumentException('Invalid lifecycle subject');
        $scope=['applicationId'=>$this->applicationId,'subjectId'=>$subjectId];
        if(($this->authorize)($scope+['action'=>$action,'context'=>$context])!==true)throw new \RuntimeException('Account lifecycle forbidden');
        return $scope;
    }
    public function exportMetadata(string $subjectId,mixed $context):?array{return $this->store->exportMetadata($this->scope($subjectId,'export',$context));}
    public function beginDeletion(string $subjectId,mixed $context):?array{return $this->store->freeze($this->scope($subjectId,'begin_deletion',$context)+['requestId'=>bin2hex(random_bytes(32))]);}
    public function getDeletion(string $subjectId,mixed $context):?array{return $this->store->getRequest($this->scope($subjectId,'get_deletion',$context));}
    public function finalizeDeletion(string $subjectId,string $requestId,mixed $context):array
    {
        if(!self::validRequest($requestId))throw new \InvalidArgumentException('Invalid deletion request');
        $target=$this->scope($subjectId,'finalize_deletion',$context);$current=$this->store->getRequest($target);
        if(($current['requestId']??null)!==$requestId||($current['accountStatus']??null)!=='disabled')return ['erased'=>false,'reason'=>'request_not_found'];
        if(($this->canErase)($target+['requestId'=>$requestId,'context'=>$context])!==true)return ['erased'=>false,'reason'=>'cleanup_or_retention_pending'];
        return $this->store->erase($target+['requestId'=>$requestId])?['erased'=>true]:['erased'=>false,'reason'=>'request_changed_or_held'];
    }
}
