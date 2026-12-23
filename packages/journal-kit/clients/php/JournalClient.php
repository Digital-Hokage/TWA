<?php
declare(strict_types=1);

namespace JournalKit\Client;

/**
 * Reference client for a central publishing console (or any PHP app) talking to one site's
 * journal-kit API v1. No dependencies beyond PHP 8.0 streams (openssl for https).
 *
 *   $site = new JournalClient('https://example.org/api/v1', getenv('SITE_JOURNAL_TOKEN'), 'example-site');
 *   $caps = $site->capabilities();                       // who am I, what may I do, which schema
 *   $r    = $site->createDraft($article);                // safe to retry with the same body
 *   $r    = $site->update($id, $article, $baseRevision); // throws on stale_revision
 *   $site->publish($id, $revision);                      // publisher credential only
 *
 * The site stays the authoritative record: keep only external_post_id (and, for display,
 * the last status you read) on the console side, and re-read before editing.
 */
final class JournalClient
{
    private string $base;
    private string $token;
    private ?string $siteId;
    private int $timeout;
    private int $retries;
    /** @var callable|null */
    private $sleep;

    /**
     * @param string      $base    e.g. https://example.org/api/v1 (no trailing slash needed)
     * @param string      $token   a site-scoped credential issued by the site
     * @param string|null $siteId  when given, every call checks the site answers as this site_id
     */
    public function __construct(string $base, string $token, ?string $siteId = null, int $timeoutSeconds = 20, int $retries = 2, ?callable $sleep = null)
    {
        if (!preg_match('#^https?://#', $base)) {
            throw new \InvalidArgumentException('Base URL must start with https:// (http:// only for local testing).');
        }
        $this->base = rtrim($base, '/');
        $this->token = $token;
        $this->siteId = $siteId;
        $this->timeout = $timeoutSeconds;
        $this->retries = max(0, $retries);
        $this->sleep = $sleep;
    }

    /** @return array<string,mixed> caller (actor, role, permissions), site_id, schema_versions, layouts, topics… */
    public function capabilities(): array
    {
        $caps = $this->call('GET', '/capabilities');
        if ($this->siteId !== null && ($caps['site_id'] ?? null) !== $this->siteId) {
            throw new JournalClientException(0, 'site_mismatch', 'This credential answers for site "' . ($caps['site_id'] ?? '?') . '", not "' . $this->siteId . '".', []);
        }
        return $caps;
    }

    /** Connection check for a status badge: never throws. @return array{ok:bool,status:string,message:string,role?:string,site_id?:string} */
    public function connectionStatus(): array
    {
        try {
            $c = $this->capabilities();
            return ['ok' => true, 'status' => 'connected', 'message' => 'Connected as ' . ($c['caller']['actor'] ?? '?') . ' (' . ($c['caller']['role'] ?? '?') . ').', 'role' => (string)($c['caller']['role'] ?? ''), 'site_id' => (string)($c['site_id'] ?? '')];
        } catch (JournalClientException $e) {
            $status = $e->status === 401 ? 'credential_rejected' : ($e->status === 0 ? 'unreachable' : ($e->errorCode === 'not_configured' ? 'site_not_configured' : 'error'));
            return ['ok' => false, 'status' => $status, 'message' => $e->getMessage()];
        }
    }

    /** @return list<array<string,mixed>> post summaries (status, revisions, publish blockers) */
    public function listPosts(?string $status = null): array
    {
        return (array)($this->call('GET', '/posts' . ($status !== null ? '?status=' . rawurlencode($status) : ''))['posts'] ?? []);
    }

    /** @return array<string,mixed> the post with its revision history, reviews and (when permitted) content */
    public function getPost(string $externalPostId): array
    {
        return $this->call('GET', '/posts/' . rawurlencode($externalPostId));
    }

    /**
     * Create a draft. Retrying with the identical body returns the same post (idempotent_replay),
     * so a lost response is safe to retry; a different body under the same id is a post_exists conflict.
     * @param array<string,mixed> $article
     * @return array<string,mixed> {idempotent_replay, post}
     */
    public function createDraft(array $article): array
    {
        return $this->call('POST', '/posts', $article, true);
    }

    /**
     * Save a new revision on top of $baseRevision. A retried identical update replays; if someone
     * else saved first you get JournalClientException code stale_revision with
     * details current_revision / current_revision_by(_name): re-read, merge, retry with that number.
     * @param array<string,mixed> $article
     * @return array<string,mixed> {revision, unchanged, idempotent_replay, post}
     */
    public function update(string $externalPostId, array $article, int $baseRevision): array
    {
        $article['base_revision'] = $baseRevision;
        return $this->call('PUT', '/posts/' . rawurlencode($externalPostId), $article, true);
    }

