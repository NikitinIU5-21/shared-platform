<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
interface OAuthProviderAdapter
{
    public function authorizationUrl(array $attempt):string;
    public function authenticateResponse(array $response,array $attempt):array;
}
