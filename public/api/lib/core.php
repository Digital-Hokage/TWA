<?php
/**
 * TWA Chennai server API — core helpers (config, HTTP, auth, database).
 *
 * Runs on the existing DirectAdmin / LiteSpeed shared host (PHP 8.0+, pdo_sqlite).
 * No Composer dependencies, so it deploys with the static export over FTP.
 *
 * Secrets and settings are NOT in this folder. They live in a private directory
 * outside the web root (default: ../twa-private next to public_html), created on first
 * use by first-run.php and split by concern so the blog connector can never read
 * payment settings:
 *   site.php       – site id, canonical URL, database path
 *   journal.php    – connector tokens (agent / editor / publisher), preview secret
 *   donations.php  – UPI recipient, presets, QR presentation, payment secrets
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

const TWA_API_VERSION = 'v1';
const TWA_DB_SCHEMA = 2;

final class ApiError extends Exception
{
    public int $status;
    public string $errorCode;
    /** @var array<string,mixed> */
    public array $details;

    /** @param array<string,mixed> $details */
    public function __construct(int $status, string $code, string $message, array $details = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->errorCode = $code;
        $this->details = $details;
    }
}

/* ───────────────────────────── Config ───────────────────────────── */

function twa_private_dir(): string
{
    $env = getenv('TWA_PRIVATE_DIR');
    if (is_string($env) && $env !== '') {
        return rtrim($env, '/\\');
    }
    // lib → api → web root → parent of web root
    return dirname(__DIR__, 3) . '/twa-private';
}

/** @return array<string,mixed> */
function twa_config(string $name): array
{
    static $cache = [];
    if (isset($cache[$name])) {
        return $cache[$name];
    }
    if (!in_array($name, ['site', 'journal', 'donations'], true)) {
        throw new ApiError(500, 'config_error', 'Unknown configuration section.');
    }
    $file = twa_private_dir() . '/' . $name . '.php';
    if (!is_file($file)) {
        $setup = 'unavailable';
        if (is_file(__DIR__ . '/first-run.php')) {
            require_once __DIR__ . '/first-run.php';
            $setup = twa_first_run(); // creates the folder on the live site if it does not exist yet
            clearstatcache();
        }
        if (!is_file($file)) {
            throw new ApiError(503, 'not_configured', 'This service is not configured on this server yet.', ['setup' => $setup]);
        }
    }
    $data = require $file;
    if (!is_array($data)) {
        throw new ApiError(503, 'not_configured', 'Configuration file is invalid.');
    }
    return $cache[$name] = $data;
}

/** @return array{site_id:string,base_url:string,db_path:string,require_https:bool,environment:string} */
function site_config(): array
{
    $c = twa_config('site');
    $siteId = (string)($c['site_id'] ?? '');
    $baseUrl = rtrim((string)($c['base_url'] ?? ''), '/');
    $dbPath = (string)($c['db_path'] ?? '');
    if ($siteId === '' || $baseUrl === '' || $dbPath === '') {
        throw new ApiError(503, 'not_configured', 'Site configuration is incomplete.');
    }
    return [
        'site_id' => $siteId,
        'base_url' => $baseUrl,
        'db_path' => $dbPath,
        'require_https' => (bool)($c['require_https'] ?? true),
        'environment' => (string)($c['environment'] ?? 'production'),
    ];
}

function web_root(): string
{
    return dirname(__DIR__, 2);
}

/* ───────────────────────────── HTTP ───────────────────────────── */

/** @param array<string,mixed> $body */
function send_json(int $status, array $body, array $headers = []): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex, nofollow');
    foreach ($headers as $k => $v) {
        header($k . ': ' . $v);
    }
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
}

/** @param array<string,mixed> $data */
function ok(array $data, int $status = 200, array $warnings = []): void
{
    $body = ['ok' => true, 'data' => $data];
    if ($warnings) {
        $body['warnings'] = array_values($warnings);
    }
    send_json($status, $body);
}

function send_error(ApiError $e): void
{
    $err = ['code' => $e->errorCode, 'message' => $e->getMessage()];
    if ($e->details) {
        $err = array_merge($err, $e->details);
    }
    send_json($e->status, ['ok' => false, 'error' => $err]);
}

function request_method(): string
{
    return strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
}

function header_value(string $name): ?string
{
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    foreach ([$key, 'REDIRECT_' . $key] as $k) {
        if (isset($_SERVER[$k]) && $_SERVER[$k] !== '') {
            return (string)$_SERVER[$k];
        }
    }
    if (function_exists('getallheaders')) {
        foreach ((array)getallheaders() as $k => $v) {
            if (strcasecmp((string)$k, $name) === 0) {
                return (string)$v;
            }
        }
    }
    return null;
}

