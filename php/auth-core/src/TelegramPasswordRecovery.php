<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Trusted browser recovery boundary. Binding must be recovery-specific and server-held. */
final class TelegramPasswordRecovery
{
    public function __construct(private \PDO $pdo,private string $app,private PdoTelegramPhoneProofStore $proof,
        private ProfileService $profiles,private \Closure $allow)
    {
        if(!$proof->belongsTo($app,$pdo))throw new \InvalidArgumentException('Proof scope mismatch');
    }
    public function issue(string $challenge,string $binding,string $phone):?array
    {
        if(($this->allow)($binding,$phone)!==true)return null;
        if(!preg_match('/\A\+[1-9][0-9]{6,14}\z/D',$phone))return null;
        $verified=$this->profiles->getVerifiedContact('phone',$phone);
        if($verified===null)return null;
        $context=$this->profiles->recoveryContext($verified);
        if(!isset($context['contact'])||$context['contact']['channel']!=='phone')return null;
        $token=bin2hex(random_bytes(32));$now=time();
        $this->pdo->beginTransaction();
        try{
            if($this->proof->consume($challenge,$binding,$phone,'recovery')===null||
                !(new PdoAccountStore($this->pdo))->replaceResetInTransaction([
                    'applicationId'=>$this->app,'subjectId'=>$verified['subjectId'],'digest'=>hash('sha256',$token),
                    'createdAt'=>$now,'expiresAt'=>$now+900,'contact'=>$context['contact']])){
                $this->pdo->rollBack();return null;
            }
            $this->pdo->commit();return ['token'=>$token,'expiresAt'=>$now+900];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
