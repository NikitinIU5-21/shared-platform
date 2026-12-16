<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PdoSessionStore implements ExternalSessionStore
{
    public function __construct(private \PDO $pdo)
    {
        if ($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) !== 'mysql' ||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE) !== \PDO::ERRMODE_EXCEPTION ||
            (bool) $pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)) {
            throw new \InvalidArgumentException('Expected MySQL PDO with exception mode and native prepares');
        }
    }

    private function execute(string $sql, array $params): \PDOStatement
    {
        $statement = $this->pdo->prepare($sql);
        $statement->execute($params);
        return $statement;
    }

    private static function asTime(mixed $value): int
    {
        if (!is_int($value) && (!is_string($value) || !preg_match('/\A[0-9]{1,16}\z/D', $value))) {
            throw new \UnexpectedValueException('Invalid DB timestamp');
        }
        if ($value < 0 || $value > 9007199254740991) {
            throw new \UnexpectedValueException('Invalid DB timestamp');
        }
        return (int) $value;
    }

    public function insert(array $record): void
    {
        $this->execute('INSERT INTO shared_auth_sessions (application_id, digest, subject_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
            [$record['applicationId'], $record['digest'], $record['subjectId'], $record['createdAt'], $record['expiresAt']]);
    }


    private function transaction(callable $fn):mixed
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested session transaction is not supported');
        $this->pdo->beginTransaction();
        try{$result=$fn();$this->pdo->commit();return $result;}
        catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }

    public function insertForExternalIdentity(array $record,string $provider,string $providerSubject):bool
    {
        return $this->transaction(function()use($record,$provider,$providerSubject):bool{
            $account=$this->execute('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE',
                [$record['applicationId'],$record['subjectId']])->fetchColumn();
            if($account!=='active')return false;
            $identity=$this->execute('SELECT subject_id FROM shared_auth_external_identities WHERE application_id=? AND provider=? AND provider_subject=? FOR UPDATE',
                [$record['applicationId'],$provider,$providerSubject])->fetchColumn();
            if($identity!==$record['subjectId'])return false;
            $this->insert($record);
            return true;
        });
    }

    public function find(string $applicationId, string $digest): ?array
    {
        $row = $this->execute('SELECT s.application_id, s.digest, s.subject_id, s.created_at, s.expires_at, a.status AS account_status FROM shared_auth_sessions s INNER JOIN shared_auth_accounts a ON a.application_id=s.application_id AND a.subject_id=s.subject_id WHERE s.application_id = ? AND s.digest = ?',
            [$applicationId, $digest])->fetch(\PDO::FETCH_ASSOC);
        if ($row === false) { return null; }
        return ['applicationId' => $row['application_id'], 'digest' => $row['digest'],
            'subjectId' => $row['subject_id'], 'accountStatus' => $row['account_status'], 'createdAt' => self::asTime($row['created_at']),
            'expiresAt' => self::asTime($row['expires_at'])];
    }

    public function revoke(string $applicationId, string $digest): void
    {
        $this->execute('DELETE FROM shared_auth_sessions WHERE application_id = ? AND digest = ?', [$applicationId, $digest]);
    }

    public function revokeSubject(string $applicationId, string $subjectId): int
    {
        return $this->execute('DELETE FROM shared_auth_sessions WHERE application_id = ? AND subject_id = ?', [$applicationId, $subjectId])->rowCount();
    }

    public function purgeExpired(string $applicationId, int $now): int
    {
        if ($now < 0 || $now > 9007199254740991) { throw new \InvalidArgumentException('Invalid timestamp'); }
        return $this->execute('DELETE FROM shared_auth_sessions WHERE application_id = ? AND expires_at <= ?', [$applicationId, $now])->rowCount();
    }
}
