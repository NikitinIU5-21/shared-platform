<?php
declare(strict_types=1);
// CLI only; synthetic test bridge. Never deploy as a web endpoint.
if (PHP_SAPI !== 'cli') { exit(1); }
require __DIR__ . '/../src/Envelope.php';
use SharedPlatform\Security\Envelope;
try {
    $in = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
    $key = base64_decode($in['key'], true);
    if ($key === false) { throw new RuntimeException('Invalid key'); }
    $result = match ($in['operation']) {
        'encrypt' => Envelope::encrypt(base64_decode($in['bytes'], true), $key, $in['keyId'], $in['context']),
        'decrypt' => base64_encode(Envelope::decrypt($in['envelope'], $key, $in['keyId'], $in['context'])),
        default => throw new RuntimeException('Unknown operation')
    };
    echo json_encode($result, JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fwrite(STDERR, "Operation rejected\n");
    exit(1);
}
