<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Authenticated webhook orchestration; transport is injected by the host. */
final class TelegramPhoneWebhook
{
    public function __construct(private PdoTelegramPhoneProofStore $store,private string $secret,private \Closure $requestContact,private \Closure $allowChat)
    {
        if(!TelegramContactProof::webhookAuthenticated($secret,$secret))throw new \InvalidArgumentException('Invalid webhook secret');
    }
    public function handle(string $providedSecret,array $update):bool
    {
        if(!TelegramContactProof::webhookAuthenticated($this->secret,$providedSecret))return false;
        $m=$update['message']??null;
        if(!is_array($m)||!is_array($m['chat']??null)||!is_array($m['from']??null))return false;
        $id=$m['from']['id']??null;
        if(!is_int($id)||$id<1||$id>4503599627370495||($m['chat']['type']??null)!=='private'||($m['chat']['id']??null)!==$id||($m['from']['is_bot']??null)!==false)return false;
        foreach(['forward_origin','forward_from','forward_from_chat','forward_sender_name','forward_date','is_automatic_forward','via_bot'] as $field)
            if(array_key_exists($field,$m))return false;
        $date=$m['date']??null;
        if(!is_int($date)||$date<time()-600||$date>time()+30)return false;
        $chat=(string)$id;
        if(($this->allowChat)($chat)!==true)return false;
        $updateId=$update['update_id']??null;
        if(!is_int($updateId)||!$this->store->reserveUpdate($updateId))return false;
        if(isset($m['contact']))return $this->store->proveContact($update);
        $text=$m['text']??null;
        if(!is_string($text)||!preg_match('/\A\/start ([a-f0-9]{64})\z/D',$text,$match))return false;
        if(!$this->store->claim($match[1],$chat))return false;
        try{if(($this->requestContact)($chat)===true)return true;}catch(\Throwable){}
        $this->store->releaseFailedStart($updateId,$match[1],$chat);
        return false;
    }
}
