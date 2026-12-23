<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Staff accounts for the site's own Blog Admin (contract.json → accounts): email + password
 * sign-in, expiring session tokens, one-time passwords for new accounts and resets, sign-in
 * throttling, and admin-only account management. Storage is the site's StaffStore.
 */
final class Accounts
{
    public const SESSION_PREFIX = 'jks_';
    private const OTP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    /** bcrypt (cost 10, PHP's default) of a random value nobody kept: verified when no account matches. */
    private const DUMMY_HASH = '$2y$10$QPtCz8cfEbgzSBAOy6KhWOnG8JbHQjlVUWMfroOHi.dCfRaYThbCu';

    private Site $site;
    private Contract $contract;
    private StaffStore $staff;
    private Store $store;
    /** @var array<string,mixed> */
    private array $config;

    /**
     * @param array<string,mixed> $config site settings: session_ttl_seconds, bootstrap_admins
     *   (list of {email, name, password_hash}: seeded as admins with must_change_password on their
     *   first sign-in if no account with that email exists yet; generate with the site's secrets tool).
     *   Instead of email + password_hash an entry may hold {name, claim_sha256, expires}: claim_sha256
     *   is claimDigest(email, one-time password), so the settings name no one; expires is YYYY-MM-DD (UTC).
     */
    public function __construct(Site $site, Contract $contract, StaffStore $staff, Store $store, array $config = [])
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->staff = $staff;
        $this->store = $store;
        $this->config = $config;
    }

    /** @return array<string,mixed> contract.json → accounts */
    private function rules(): array
    {
        return (array)($this->contract->raw()['accounts'] ?? []);
    }

    public function sessionTtl(): int
    {
        $r = $this->rules()['session_ttl_seconds'];
        $ttl = (int)($this->config['session_ttl_seconds'] ?? $r['default']);
        return max((int)$r['min'], min((int)$r['max'], $ttl));
    }

    /** @return list<string> */
    public function roles(): array
    {
        return array_values((array)$this->rules()['roles']);
    }

    public static function isSessionToken(string $token): bool
    {
        return strncmp($token, self::SESSION_PREFIX, strlen(self::SESSION_PREFIX)) === 0;
    }

    private static function digest(string $token): string
    {
        return hash('sha256', $token);
    }

    public static function normaliseEmail(string $email): string
    {
        return strtolower(trim($email));
    }

    public static function validEmail(string $email): bool
    {
        return strlen($email) <= 254 && (bool)preg_match('/^[^\s@<>()"\',;:]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/', $email);
    }

    /** A readable one-time password, e.g. "Kp7mQ-x3tRw-9bNcz-H2vLe" (20 characters + dashes). */
    public function oneTimePassword(): string
    {
        $n = (int)($this->rules()['one_time_password_length'] ?? 20);
        $chars = '';
        $max = strlen(self::OTP_ALPHABET) - 1;
        for ($i = 0; $i < $n; $i++) {
            $chars .= self::OTP_ALPHABET[random_int(0, $max)];
        }
        return implode('-', str_split($chars, 5));
    }

    /** @return array<string,mixed> what staff and admins may see about an account (never the hash) */
    public static function publicUser(array $u): array
    {
        return [
            'id' => (string)$u['id'],
            'actor_id' => 'staff:' . $u['id'],
            'email' => (string)$u['email'],
            'name' => (string)$u['name'],
            'role' => (string)$u['role'],
            'must_change_password' => (bool)$u['must_change_password'],
            'disabled' => (bool)$u['disabled'],
            'created_by' => $u['created_by'] ?? null,
            'created_at' => $u['created_at'] ?? null,
            'updated_at' => $u['updated_at'] ?? null,
            'last_login_at' => $u['last_login_at'] ?? null,
        ];
    }

    /**
     * The connector actor for a session token, or null when it is unknown, expired or the account
     * is disabled. Includes must_change_password so Auth can hold back everything else.
     * @return array<string,mixed>|null
     */
    public function resolveSession(string $token): ?array
    {
        $hash = self::digest($token);
        $s = $this->staff->findSession($hash);
        if ($s === null) {
            return null;
        }
        if ((int)$s['expires_at'] <= time()) {
            $this->staff->deleteSession($hash);
            return null;
        }
        $u = $this->staff->findUser((string)$s['user_id']);
        if ($u === null || !empty($u['disabled'])) {
            $this->staff->deleteSession($hash);
            return null;
        }
        $last = strtotime((string)($s['last_seen_at'] ?? '')) ?: 0;
        if (time() - $last > 60) {
            $this->staff->touchSession($hash, Util::now());
        }
        $roles = $this->contract->roles();
        $role = (string)$u['role'];
        if (!isset($roles[$role])) {
            return null;
        }
        return [
            'actor_id' => 'staff:' . $u['id'],
            'role' => $role,
            'type' => 'human',
            'label' => (string)$u['name'],
            'permissions' => array_values($roles[$role]),
            'via' => 'session',
            'user_id' => (string)$u['id'],
            'session_hash' => $hash,
            'session_expires_at' => gmdate('Y-m-d\TH:i:s\Z', (int)$s['expires_at']),
            'must_change_password' => (bool)$u['must_change_password'],
        ];
    }

    /** @return array{token:string,expires_at:string} */
    private function openSession(string $userId): array
    {
        $token = self::SESSION_PREFIX . Util::b64url(random_bytes(32));
        $exp = time() + $this->sessionTtl();
        $now = Util::now();
        $this->staff->insertSession([
            'token_hash' => self::digest($token),
            'user_id' => $userId,
            'created_at' => $now,
            'last_seen_at' => $now,
            'expires_at' => $exp,
        ]);
        return ['token' => $token, 'expires_at' => gmdate('Y-m-d\TH:i:s\Z', $exp)];
    }

    /** Digest of a first-admin claim. The one-time password must be long and random (≥ 100 bits). */
    public static function claimDigest(string $email, string $oneTimePassword): string
    {
        return hash('sha256', self::normaliseEmail($email) . "\n" . $oneTimePassword);
    }

    /** Seed a configured bootstrap admin the first time they sign in. */
    private function bootstrap(string $email, string $password): ?array
    {
        foreach ((array)($this->config['bootstrap_admins'] ?? []) as $b) {
            if (!is_array($b)) {
                continue;
            }
            if (isset($b['claim_sha256'])) {
                $expires = strtotime((string)($b['expires'] ?? '') . ' 23:59:59 UTC');
                if ($expires === false || $expires < time() || !self::validEmail($email) || !hash_equals(strtolower((string)$b['claim_sha256']), self::claimDigest($email, $password))) {
                    continue;
                }
                $hash = password_hash($password, PASSWORD_DEFAULT);
            } elseif (self::normaliseEmail((string)($b['email'] ?? '')) === $email) {
                $hash = (string)($b['password_hash'] ?? '');
            } else {
                continue;
            }
            $name = trim((string)($b['name'] ?? ''));
            // bcrypt from any tool ($2a$/$2b$/$2y$, which password_get_info only knows as $2y$) or argon2.
            if ($hash === '' || (password_get_info($hash)['algo'] === null && !preg_match('/^\$2[aby]\$\d{2}\$[.\/A-Za-z0-9]{53}$/', $hash)) || $name === '') {
                return null;
            }
            $now = Util::now();
            $user = [
                'id' => $this->newHandle($name),
                'email' => $email,
                'name' => mb_substr($name, 0, 80),
                'role' => 'admin',
                'password_hash' => $hash,
                'must_change_password' => true,
                'disabled' => false,
                'created_by' => 'bootstrap',
                'created_at' => $now,
                'updated_at' => $now,
                'last_login_at' => null,
            ];
            $this->staff->insertUser($user);
            $this->store->audit('bootstrap', 'user.create', 'user:' . $user['id'], ['role' => 'admin', 'name' => $user['name']]);
            return $user;
        }
        return null;
    }

    /**
     * @param array<string,mixed> $body {email, password}
     * @return array<string,mixed>
     */
    public function signIn(array $body, string $ip): array
    {
        $email = self::normaliseEmail(is_string($body['email'] ?? null) ? $body['email'] : '');
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        if ($email === '' || $password === '') {
            throw new ApiError(422, 'validation_failed', 'Enter your email address and password.', ['fields' => array_values(array_filter([
                $email === '' ? ['path' => '$.email', 'message' => 'Required.'] : null,
                $password === '' ? ['path' => '$.password', 'message' => 'Required.'] : null,
            ]))]);
        }
        $lock = (array)$this->rules()['lockout'];
        $window = (int)$lock['window_seconds'];
        $since = time() - $window;
        $emailKey = 'email:' . hash('sha256', $email);
        $ipKey = 'ip:' . hash('sha256', $ip);
        if ($this->staff->countFailures($emailKey, $since) >= (int)$lock['max_failures'] || $this->staff->countFailures($ipKey, $since) >= (int)$lock['max_failures_per_ip']) {
            throw new ApiError(429, 'rate_limited', 'Too many failed sign-in attempts. Wait ' . (int)ceil($window / 60) . ' minutes and try again, or ask an admin to reset your password.', ['retry_after_seconds' => $window]);
        }

        // A failed attempt is recorded and committed, then reported: throwing inside the
        // transaction would roll the failure record (and so the lockout) back.
        $result = $this->store->transaction(function () use ($email, $password, $emailKey, $ipKey) {
            $u = $this->staff->findUserByEmail($email) ?? $this->bootstrap($email, $password);
            // One bcrypt verification whether or not the account exists, so timing does not
            // reveal which emails have accounts. DUMMY_HASH is a hash of a discarded random value.
            $ok = password_verify($password, $u !== null ? (string)$u['password_hash'] : self::DUMMY_HASH);
            if ($u === null || !$ok || !empty($u['disabled'])) {
                $at = time();
                $this->staff->recordFailure($emailKey, $at);
                $this->staff->recordFailure($ipKey, $at);
                if ($u !== null) {
                    $this->store->audit('staff:' . $u['id'], 'session.sign_in_failed', 'user:' . $u['id'], !empty($u['disabled']) ? ['disabled' => true] : []);
                }
                return null;
            }
            $this->staff->clearFailures($emailKey);
            $now = Util::now();
            $fields = ['last_login_at' => $now];
            if (password_needs_rehash((string)$u['password_hash'], PASSWORD_DEFAULT)) {
                $fields['password_hash'] = password_hash($password, PASSWORD_DEFAULT);
            }
            $this->staff->updateUser((string)$u['id'], $fields);
            $s = $this->openSession((string)$u['id']);
            $this->store->audit('staff:' . $u['id'], 'session.sign_in', 'user:' . $u['id'], []);
            return $s + ['user' => self::publicUser(array_merge($u, $fields))];
        });
        if ($result === null) {
            throw new ApiError(401, 'invalid_credentials', 'That email and password do not match an active account.');
        }
        return $result;
    }

    /** @param array<string,mixed> $actor */
    public function signOut(array $actor): void
    {
        if (($actor['via'] ?? '') !== 'session') {
            return;
        }
        $this->staff->deleteSession((string)$actor['session_hash']);
        $this->store->audit((string)$actor['actor_id'], 'session.sign_out', 'user:' . $actor['user_id'], []);
    }

    /** @param array<string,mixed> $actor */
    public function current(array $actor): array
    {
        if (($actor['via'] ?? '') !== 'session') {
            return ['via' => 'token', 'actor' => $actor['actor_id'], 'role' => $actor['role'], 'label' => $actor['label']];
        }
        $u = $this->staff->findUser((string)$actor['user_id']);
        return ['via' => 'session', 'expires_at' => $actor['session_expires_at'], 'user' => self::publicUser((array)$u)];
    }

    private function checkPassword(string $password, string $email, string $field): void
    {
        $r = $this->rules();
        $min = (int)$r['password_min_length'];
        $max = (int)$r['password_max_length'];
        $len = mb_strlen($password);
        $msg = null;
        if ($len < $min) {
            $msg = "Use at least $min characters. A few unrelated words make a strong, memorable password.";
        } elseif ($len > $max) {
            $msg = "Use at most $max characters.";
        } elseif (strcasecmp($password, $email) === 0 || (strlen($local = (string)strstr($email, '@', true)) >= 4 && stripos($password, $local) !== false)) {
            $msg = 'Do not use your email address in your password.';
        } elseif (count(array_unique(mb_str_split($password))) < 5) {
            $msg = 'Use a less repetitive password.';
        }
        if ($msg !== null) {
            throw new ApiError(422, 'validation_failed', $msg, ['fields' => [['path' => $field, 'message' => $msg]]]);
        }
    }

    /**
     * Choose a new password. Required after a one-time password; signs out other sessions and
     * replaces the current session token.
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body {current_password, new_password}
     * @return array<string,mixed>
     */
    public function changePassword(array $actor, array $body): array
    {
        if (($actor['via'] ?? '') !== 'session') {
            throw new ApiError(403, 'forbidden', 'Connector tokens have no password. Sign in with a staff account.');
        }
        $current = is_string($body['current_password'] ?? null) ? $body['current_password'] : '';
        $new = is_string($body['new_password'] ?? null) ? $body['new_password'] : '';
        return $this->store->transaction(function () use ($actor, $current, $new) {
            $u = $this->staff->findUser((string)$actor['user_id']);
            if ($u === null || !password_verify($current, (string)$u['password_hash'])) {
                throw new ApiError(422, 'validation_failed', 'Your current password is not correct.', ['fields' => [['path' => '$.current_password', 'message' => 'Not correct.']]]);
            }
            if ($new === $current) {
                throw new ApiError(422, 'validation_failed', 'Choose a password different from the current one.', ['fields' => [['path' => '$.new_password', 'message' => 'Must differ from the current password.']]]);
            }
            $this->checkPassword($new, (string)$u['email'], '$.new_password');
            $now = Util::now();
            $this->staff->updateUser((string)$u['id'], ['password_hash' => password_hash($new, PASSWORD_DEFAULT), 'must_change_password' => false, 'updated_at' => $now]);
            $this->staff->deleteUserSessions((string)$u['id']);
            $s = $this->openSession((string)$u['id']);
            $this->store->audit((string)$actor['actor_id'], 'user.password_change', 'user:' . $u['id'], []);
            return $s + ['user' => self::publicUser((array)$this->staff->findUser((string)$u['id']))];
        });
    }

    private function newHandle(string $name): string
    {
        $ascii = function_exists('iconv') ? (string)@iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $name) : $name;
        $base = trim((string)preg_replace('/[^a-z0-9]+/', '-', strtolower($ascii)), '-');
        $base = substr($base !== '' ? $base : 'staff', 0, 40);
        $id = $base;
        for ($i = 2; $this->staff->findUser($id) !== null; $i++) {
            $id = $base . '-' . $i;
        }
        return $id;
    }

    /** @return list<array<string,mixed>> */
    public function listUsers(): array
    {
        return array_map([self::class, 'publicUser'], $this->staff->listUsers());
    }

    /**
     * @param array<string,mixed> $actor an admin
     * @param array<string,mixed> $body {email, name, role}
     * @return array{user:array<string,mixed>,one_time_password:string}
     */
    public function createUser(array $actor, array $body): array
    {
        $email = self::normaliseEmail(is_string($body['email'] ?? null) ? $body['email'] : '');
        $name = trim(is_string($body['name'] ?? null) ? $body['name'] : '');
        $role = is_string($body['role'] ?? null) ? $body['role'] : '';
        $fields = [];
        if (!self::validEmail($email)) $fields[] = ['path' => '$.email', 'message' => 'Enter a valid email address.'];
        if (mb_strlen($name) < 2 || mb_strlen($name) > 80) $fields[] = ['path' => '$.name', 'message' => '2–80 characters.'];
        if (!in_array($role, $this->roles(), true)) $fields[] = ['path' => '$.role', 'message' => 'One of ' . implode(', ', $this->roles()) . '.'];
        if ($fields) {
            throw new ApiError(422, 'validation_failed', 'Check the highlighted fields.', ['fields' => $fields]);
        }
        return $this->store->transaction(function () use ($actor, $email, $name, $role) {
            if ($this->staff->findUserByEmail($email) !== null) {
                throw new ApiError(409, 'user_exists', 'An account with this email already exists. Reset its password instead.');
            }
            $otp = $this->oneTimePassword();
            $now = Util::now();
            $user = [
                'id' => $this->newHandle($name),
                'email' => $email,
                'name' => $name,
                'role' => $role,
                'password_hash' => password_hash($otp, PASSWORD_DEFAULT),
                'must_change_password' => true,
                'disabled' => false,
                'created_by' => (string)$actor['actor_id'],
                'created_at' => $now,
                'updated_at' => $now,
                'last_login_at' => null,
            ];
            $this->staff->insertUser($user);
            $this->store->audit((string)$actor['actor_id'], 'user.create', 'user:' . $user['id'], ['role' => $role, 'name' => $name]);
            return ['user' => self::publicUser($user), 'one_time_password' => $otp];
        });
    }

    /**
     * @param array<string,mixed> $actor an admin
     * @param array<string,mixed> $body {name?, role?, disabled?}
     * @return array<string,mixed>
     */
    public function updateUser(array $actor, string $id, array $body): array
    {
        return $this->store->transaction(function () use ($actor, $id, $body) {
            $u = $this->staff->findUser($id);
            if ($u === null) {
                throw new ApiError(404, 'not_found', 'No such account.');
            }
            $self = ($actor['user_id'] ?? null) === $id;
            $set = [];
            if (array_key_exists('name', $body)) {
                $name = trim(is_string($body['name']) ? $body['name'] : '');
                if (mb_strlen($name) < 2 || mb_strlen($name) > 80) {
                    throw new ApiError(422, 'validation_failed', 'Name must be 2–80 characters.', ['fields' => [['path' => '$.name', 'message' => '2–80 characters.']]]);
                }
                $set['name'] = $name;
            }
            if (array_key_exists('role', $body)) {
                if (!in_array($body['role'], $this->roles(), true)) {
                    throw new ApiError(422, 'validation_failed', 'Role must be one of ' . implode(', ', $this->roles()) . '.', ['fields' => [['path' => '$.role', 'message' => 'Unknown role.']]]);
                }
                if ($self && $body['role'] !== 'admin') {
                    throw new ApiError(403, 'forbidden', 'You cannot remove your own admin role. Ask another admin.');
                }
                $set['role'] = $body['role'];
            }
            if (array_key_exists('disabled', $body)) {
                if (!is_bool($body['disabled'])) {
                    throw new ApiError(422, 'validation_failed', 'disabled must be true or false.');
                }
                if ($self && $body['disabled']) {
                    throw new ApiError(403, 'forbidden', 'You cannot disable your own account.');
                }
                $set['disabled'] = $body['disabled'];
            }
            if (!$set) {
                return self::publicUser($u);
            }
            $set['updated_at'] = Util::now();
            $this->staff->updateUser($id, $set);
            if (!empty($set['disabled']) || (isset($set['role']) && $set['role'] !== $u['role'])) {
                $this->staff->deleteUserSessions($id);
            }
            $detail = array_intersect_key($set, array_flip(['name', 'role', 'disabled']));
            $this->store->audit((string)$actor['actor_id'], 'user.update', 'user:' . $id, $detail);
            return self::publicUser((array)$this->staff->findUser($id));
        });
    }

    /**
     * @param array<string,mixed> $actor an admin
     * @return array{user:array<string,mixed>,one_time_password:string}
     */
    public function resetPassword(array $actor, string $id): array
    {
        return $this->store->transaction(function () use ($actor, $id) {
            $u = $this->staff->findUser($id);
            if ($u === null) {
                throw new ApiError(404, 'not_found', 'No such account.');
            }
            $otp = $this->oneTimePassword();
            $this->staff->updateUser($id, ['password_hash' => password_hash($otp, PASSWORD_DEFAULT), 'must_change_password' => true, 'updated_at' => Util::now()]);
            $this->staff->deleteUserSessions($id);
            $this->staff->clearFailures('email:' . hash('sha256', (string)$u['email']));
            $this->store->audit((string)$actor['actor_id'], 'user.password_reset', 'user:' . $id, []);
            return ['user' => self::publicUser((array)$this->staff->findUser($id)), 'one_time_password' => $otp];
        });
    }

    /** @return array<string,string> actor id => display name, for revision and activity lists */
    public function names(): array
    {
        $out = [];
        foreach ($this->staff->listUsers() as $u) {
            $out['staff:' . $u['id']] = (string)$u['name'];
        }
        return $out;
    }
}
