<?php
declare(strict_types=1);
require dirname(__DIR__,2).'/vendor/autoload.php';
$symbols=[
    ['class','SharedPlatform\\Security\\Envelope'],
    ['class','SharedPlatform\\Security\\KeyProvider'],
    ['class','SharedPlatform\\Security\\EnvelopeRotation'],
    ['class','SharedPlatform\\Security\\CsrfProtection'],
    ['class','SharedPlatform\\Security\\RateLimiter'],
    ['class','SharedPlatform\\Security\\AuditLogger'],
    ['class','SharedPlatform\\Security\\PdoRateLimitStore'],
    ['class','SharedPlatform\\Security\\PdoAuditStore'],
    ['class','SharedPlatform\\Auth\\AccountRegistration'],
    ['interface','SharedPlatform\\Auth\\AccountStore'],
    ['class','SharedPlatform\\Auth\\SessionService'],
    ['interface','SharedPlatform\\Auth\\SessionStore'],
    ['interface','SharedPlatform\\Auth\\ExternalSessionStore'],
    ['class','SharedPlatform\\Auth\\PdoAccountStore'],
    ['interface','SharedPlatform\\Auth\\OAuthProviderAdapter'],
    ['class','SharedPlatform\\Auth\\ExternalLoginService'],
    ['class','SharedPlatform\\Auth\\GoogleIdProvider'],
    ['class','SharedPlatform\\Auth\\AppleIdProvider'],
    ['class','SharedPlatform\\Notification\\NotificationService'],
    ['class','SharedPlatform\\Notification\\NotificationQueue'],
    ['class','SharedPlatform\\Notification\\NotificationWorker'],
    ['class','SharedPlatform\\Notification\\PdoNotificationQueueStore'],
    ['interface','SharedPlatform\\Backup\\BackupStorage'],
    ['class','SharedPlatform\\Backup\\BackupStorageRouter'],
    ['class','SharedPlatform\\Backup\\ReceiverBackupStorage'],
    ['class','SharedPlatform\\Backup\\BackupChunkCodec'],
    ['class','SharedPlatform\\Backup\\BackupManifestCodec'],
    ['class','SharedPlatform\\Backup\\BackupProducer'],
    ['class','SharedPlatform\\Backup\\PdoBackupCatalog'],
    ['class','SharedPlatform\\Backup\\BackupRecoveryPassport'],
    ['interface','SharedPlatform\\Backup\\RecoveryPassportStorage'],
    ['class','SharedPlatform\\Backup\\PassportDistributor'],
    ['class','SharedPlatform\\Media\\MediaService'],
    ['interface','SharedPlatform\\Media\\MediaObjectStore'],
    ['interface','SharedPlatform\\Media\\MediaMetadataStore'],
    ['class','SharedPlatform\\Media\\FilesystemMediaObjectStore'],
    ['class','SharedPlatform\\Media\\PdoMediaMetadataStore'],
];
foreach($symbols as [$kind,$symbol]){
    $loaded=$kind==='interface'?interface_exists($symbol):class_exists($symbol);
    if(!$loaded)throw new RuntimeException('Composer autoload failed for '.$symbol);
}
echo 'Shared Platform Composer autoload passed ('.count($symbols).' symbols)'.PHP_EOL;
