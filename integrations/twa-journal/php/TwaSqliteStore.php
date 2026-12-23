<?php
/**
 * TWA Journal — database adapter: journal-kit's Store on TWA's SQLite database.
 * Uses the posts / revisions / reviews / slug_redirects / audit_log tables that
 * api/lib/core.php creates (TWA_DB_SCHEMA 1), scoped to this site_id, and — as the kit's
 * optional StaffStore — the staff_users / staff_sessions / login_failures / actor_activity
 * tables (TWA_DB_SCHEMA 2) for Blog Admin accounts.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

final class TwaSqliteStore implements \JournalKit\Store, \JournalKit\StaffStore
{
    private const POST_COLUMNS = [
        'slug', 'status', 'latest_revision', 'published_revision', 'published_slug', 'first_published_at',
        'published_at', 'unpublished_at', 'featured', 'agent_involved', 'updated_at',
    ];

    private string $siteId;
    /** @var array<string,int> external id => row id */
    private array $ids = [];

    public function __construct(string $siteId)
    {
        $this->siteId = $siteId;
    }

    public function transaction(callable $fn)
    {
        return tx(static fn(PDO $pdo) => $fn());
    }

    /** @param array<string,mixed> $r */
    private function post(array $r): array
    {
        $this->ids[(string)$r['external_post_id']] = (int)$r['id'];
        return [
            'external_post_id' => (string)$r['external_post_id'],
            'slug' => (string)$r['slug'],
            'status' => (string)$r['status'],
            'latest_revision' => (int)$r['latest_revision'],
            'published_revision' => $r['published_revision'] !== null ? (int)$r['published_revision'] : null,
            'published_slug' => $r['published_slug'] !== null ? (string)$r['published_slug'] : null,
            'first_published_at' => $r['first_published_at'],
            'published_at' => $r['published_at'],
            'unpublished_at' => $r['unpublished_at'],
            'featured' => (bool)$r['featured'],
            'agent_involved' => (bool)$r['agent_involved'],
            'created_by' => (string)$r['created_by'],
            'created_at' => (string)$r['created_at'],
            'updated_at' => (string)$r['updated_at'],
        ];
    }

    private function id(string $externalId): ?int
    {
        if (!isset($this->ids[$externalId])) {
            $st = db()->prepare('SELECT id FROM posts WHERE site_id = ? AND external_post_id = ?');
            $st->execute([$this->siteId, $externalId]);
            $id = $st->fetchColumn();
            if ($id === false) {
                return null;
            }
            $this->ids[$externalId] = (int)$id;
        }
        return $this->ids[$externalId];
    }

    private function requireId(string $externalId): int
    {
        $id = $this->id($externalId);
        if ($id === null) {
            throw new RuntimeException("Unknown post $externalId");
        }
        return $id;
    }

    public function findPost(string $externalId): ?array
    {
        $st = db()->prepare('SELECT * FROM posts WHERE site_id = ? AND external_post_id = ?');
        $st->execute([$this->siteId, $externalId]);
        $r = $st->fetch();
        return $r ? $this->post($r) : null;
    }

    public function findPostByPublishedSlug(string $slug): ?array
    {
        $st = db()->prepare('SELECT * FROM posts WHERE site_id = ? AND published_slug = ?');
        $st->execute([$this->siteId, $slug]);
        $r = $st->fetch();
        return $r ? $this->post($r) : null;
    }

    public function slugOwner(string $slug, ?string $exceptExternalId): ?string
    {
        $except = $exceptExternalId !== null ? ($this->id($exceptExternalId) ?? 0) : 0;
        $st = db()->prepare('SELECT external_post_id FROM posts WHERE site_id = ? AND id != ? AND (slug = ? OR published_slug = ?) LIMIT 1');
        $st->execute([$this->siteId, $except, $slug, $slug]);
        $owner = $st->fetchColumn();
        if ($owner !== false) {
            return (string)$owner;
        }
        $st = db()->prepare('SELECT p.external_post_id FROM slug_redirects s JOIN posts p ON p.id = s.post_id WHERE s.site_id = ? AND s.old_slug = ? AND s.post_id != ?');
        $st->execute([$this->siteId, $slug, $except]);
        $owner = $st->fetchColumn();
        return $owner !== false ? (string)$owner : null;
    }

    public function insertPost(array $post): void
    {
        $pdo = db();
        $pdo->prepare('INSERT INTO posts (site_id, external_post_id, slug, status, latest_revision, published_revision, published_slug, first_published_at, published_at, unpublished_at, featured, agent_involved, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $this->siteId, $post['external_post_id'], $post['slug'], $post['status'], $post['latest_revision'],
                $post['published_revision'], $post['published_slug'], $post['first_published_at'], $post['published_at'],
                $post['unpublished_at'], $post['featured'] ? 1 : 0, $post['agent_involved'] ? 1 : 0,
                $post['created_by'], $post['created_at'], $post['updated_at'],
            ]);
        $this->ids[(string)$post['external_post_id']] = (int)$pdo->lastInsertId();
    }

    public function updatePost(string $externalId, array $fields): void
    {
        $sets = [];
        $args = [];
        foreach ($fields as $k => $v) {
            if (!in_array($k, self::POST_COLUMNS, true)) {
                throw new InvalidArgumentException("Unknown post field $k");
            }
            $sets[] = "$k = ?";
            $args[] = is_bool($v) ? ($v ? 1 : 0) : $v;
        }
        if (!$sets) {
            return;
        }
        $args[] = $this->requireId($externalId);
        db()->prepare('UPDATE posts SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($args);
    }

    public function listPosts(?string $status, int $limit): array
    {
        $sql = 'SELECT * FROM posts WHERE site_id = ?';
        $args = [$this->siteId];
        if ($status !== null) {
            $sql .= ' AND status = ?';
            $args[] = $status;
        }
        $st = db()->prepare($sql . ' ORDER BY updated_at DESC, id DESC LIMIT ' . max(1, $limit));
        $st->execute($args);
        return array_map(fn($r) => $this->post($r), $st->fetchAll());
    }

    public function listPublished(int $limit): array
    {
        $st = db()->prepare("SELECT * FROM posts WHERE site_id = ? AND status = 'published' ORDER BY first_published_at DESC, id DESC LIMIT " . max(1, $limit));
        $st->execute([$this->siteId]);
        return array_map(fn($r) => $this->post($r), $st->fetchAll());
    }

    public function insertRevision(string $externalId, array $revision): void
    {
        $json = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE;
        db()->prepare('INSERT INTO revisions (post_id, revision, base_revision, schema_version, content_json, content_hash, actor_id, actor_role, actor_type, submitted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $this->requireId($externalId), $revision['revision'], $revision['base_revision'], $revision['schema_version'],
                json_encode($revision['content'], $json), $revision['content_hash'],
                $revision['actor_id'], $revision['actor_role'], $revision['actor_type'],
                $revision['submitted_by'] ? json_encode($revision['submitted_by'], $json) : null,
                $revision['created_at'],
            ]);
    }

    /** @param array<string,mixed> $r */
    private function revision(array $r, bool $withContent): array
    {
        $out = [
            'revision' => (int)$r['revision'],
            'base_revision' => $r['base_revision'] !== null ? (int)$r['base_revision'] : null,
            'actor_id' => (string)$r['actor_id'],
            'actor_role' => (string)$r['actor_role'],
            'actor_type' => (string)$r['actor_type'],
            'submitted_by' => $r['submitted_by'] ? json_decode((string)$r['submitted_by'], true) : null,
            'content_hash' => (string)$r['content_hash'],
            'created_at' => (string)$r['created_at'],
        ];
        if ($withContent) {
            $out['schema_version'] = (string)$r['schema_version'];
            $out['content'] = json_decode((string)$r['content_json'], true, 64, JSON_THROW_ON_ERROR);
        }
        return $out;
    }

    public function findRevision(string $externalId, int $revision): ?array
    {
        $id = $this->id($externalId);
        if ($id === null) {
            return null;
        }
        $st = db()->prepare('SELECT * FROM revisions WHERE post_id = ? AND revision = ?');
        $st->execute([$id, $revision]);
        $r = $st->fetch();
        return $r ? $this->revision($r, true) : null;
    }

    public function listRevisions(string $externalId): array
    {
        $st = db()->prepare('SELECT revision, base_revision, actor_id, actor_role, actor_type, submitted_by, content_hash, created_at FROM revisions WHERE post_id = ? ORDER BY revision');
        $st->execute([$this->requireId($externalId)]);
        return array_map(fn($r) => $this->revision($r, false), $st->fetchAll());
    }

    public function insertReview(string $externalId, array $review): void
    {
        db()->prepare('INSERT INTO reviews (post_id, revision, decision, reviewer_name, reviewer_credentials, notes, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $this->requireId($externalId), $review['revision'], $review['decision'], $review['reviewer_name'],
                $review['reviewer_credentials'], $review['notes'], $review['actor_id'], $review['created_at'],
            ]);
    }

    /** @param array<string,mixed> $r */
    private static function review(array $r): array
    {
        return [
            'revision' => (int)$r['revision'],
            'decision' => (string)$r['decision'],
            'reviewer_name' => (string)$r['reviewer_name'],
            'reviewer_credentials' => $r['reviewer_credentials'],
            'notes' => $r['notes'],
            'actor_id' => (string)$r['actor_id'],
            'created_at' => (string)$r['created_at'],
        ];
    }

    public function latestReview(string $externalId, int $revision): ?array
    {
        $id = $this->id($externalId);
        if ($id === null) {
            return null;
        }
        $st = db()->prepare('SELECT * FROM reviews WHERE post_id = ? AND revision = ? ORDER BY id DESC LIMIT 1');
        $st->execute([$id, $revision]);
        $r = $st->fetch();
        return $r ? self::review($r) : null;
    }

    public function listReviews(string $externalId): array
    {
        $st = db()->prepare('SELECT * FROM reviews WHERE post_id = ? ORDER BY id');
        $st->execute([$this->requireId($externalId)]);
        return array_map(static fn($r) => self::review($r), $st->fetchAll());
    }

    public function putRedirect(string $oldSlug, string $externalId): void
    {
        db()->prepare('INSERT OR REPLACE INTO slug_redirects (site_id, old_slug, post_id, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$this->siteId, $oldSlug, $this->requireId($externalId), now_iso()]);
    }

    public function deleteRedirect(string $slug): void
    {
        db()->prepare('DELETE FROM slug_redirects WHERE site_id = ? AND old_slug = ?')->execute([$this->siteId, $slug]);
    }

    public function findRedirect(string $slug): ?string
    {
        $st = db()->prepare('SELECT p.external_post_id FROM slug_redirects s JOIN posts p ON p.id = s.post_id WHERE s.site_id = ? AND s.old_slug = ?');
        $st->execute([$this->siteId, $slug]);
        $ext = $st->fetchColumn();
        return $ext !== false ? (string)$ext : null;
    }

    public function audit(string $actorId, string $action, string $subject, array $detail = []): void
    {
        audit('journal', $actorId, $action, $subject, $detail ?: null);
    }

    /* ── StaffStore: Blog Admin accounts (TWA_DB_SCHEMA 2) ── */

    private const USER_COLUMNS = ['email', 'name', 'role', 'password_hash', 'must_change_password', 'disabled', 'updated_at', 'last_login_at'];

    /** @param array<string,mixed> $r */
    private static function user(array $r): array
    {
        return [
            'id' => (string)$r['id'],
            'email' => (string)$r['email'],
            'name' => (string)$r['name'],
            'role' => (string)$r['role'],
            'password_hash' => (string)$r['password_hash'],
            'must_change_password' => (bool)$r['must_change_password'],
            'disabled' => (bool)$r['disabled'],
            'created_by' => $r['created_by'],
            'created_at' => (string)$r['created_at'],
            'updated_at' => (string)$r['updated_at'],
            'last_login_at' => $r['last_login_at'],
        ];
    }

    public function findUserByEmail(string $email): ?array
    {
        $st = db()->prepare('SELECT * FROM staff_users WHERE site_id = ? AND email = ?');
        $st->execute([$this->siteId, $email]);
        $r = $st->fetch();
        return $r ? self::user($r) : null;
    }

    public function findUser(string $id): ?array
    {
        $st = db()->prepare('SELECT * FROM staff_users WHERE site_id = ? AND id = ?');
        $st->execute([$this->siteId, $id]);
        $r = $st->fetch();
        return $r ? self::user($r) : null;
    }

    public function listUsers(): array
    {
        $st = db()->prepare('SELECT * FROM staff_users WHERE site_id = ? ORDER BY created_at, id');
        $st->execute([$this->siteId]);
        return array_map(static fn($r) => self::user($r), $st->fetchAll());
    }

    public function insertUser(array $user): void
    {
        db()->prepare('INSERT INTO staff_users (site_id, id, email, name, role, password_hash, must_change_password, disabled, created_by, created_at, updated_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $this->siteId, $user['id'], $user['email'], $user['name'], $user['role'], $user['password_hash'],
                $user['must_change_password'] ? 1 : 0, $user['disabled'] ? 1 : 0, $user['created_by'], $user['created_at'], $user['updated_at'], $user['last_login_at'],
            ]);
    }

    public function updateUser(string $id, array $fields): void
    {
        $set = [];
        $args = [];
        foreach ($fields as $k => $v) {
            if (!in_array($k, self::USER_COLUMNS, true)) {
                throw new InvalidArgumentException("Unknown user column $k");
            }
            $set[] = "$k = ?";
            $args[] = is_bool($v) ? ($v ? 1 : 0) : $v;
        }
        if (!$set) {
            return;
        }
        $args[] = $this->siteId;
        $args[] = $id;
        db()->prepare('UPDATE staff_users SET ' . implode(', ', $set) . ' WHERE site_id = ? AND id = ?')->execute($args);
    }

    public function insertSession(array $session): void
    {
        db()->prepare('INSERT INTO staff_sessions (token_hash, site_id, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$session['token_hash'], $this->siteId, $session['user_id'], $session['created_at'], $session['last_seen_at'], $session['expires_at']]);
    }

    public function findSession(string $tokenHash): ?array
    {
        $st = db()->prepare('SELECT * FROM staff_sessions WHERE token_hash = ? AND site_id = ?');
        $st->execute([$tokenHash, $this->siteId]);
        $r = $st->fetch();
        return $r ? ['token_hash' => (string)$r['token_hash'], 'user_id' => (string)$r['user_id'], 'created_at' => (string)$r['created_at'], 'last_seen_at' => (string)$r['last_seen_at'], 'expires_at' => (int)$r['expires_at']] : null;
    }

    public function touchSession(string $tokenHash, string $at): void
    {
        db()->prepare('UPDATE staff_sessions SET last_seen_at = ? WHERE token_hash = ? AND site_id = ?')->execute([$at, $tokenHash, $this->siteId]);
    }

    public function deleteSession(string $tokenHash): void
    {
        db()->prepare('DELETE FROM staff_sessions WHERE token_hash = ? AND site_id = ?')->execute([$tokenHash, $this->siteId]);
    }

    public function deleteUserSessions(string $userId, ?string $keepHash = null): void
    {
        db()->prepare('DELETE FROM staff_sessions WHERE site_id = ? AND user_id = ? AND token_hash <> ?')->execute([$this->siteId, $userId, $keepHash ?? '']);
        // Expired sessions of anyone are swept at the same time.
        db()->prepare('DELETE FROM staff_sessions WHERE site_id = ? AND expires_at <= ?')->execute([$this->siteId, time()]);
    }

    public function countFailures(string $key, int $since): int
    {
        $st = db()->prepare('SELECT COUNT(*) FROM login_failures WHERE site_id = ? AND key = ? AND at > ?');
        $st->execute([$this->siteId, $key, $since]);
        return (int)$st->fetchColumn();
    }

    public function recordFailure(string $key, int $at): void
    {
        db()->prepare('INSERT INTO login_failures (site_id, key, at) VALUES (?, ?, ?)')->execute([$this->siteId, $key, $at]);
        db()->prepare('DELETE FROM login_failures WHERE site_id = ? AND at < ?')->execute([$this->siteId, $at - 86400]);
    }

    public function clearFailures(string $key): void
    {
        db()->prepare('DELETE FROM login_failures WHERE site_id = ? AND key = ?')->execute([$this->siteId, $key]);
    }

    public function touchActor(string $actorId, string $at, string $route): void
    {
        db()->prepare('INSERT INTO actor_activity (site_id, actor_id, last_seen_at, last_route, requests) VALUES (?, ?, ?, ?, 1)
            ON CONFLICT (site_id, actor_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, last_route = excluded.last_route, requests = requests + 1')
            ->execute([$this->siteId, $actorId, $at, substr($route, 0, 200)]);
    }

    public function actorActivity(): array
    {
        $st = db()->prepare('SELECT actor_id, last_seen_at, last_route, requests FROM actor_activity WHERE site_id = ?');
        $st->execute([$this->siteId]);
        $out = [];
        foreach ($st->fetchAll() as $r) {
            $out[(string)$r['actor_id']] = ['last_seen_at' => (string)$r['last_seen_at'], 'last_route' => (string)$r['last_route'], 'requests' => (int)$r['requests']];
        }
        return $out;
    }

    public function listAudit(?string $subject, ?string $actor, int $limit): array
    {
        $where = ["realm = 'journal'"];
        $args = [];
        if ($subject !== null && $subject !== '') {
            $where[] = 'subject = ?';
            $args[] = $subject;
        }
        if ($actor !== null && $actor !== '') {
            $where[] = 'actor_id = ?';
            $args[] = $actor;
        }
        $args[] = $limit;
        $st = db()->prepare('SELECT at, actor_id, action, subject, detail FROM audit_log WHERE ' . implode(' AND ', $where) . ' ORDER BY id DESC LIMIT ?');
        $st->execute($args);
        return array_map(static fn($r) => [
            'at' => (string)$r['at'],
            'actor_id' => (string)$r['actor_id'],
            'action' => (string)$r['action'],
            'subject' => $r['subject'],
            'detail' => $r['detail'] !== null ? json_decode((string)$r['detail'], true) : null,
        ], $st->fetchAll());
    }
}
