<?php
declare(strict_types=1);

namespace SharedPlatform\Security;

final class Envelope
{
    public const MAX_BYTES = 10 * 1024 * 1024;

    private static function aad(string $keyId, array $context): string
    {
        if (!preg_match('/\A[\x21-\x7e]{1,128}\z/D', $keyId)) {
            throw new \InvalidArgumentException('Invalid key ID');
        }
        $parts = [1, $keyId];
        foreach (['applicationId', 'ownerId', 'objectId'] as $name) {
            $value = $context[$name] ?? null;
            if (!is_string($value) || !preg_match('/\A[\x21-\x7e]{1,256}\z/D', $value)) {
                throw new \InvalidArgumentException('Invalid context');
            }
            $parts[] = $value;
        }
        return json_encode($parts, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    }

    private static function key(string $key): void
    {
        if (strlen($key) !== 32) {
            throw new \InvalidArgumentException('Expected 32-byte key');
        }
    }

    private static function decode(mixed $value, int $max, ?int $exact = null): string
    {
        if (!is_string($value) || strlen($value) > 4 * intdiv($max + 2, 3)) {
            throw new \InvalidArgumentException('Invalid envelope');
        }
        $bytes = base64_decode($value, true);
        if ($bytes === false || base64_encode($bytes) !== $value || strlen($bytes) > $max ||
            ($exact !== null && strlen($bytes) !== $exact)) {
            throw new \InvalidArgumentException('Invalid envelope');
        }
        return $bytes;
    }

    public static function encrypt(string $bytes, string $key, string $keyId, array $context): array
    {
        self::key($key);
        if (strlen($bytes) > self::MAX_BYTES) {
            throw new \InvalidArgumentException('Invalid input size');
        }
        $aad = self::aad($keyId, $context);
        $iv = random_bytes(12);
        $tag = '';
        $ciphertext = openssl_encrypt($bytes, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $aad, 16);
        if ($ciphertext === false || strlen($tag) !== 16) {
            throw new \RuntimeException('Encryption failed');
        }
        return ['version' => 1, 'keyId' => $keyId, 'iv' => base64_encode($iv),
            'tag' => base64_encode($tag), 'data' => base64_encode($ciphertext)];
    }

    public static function decrypt(array $envelope, string $key, string $keyId, array $context): string
    {
        self::key($key);
        if (($envelope['version'] ?? null) !== 1 || ($envelope['keyId'] ?? null) !== $keyId) {
            throw new \InvalidArgumentException('Invalid envelope version or key ID');
        }
        $aad = self::aad($keyId, $context);
        $iv = self::decode($envelope['iv'] ?? null, 12, 12);
        $tag = self::decode($envelope['tag'] ?? null, 16, 16);
        $data = self::decode($envelope['data'] ?? null, self::MAX_BYTES);
        $plaintext = openssl_decrypt($data, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $aad);
        if ($plaintext === false) {
            throw new \RuntimeException('Authentication failed');
        }
        return $plaintext;
    }
}
