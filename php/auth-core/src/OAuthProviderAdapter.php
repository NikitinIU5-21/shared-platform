<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface OAuthProviderAdapter
{
    /** Build the provider's fixed HTTPS authorization URL from a server-side OAuth attempt. */
    public function authorizationUrl(array $attempt):string;
    /** Exchange a callback response using only server-side verifier/nonce values from the consumed attempt. */
    public function authenticateResponse(array $response,array $attempt):array;
}
