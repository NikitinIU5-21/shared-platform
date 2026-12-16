<?php
declare(strict_types=1);
// CLI only; synthetic test bridge. Never deploy as a web endpoint.
if (PHP_SAPI !== 'cli') { exit(1); }
require __DIR__ . '/../src/Envelope.php';
require __DIR__ . '/../src/KeyProvider.php';
require __DIR__ . '/../src/EnvelopeRotation.php';
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\EnvelopeRotation;
try {
    $in = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
    $key = base64_decode($in['key'], true);
    if ($key === false) { throw new RuntimeException('Invalid key'); }
    $result = match ($in['operation']) {
        'encrypt' => Envelope::encrypt(base64_decode($in['bytes'], true), $key, $in['keyId'], $in['context']),
        'decrypt' => base64_encode(Envelope::decrypt($in['envelope'], $key, $in['keyId'], $in['context'])),
        'rotate' => EnvelopeRotation::rotate($in['envelope'], new KeyProvider($in['activeKeyId'],
            static function(string $id) use ($in): string {
                $encoded=$in['keys'][$id]??null;
                $decoded=is_string($encoded)?base64_decode($encoded,true):false;
                if($decoded===false)throw new RuntimeException('Key unavailable');
                return $decoded;
            }), $in['context']),
        default => throw new RuntimeException('Unknown operation')
    };
    echo json_encode($result, JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fwrite(STDERR, "Operation rejected\n");
    exit(1);
}
