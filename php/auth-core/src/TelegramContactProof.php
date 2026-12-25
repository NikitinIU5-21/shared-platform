<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Validate a contact update only after authenticating the webhook transport.
 * Challenge binding and atomic consumption belong to the caller.
 */
final class TelegramContactProof
{
    public static function matches(array $update, string $expectedPhone, string $expectedUserId): bool
    {
        $message=$update['message']??null;
        if(!is_array($message)||($message['chat']['type']??null)!=='private')return false;
        foreach(['forward_origin','forward_from','forward_from_chat','forward_sender_name','forward_date','is_automatic_forward','via_bot'] as $field)
            if(array_key_exists($field,$message))return false;
        $sender=$message['from']['id']??null;
        $contact=$message['contact']??null;
        if(!is_int($sender)||$sender<=0||!is_array($contact)||($contact['user_id']??null)!==$sender
            ||($message['chat']['id']??null)!==$sender||(string)$sender!==$expectedUserId
            ||($message['from']['is_bot']??null)!==false)return false;
        $phone=$contact['phone_number']??null;
        if(!is_string($phone)||!preg_match('/^\\+?[1-9][0-9]{6,14}$/D',$phone)
            ||!preg_match('/^\\+[1-9][0-9]{6,14}$/D',$expectedPhone))return false;
        return hash_equals($expectedPhone,'+'.ltrim($phone,'+'));
    }

    public static function webhookAuthenticated(string $expectedSecret, string $providedSecret): bool
    {
        return strlen($expectedSecret)>=32 && strlen($expectedSecret)<=256
            && preg_match('/^[A-Za-z0-9_-]+$/D',$expectedSecret)===1
            && hash_equals($expectedSecret,$providedSecret);
    }
}
