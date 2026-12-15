<?php
/**
 * Sample integration — database adapter: journal-kit's Store on one JSON file.
 *
 * Deliberately different from TWA's SQLite adapter, to show the core only depends on the Store
 * interface. Writes are serialised with flock() on a lock file and committed with an atomic
 * rename, so a failed transaction leaves the file untouched. Fine for a demo or a small site;
 * use a database for anything busy.
 */
declare(strict_types=1);

final class JsonFileStore implements \JournalKit\Store
{
    private const POST_FIELDS = [
        'slug', 'status', 'latest_revision', 'published_revision', 'published_slug', 'first_published_at',
        'published_at', 'unpublished_at', 'featured', 'agent_involved', 'updated_at',
    ];

    private string $file;
    /** @var array<string,mixed>|null state while a transaction is open */
    private ?array $tx = null;
    private int $depth = 0;
    /** @var resource|null */
    private $lock = null;

    public function __construct(string $file)
    {
        $this->file = $file;
        $dir = dirname($file);
        if (!is_dir($dir) && !mkdir($dir, 0770, true) && !is_dir($dir)) {
            throw new RuntimeException('Cannot create the journal data folder.');
        }
    }

    /** @return array<string,mixed> */
    private static function empty(): array
    {
        return ['seq' => 0, 'posts' => [], 'revisions' => [], 'reviews' => [], 'redirects' => [], 'audit' => []];
    }

    /** @return array<string,mixed> */
    private function load(): array
    {
        if (!is_file($this->file)) {
            return self::empty();
        }
        $raw = file_get_contents($this->file);
        $data = $raw === false || $raw === '' ? null : json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        return is_array($data) ? $data + self::empty() : self::empty();
    }

    /** @param array<string,mixed> $data */
    private function save(array $data): void
    {
        $tmp = $this->file . '.' . bin2hex(random_bytes(4)) . '.tmp';
        $json = json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        if (file_put_contents($tmp, $json) === false || !rename($tmp, $this->file)) {
            @unlink($tmp);
            throw new RuntimeException('Could not write the journal data file.');
        }
    }

    /** State for reads: the open transaction's, or a fresh read of the file. @return array<string,mixed> */
    private function state(): array
    {
        return $this->tx ?? $this->load();
    }

    public function transaction(callable $fn)
    {
        if ($this->depth > 0) {
            $this->depth++;
            try {
                return $fn();
            } finally {
                $this->depth--;
            }
        }
        $this->lock = fopen($this->file . '.lock', 'c');
        if ($this->lock === false || !flock($this->lock, LOCK_EX)) {
            throw new RuntimeException('Could not lock the journal data file.');
        }
        $this->depth = 1;
        $this->tx = $this->load();
        try {
            $result = $fn();
            $this->save($this->tx);
            return $result;
        } finally {
            $this->tx = null;
            $this->depth = 0;
            flock($this->lock, LOCK_UN);
            fclose($this->lock);
            $this->lock = null;
        }
    }

    /** Apply a change to the open transaction, or in a transaction of its own. */
    private function write(callable $change): void
    {
        $this->transaction(function () use ($change) {
            $change($this->tx);
        });
    }

    /** @param array<string,mixed> $p */
    private static function post(array $p): array
    {
        unset($p['_seq']);
        return $p;
    }

    public function findPost(string $externalId): ?array
    {
        $p = $this->state()['posts'][$externalId] ?? null;
        return $p ? self::post($p) : null;
    }

    public function findPostByPublishedSlug(string $slug): ?array
    {
        foreach ($this->state()['posts'] as $p) {
            if ($p['published_slug'] === $slug) {
                return self::post($p);
            }
        }
        return null;
    }

    public function slugOwner(string $slug, ?string $exceptExternalId): ?string
    {
        $s = $this->state();
        foreach ($s['posts'] as $ext => $p) {
            if ((string)$ext !== $exceptExternalId && ($p['slug'] === $slug || $p['published_slug'] === $slug)) {
                return (string)$ext;
            }
        }
        $target = $s['redirects'][$slug] ?? null;
        return $target !== null && $target !== $exceptExternalId ? (string)$target : null;
    }

