<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
interface TelegramLinkStore
{
    /** Reserve a fresh app/bot/account/session scoped attempt; enforce quota and invalidate older attempt. */
    public function begin(array $command):?array;
    /** Reserve first private chat for an unexpired unclaimed attempt. Encrypt chat ID before persistence. */
    public function claim(array $command):bool;
    /** Atomically consume a guess and link the reserved chat on success, never reassign another user's chat. */
    public function confirm(array $command):bool;
}