    /** @return array{url:string,revision:int,expires_at:string} a signed, expiring private preview link */
    public function preview(string $externalPostId, ?int $revision = null): array
    {
        return $this->call('POST', '/posts/' . rawurlencode($externalPostId) . '/preview', $revision !== null ? ['revision' => $revision] : [], true);
    }

    /**
     * Human review of one exact revision (editor or publisher credential).
     * @param array{name:string,credentials?:string} $reviewer
     */
    public function review(string $externalPostId, int $revision, string $decision, array $reviewer, string $notes = ''): array
    {
        return $this->call('POST', '/posts/' . rawurlencode($externalPostId) . '/review', ['revision' => $revision, 'decision' => $decision, 'reviewer' => $reviewer] + ($notes !== '' ? ['notes' => $notes] : []), true);
    }

    /** Publish one exact revision (publisher credential). Repeating it returns unchanged=true. */
    public function publish(string $externalPostId, int $revision): array
    {
        return $this->call('POST', '/posts/' . rawurlencode($externalPostId) . '/publish', ['revision' => $revision], true);
    }

    /** Take the article offline (410 for readers). Repeating it returns unchanged=true. */
    public function unpublish(string $externalPostId, string $reason = ''): array
    {
        return $this->call('POST', '/posts/' . rawurlencode($externalPostId) . '/unpublish', $reason !== '' ? ['reason' => $reason] : [], true);
    }

    /**
     * One request. Network failures, 429 and 5xx are retried (with the same body) when $retrySafe:
     * every write in this API is idempotent for an identical body, so a retry cannot double-apply.
     * @param array<string,mixed>|null $body
     * @return array<string,mixed> the response's data
     */
    public function call(string $method, string $path, ?array $body = null, bool $retrySafe = false): array
    {
        $attempts = ($retrySafe || $method === 'GET') ? $this->retries + 1 : 1;
        $last = null;
        for ($i = 0; $i < $attempts; $i++) {
            if ($i > 0) {
                $wait = $last instanceof JournalClientException && isset($last->details['retry_after_seconds']) ? min(30, (int)$last->details['retry_after_seconds']) : (2 ** $i);
                $this->sleep !== null ? ($this->sleep)($wait) : sleep($wait);
            }
            try {
                return $this->once($method, $path, $body);
            } catch (JournalClientException $e) {
                $last = $e;
                if (!($e->status === 0 || $e->status === 429 || $e->status >= 500)) {
                    throw $e;
                }
            }
        }
        throw $last;
    }

    /** @param array<string,mixed>|null $body @return array<string,mixed> */
    private function once(string $method, string $path, ?array $body): array
    {
        $headers = ['Accept: application/json', 'Authorization: Bearer ' . $this->token, 'User-Agent: journal-kit-php-client/1.1'];
        $content = null;
        if ($body !== null) {
            $content = json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
            $headers[] = 'Content-Type: application/json';
        }
        $ctx = stream_context_create(['http' => [
            'method' => $method,
            'header' => implode("\r\n", $headers),
            'content' => $content ?? '',
            'timeout' => $this->timeout,
            'ignore_errors' => true,      // read error bodies (the API's envelope) too
            'follow_location' => 0,
        ]]);
        $raw = @file_get_contents($this->base . $path, false, $ctx);
        $status = 0;
        foreach ($http_response_header ?? [] as $h) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $m)) {
                $status = (int)$m[1];
            }
        }
        if ($raw === false || $status === 0) {
            throw new JournalClientException(0, 'network_error', 'Could not reach ' . $this->base . '.', []);
        }
        $json = json_decode($raw, true);
        if (!is_array($json)) {
            throw new JournalClientException($status, 'bad_response', 'The site did not answer with JSON (HTTP ' . $status . ').', []);
        }
        if (($json['ok'] ?? false) !== true) {
            $err = is_array($json['error'] ?? null) ? $json['error'] : [];
            throw new JournalClientException($status, (string)($err['code'] ?? 'http_' . $status), (string)($err['message'] ?? 'Request failed.'), $err);
        }
        $data = is_array($json['data'] ?? null) ? $json['data'] : [];
        if (!empty($json['warnings'])) {
            $data['_warnings'] = $json['warnings'];
        }
        return $data;
    }
}

/** An API error with the contract's code (stale_revision, review_required, forbidden, …) and details. */
final class JournalClientException extends \RuntimeException
{
    /** @param array<string,mixed> $details */
    public function __construct(public int $status, public string $errorCode, string $message, public array $details)
    {
        parent::__construct($message, $status);
    }
}