    public function insertPost(array $post): void
    {
        $this->write(static function (array &$s) use ($post) {
            $post['_seq'] = ++$s['seq'];
            $s['posts'][(string)$post['external_post_id']] = $post;
            $s['revisions'][(string)$post['external_post_id']] = [];
            $s['reviews'][(string)$post['external_post_id']] = [];
        });
    }

    public function updatePost(string $externalId, array $fields): void
    {
        foreach (array_keys($fields) as $k) {
            if (!in_array($k, self::POST_FIELDS, true)) {
                throw new InvalidArgumentException("Unknown post field $k");
            }
        }
        $this->write(static function (array &$s) use ($externalId, $fields) {
            if (!isset($s['posts'][$externalId])) {
                throw new RuntimeException("Unknown post $externalId");
            }
            $s['posts'][$externalId] = array_merge($s['posts'][$externalId], $fields);
        });
    }

    /**
     * @param list<array<string,mixed>> $posts
     * @return list<array<string,mixed>>
     */
    private static function sorted(array $posts, string $key, int $limit): array
    {
        usort($posts, static fn($a, $b) => [(string)$b[$key], $b['_seq']] <=> [(string)$a[$key], $a['_seq']]);
        return array_map(static fn(array $p) => self::post($p), array_slice($posts, 0, max(1, $limit)));
    }

    public function listPosts(?string $status, int $limit): array
    {
        $posts = array_values(array_filter($this->state()['posts'], static fn($p) => $status === null || $p['status'] === $status));
        return self::sorted($posts, 'updated_at', $limit);
    }

    public function listPublished(int $limit): array
    {
        $posts = array_values(array_filter($this->state()['posts'], static fn($p) => $p['status'] === 'published'));
        return self::sorted($posts, 'first_published_at', $limit);
    }

    public function insertRevision(string $externalId, array $revision): void
    {
        $this->write(static function (array &$s) use ($externalId, $revision) {
            $s['revisions'][$externalId][] = $revision;
        });
    }

    public function findRevision(string $externalId, int $revision): ?array
    {
        foreach ($this->state()['revisions'][$externalId] ?? [] as $r) {
            if ((int)$r['revision'] === $revision) {
                return $r;
            }
        }
        return null;
    }

    public function listRevisions(string $externalId): array
    {
        return array_map(static function (array $r) {
            unset($r['content'], $r['schema_version']);
            return $r;
        }, $this->state()['revisions'][$externalId] ?? []);
    }

    public function insertReview(string $externalId, array $review): void
    {
        $this->write(static function (array &$s) use ($externalId, $review) {
            $s['reviews'][$externalId][] = $review;
        });
    }

    public function latestReview(string $externalId, int $revision): ?array
    {
        $found = null;
        foreach ($this->state()['reviews'][$externalId] ?? [] as $r) {
            if ((int)$r['revision'] === $revision) {
                $found = $r;
            }
        }
        return $found;
    }

    public function listReviews(string $externalId): array
    {
        return array_values($this->state()['reviews'][$externalId] ?? []);
    }

    public function putRedirect(string $oldSlug, string $externalId): void
    {
        $this->write(static function (array &$s) use ($oldSlug, $externalId) {
            $s['redirects'][$oldSlug] = $externalId;
        });
    }

    public function deleteRedirect(string $slug): void
    {
        $this->write(static function (array &$s) use ($slug) {
            unset($s['redirects'][$slug]);
        });
    }

    public function findRedirect(string $slug): ?string
    {
        $t = $this->state()['redirects'][$slug] ?? null;
        return $t !== null ? (string)$t : null;
    }

    public function audit(string $actorId, string $action, string $subject, array $detail = []): void
    {
        $this->write(static function (array &$s) use ($actorId, $action, $subject, $detail) {
            $s['audit'][] = ['at' => \JournalKit\Util::now(), 'actor' => $actorId, 'action' => $action, 'subject' => $subject, 'detail' => $detail ?: null];
        });
    }
}
