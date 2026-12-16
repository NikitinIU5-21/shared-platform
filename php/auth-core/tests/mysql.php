<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require __DIR__ . '/../src/SessionStore.php';
require __DIR__ . '/../src/SessionService.php';
require __DIR__ . '/../src/require_once __DIR__.'/../src/ExternalSessionStore.php';
PdoSessionStore.php';
use SharedPlatform\Auth\PdoSessionStore;
use SharedPlatform\Auth\SessionService;

function check(bool $ok): void { if (!$ok) { throw new RuntimeException('MySQL session test failed'); } }
$dsn = getenv('TEST_MYSQL_DSN');
if (!$dsn) { throw new RuntimeException('TEST_MYSQL_DSN required'); }
$connect = static fn() => new PDO($dsn, getenv('TEST_MYSQL_USER'), getenv('TEST_MYSQL_PASSWORD'),
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]);
$pdo = $connect();
$pdo->exec(file_get_contents(__DIR__ . '/../../../database/mysql/001_sessions.sql'));
$now = 1700000000;
$clock = static function () use (&$now): int { return $now; };
$store = new PdoSessionStore($pdo);
$a = new SessionService($store, 'app', 60, $clock);
$b = new SessionService($store, 'App', 60, $clock);
$first = $a->issue("user'1");
$second = $a->issue("user'1");
$other = $b->issue("user'1");
$reopened = new SessionService(new PdoSessionStore($connect()), 'app', 60, $clock);
check($reopened->verify($first['token'])['subjectId'] === "user'1");
check($b->verify($first['token']) === null);
$rows = $pdo->query('SELECT * FROM shared_auth_sessions')->fetchAll(PDO::FETCH_ASSOC);
check(count($rows) === 3);
foreach ($rows as $row) { check(!in_array($first['token'], $row, true)); }
$record = $store->find('app', hash('sha256', $first['token']));
try { $store->insert($record); throw new RuntimeException('Duplicate accepted'); }
catch (PDOException $e) { check($e->getCode() === '23000'); }
check($store->revokeSubject('app', "user'1") === 2);
check($a->verify($first['token']) === null);
check($a->verify($second['token']) === null);
check($b->verify($other['token']) !== null);
$expired = $a->issue('expired');
$now += 60;
check($a->verify($expired['token']) === null);
check($store->purgeExpired('app', $now) === 1);
check((int) $pdo->query('SELECT COUNT(*) FROM shared_auth_sessions')->fetchColumn() === 1);
$b->revoke($other['token']);
check($b->verify($other['token']) === null);
echo "MySQL session integration passed\n";