function is_https(): bool
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    return strtolower((string)header_value('X-Forwarded-Proto')) === 'https';
}

/** Raw request body, read once. */
function raw_body(int $maxBytes = 524288): string
{
    static $raw = null;
    if ($raw !== null) {
        return $raw;
    }
    $in = fopen('php://input', 'rb');
    $data = $in ? (string)stream_get_contents($in, $maxBytes + 1) : '';
    if (strlen($data) > $maxBytes) {
        throw new ApiError(413, 'payload_too_large', 'Request body is larger than ' . $maxBytes . ' bytes.');
    }
    return $raw = $data;
}

/** @return array<string,mixed> */
function json_body(int $maxBytes = 524288): array
{
    $type = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? header_value('Content-Type') ?? ''));
    if (strpos($type, 'application/json') !== 0) {
        throw new ApiError(415, 'unsupported_media_type', 'Send the request body as application/json.');
    }
    $raw = raw_body($maxBytes);
    try {
        $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
    } catch (JsonException $e) {
        throw new ApiError(400, 'invalid_json', 'Request body is not valid JSON.');
    }
    if (!is_array($data) || ($data !== [] && is_list($data))) {
        throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object.');
    }
    return $data;
}

/** @param array<mixed> $a */
function is_list(array $a): bool
{
    $i = 0;
    foreach ($a as $k => $_) {
        if ($k !== $i++) {
            return false;
        }
    }
    return true;
}

function bearer_token(): ?string
{
    $auth = header_value('Authorization');
    if ($auth !== null && preg_match('/^\s*Bearer\s+(\S+)\s*$/i', $auth, $m)) {
        return $m[1];
    }
    // Fallback for hosts that strip the Authorization header before PHP sees it.
    $alt = header_value('X-TWA-Token');
    return ($alt !== null && $alt !== '') ? trim($alt) : null;
}

/**
 * Look up a bearer token in a list of configured credentials.
 * Tokens are never stored in plain text: config holds their SHA-256 hex digest.
 *
 * @param list<array<string,mixed>> $credentials
 * @return array<string,mixed>|null
 */
function match_token(?string $token, array $credentials): ?array
{
    if ($token === null || strlen($token) < 24 || strlen($token) > 256) {
        return null;
    }
    $digest = hash('sha256', $token);
    $found = null;
    foreach ($credentials as $cred) {
        $stored = strtolower((string)($cred['sha256'] ?? ''));
        if (strlen($stored) === 64 && hash_equals($stored, $digest)) {
            $found = $cred; // keep looping: constant-ish time across entries
        }
    }
    return $found;
}

