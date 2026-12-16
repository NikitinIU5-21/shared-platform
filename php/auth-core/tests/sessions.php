<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(1); }
require __DIR__ . '/../src/SessionStore.php';
require __DIR__ . '/../src/SessionService.php';
use SharedPlatform\Auth\SessionStore;
use SharedPlatform\Auth\SessionService;
$store = new class implements SessionStore {
    public array $records = [];
    public array $statuses = [];
    public function insert(array $record): void {
        $key = $record['applicationId'] . ':' . $record['digest'];
        if (isset($this->records[$key])) { throw new RuntimeException('Duplicate'); }
        $this->records[$key] = $record;
    }
    public function find(string $app, string $digest): ?array {
        $record=$this->records[$app . ':' . $digest]??null;
        return $record===null?null:array_merge($record,['accountStatus'=>$this->statuses[$app.':'.$record['subjectId']]??'active']);
    }
    public function revoke(string $app, string $digest): void { unset($this->records[$app . ':' . $digest]); }
};
function check(bool $ok): void { if (!$ok) { throw new RuntimeException('Session test failed'); } }
$time = 1700000000;
$clock = static function () use (&$time): int { return $time; };
$a = new SessionService($store, 'a', 60, $clock);
$b = new SessionService($store, 'b', 60, $clock);
$issued = $a->issue('user');
$token = $issued['token'];
$record = array_values($store->records)[0];
check($record['digest'] === hash('sha256', $token));
check(!in_array($token, $record, true));
check($a->verify($token) === ['subjectId' => 'user', 'expiresAt' => $issued['expiresAt']]);
$store->statuses['a:user']='disabled';
check($a->verify($token)===null);
$store->statuses['a:user']='active';
check($a->verify($token)!==null);
check($b->verify($token) === null);
$b->revoke($token);
check($a->verify($token) !== null);
$time += 59;
check($a->verify($token) !== null);
$time++;
check($a->verify($token) === null);
$second = $a->issue('user');
$a->revoke($second['token']);
check($a->verify($second['token']) === null);
check($a->verify('bad') === null);
echo "Session tests passed\n";

require __DIR__ . '/registration.php';

require __DIR__ . '/accounts.php';

require __DIR__ . '/login.php';

require __DIR__ . '/reset.php';

require __DIR__ . '/oauth-attempts.php';

require __DIR__ . '/yandex.php';

require __DIR__ . '/vk-id.php';

require __DIR__ . '/external-identities.php';