function client_ip(): string
{
    return (string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
}

/* ───────────────────────────── Time & ids ───────────────────────────── */

function now_iso(): string
{
    return gmdate('Y-m-d\TH:i:s\Z');
}

function random_id(int $bytes = 16): string
{
    return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
}

/** Crockford-style base32 (no I, L, O, U) — readable on a phone screen. */
function random_code(int $length): string
{
    $alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    $out = '';
    $bytes = random_bytes($length);
    for ($i = 0; $i < $length; $i++) {
        $out .= $alphabet[ord($bytes[$i]) & 31];
    }
    return $out;
}

function b64url(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

function b64url_decode(string $s): ?string
{
    if (!preg_match('/^[A-Za-z0-9_-]*$/', $s)) {
        return null;
    }
    $d = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    return $d === false ? null : $d;
}

/**
 * Canonical JSON: object keys sorted recursively so the same content always hashes the same.
 * @param mixed $v
 */
function canonical_json($v): string
{
    $sort = static function ($x) use (&$sort) {
        if (is_array($x)) {
            if (!is_list($x)) {
                ksort($x, SORT_STRING);
            }
            foreach ($x as $k => $item) {
                $x[$k] = $sort($item);
            }
        }
        return $x;
    };
    return (string)json_encode($sort($v), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

/* ───────────────────────────── Database ───────────────────────────── */

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    if (!in_array('sqlite', PDO::getAvailableDrivers(), true)) {
        throw new ApiError(503, 'not_configured', 'The pdo_sqlite PHP extension is not enabled on this server.');
    }
    $path = site_config()['db_path'];
    $dir = dirname($path);
    if (!is_dir($dir)) {
        throw new ApiError(503, 'not_configured', 'The database directory does not exist.');
    }
    $pdo = new PDO('sqlite:' . $path, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_STRINGIFY_FETCHES => false,
    ]);
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec('PRAGMA foreign_keys = ON');
    migrate($pdo);
    return $pdo;
}

function migrate(PDO $pdo): void
{
    $version = (int)$pdo->query('PRAGMA user_version')->fetchColumn();
    if ($version >= TWA_DB_SCHEMA) {
        return;
    }
    $pdo->exec('BEGIN IMMEDIATE');
    try {
        $version = (int)$pdo->query('PRAGMA user_version')->fetchColumn();
        if ($version < 1) {
            $pdo->exec(<<<SQL
CREATE TABLE IF NOT EXISTS posts (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id            TEXT    NOT NULL,
  external_post_id   TEXT    NOT NULL,
  slug               TEXT    NOT NULL,
  status             TEXT    NOT NULL DEFAULT 'draft',
  latest_revision    INTEGER NOT NULL DEFAULT 0,
  published_revision INTEGER,
  published_slug     TEXT,
  first_published_at TEXT,
  published_at       TEXT,
  unpublished_at     TEXT,
  featured           INTEGER NOT NULL DEFAULT 0,
  agent_involved     INTEGER NOT NULL DEFAULT 0,
  created_by         TEXT    NOT NULL,
  created_at         TEXT    NOT NULL,
  updated_at         TEXT    NOT NULL,
  UNIQUE (site_id, external_post_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS posts_slug ON posts (site_id, slug);
CREATE INDEX IF NOT EXISTS posts_published ON posts (site_id, status, published_at);

CREATE TABLE IF NOT EXISTS revisions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id        INTEGER NOT NULL REFERENCES posts (id),
  revision       INTEGER NOT NULL,
  base_revision  INTEGER,
  schema_version TEXT    NOT NULL,
  content_json   TEXT    NOT NULL,
  content_hash   TEXT    NOT NULL,
  actor_id       TEXT    NOT NULL,
  actor_role     TEXT    NOT NULL,
  actor_type     TEXT    NOT NULL,
  submitted_by   TEXT,
  created_at     TEXT    NOT NULL,
  UNIQUE (post_id, revision)
);

CREATE TABLE IF NOT EXISTS reviews (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id              INTEGER NOT NULL REFERENCES posts (id),
  revision             INTEGER NOT NULL,
  decision             TEXT    NOT NULL,
  reviewer_name        TEXT    NOT NULL,
  reviewer_credentials TEXT,
  notes                TEXT,
  actor_id             TEXT    NOT NULL,
  created_at           TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_post ON reviews (post_id, revision);

CREATE TABLE IF NOT EXISTS slug_redirects (
  site_id    TEXT    NOT NULL,
  old_slug   TEXT    NOT NULL,
  post_id    INTEGER NOT NULL REFERENCES posts (id),
  created_at TEXT    NOT NULL,
  PRIMARY KEY (site_id, old_slug)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  realm      TEXT NOT NULL,
  actor_id   TEXT NOT NULL,
  action     TEXT NOT NULL,
  subject    TEXT,
  detail     TEXT
);

CREATE TABLE IF NOT EXISTS donation_intents (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id          TEXT    NOT NULL UNIQUE,
  client_secret_hash TEXT    NOT NULL,
  reference          TEXT    NOT NULL UNIQUE,
  amount_paise       INTEGER NOT NULL CHECK (amount_paise > 0),
  currency           TEXT    NOT NULL DEFAULT 'INR',
  payee_vpa          TEXT    NOT NULL,
  payee_name         TEXT    NOT NULL,
  campaign_label     TEXT,
  upi_uri            TEXT    NOT NULL,
  channel            TEXT    NOT NULL,
  status             TEXT    NOT NULL,
  verification       TEXT    NOT NULL DEFAULT 'unverified',
  claimed_utr        TEXT,
  claimed_at         TEXT,
  verified_at        TEXT,
  verified_txn_id    TEXT UNIQUE,
  verified_utr       TEXT,
  verified_source    TEXT,
  ip_hash            TEXT,
  created_at         TEXT    NOT NULL,
  updated_at         TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS intents_claimed_utr ON donation_intents (claimed_utr);

CREATE TABLE IF NOT EXISTS payment_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source         TEXT    NOT NULL,
  event_id       TEXT    NOT NULL,
  event_type     TEXT    NOT NULL,
  intent_id      INTEGER REFERENCES donation_intents (id),
  reference      TEXT,
  transaction_id TEXT,
  amount_paise   INTEGER,
  payload_hash   TEXT    NOT NULL,
  outcome        TEXT    NOT NULL,
  received_at    TEXT    NOT NULL,
  UNIQUE (source, event_id)
);

CREATE TABLE IF NOT EXISTS receipts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no   TEXT    NOT NULL UNIQUE,
  intent_id    INTEGER NOT NULL UNIQUE REFERENCES donation_intents (id),
  amount_paise INTEGER NOT NULL,
  issued_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       TEXT    PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits         INTEGER NOT NULL
);
SQL);
        }
        if ($version < 2) {
            // Blog Admin: staff accounts, sessions, sign-in throttling, connection activity, uploads.
            $pdo->exec(<<<SQL
CREATE TABLE IF NOT EXISTS staff_users (
  site_id              TEXT    NOT NULL,
  id                   TEXT    NOT NULL,
  email                TEXT    NOT NULL,
  name                 TEXT    NOT NULL,
  role                 TEXT    NOT NULL,
  password_hash        TEXT    NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  disabled             INTEGER NOT NULL DEFAULT 0,
  created_by           TEXT,
  created_at           TEXT    NOT NULL,
  updated_at           TEXT    NOT NULL,
  last_login_at        TEXT,
  PRIMARY KEY (site_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_users_email ON staff_users (site_id, email);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash   TEXT    PRIMARY KEY,
  site_id      TEXT    NOT NULL,
  user_id      TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS staff_sessions_user ON staff_sessions (site_id, user_id);

CREATE TABLE IF NOT EXISTS login_failures (
  site_id TEXT    NOT NULL,
  key     TEXT    NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures (site_id, key, at);

CREATE TABLE IF NOT EXISTS actor_activity (
  site_id      TEXT    NOT NULL,
  actor_id     TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL,
  last_route   TEXT    NOT NULL,
  requests     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, actor_id)
);

CREATE TABLE IF NOT EXISTS media_uploads (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id       TEXT    NOT NULL,
  src           TEXT    NOT NULL UNIQUE,
  width         INTEGER NOT NULL,
  height        INTEGER NOT NULL,
  bytes         INTEGER NOT NULL,
  original_name TEXT    NOT NULL,
  uploaded_by   TEXT    NOT NULL,
  uploaded_at   TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_log_subject ON audit_log (realm, subject, id);
SQL);
        }
        $pdo->exec('PRAGMA user_version = ' . TWA_DB_SCHEMA);
        $pdo->exec('COMMIT');
    } catch (Throwable $e) {
        $pdo->exec('ROLLBACK');
        throw $e;
    }
}

/**
 * Run $fn inside a write transaction. BEGIN IMMEDIATE takes SQLite's write lock up
 * front, so concurrent retries serialise instead of both passing a read check.
 *
 * @template T
 * @param callable():T $fn
 * @return T
 */
function tx(callable $fn)
{
    $pdo = db();
    $pdo->exec('BEGIN IMMEDIATE');
    try {
        $result = $fn($pdo);
        $pdo->exec('COMMIT');
        return $result;
    } catch (Throwable $e) {
        $pdo->exec('ROLLBACK');
        throw $e;
    }
}

/** @param array<string,mixed>|null $detail */
function audit(string $realm, string $actor, string $action, ?string $subject = null, ?array $detail = null): void
{
    $st = db()->prepare('INSERT INTO audit_log (at, realm, actor_id, action, subject, detail) VALUES (?, ?, ?, ?, ?, ?)');
    $st->execute([now_iso(), $realm, $actor, $action, $subject, $detail ? json_encode($detail, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null]);
}

/**
 * Fixed-window rate limit. Throws 429 when the bucket is exhausted.
 */
function rate_limit(string $bucket, int $limit, int $windowSeconds): void
{
    $now = time();
    tx(function (PDO $pdo) use ($bucket, $limit, $windowSeconds, $now) {
        $st = $pdo->prepare('SELECT window_start, hits FROM rate_limits WHERE bucket = ?');
        $st->execute([$bucket]);
        $row = $st->fetch();
        if (!$row || (int)$row['window_start'] + $windowSeconds <= $now) {
            $pdo->prepare('INSERT OR REPLACE INTO rate_limits (bucket, window_start, hits) VALUES (?, ?, 1)')
                ->execute([$bucket, $now]);
            return;
        }
        if ((int)$row['hits'] >= $limit) {
            throw new ApiError(429, 'rate_limited', 'Too many requests. Please wait a few minutes and try again.');
        }
        $pdo->prepare('UPDATE rate_limits SET hits = hits + 1 WHERE bucket = ?')->execute([$bucket]);
    });
}
