<?php
/**
 * TWA Journal — credentials adapter. Reads ONLY twa-private/journal.php (token digests and the
 * preview secret). It never sees donations.php, so connector credentials cannot reach payment settings.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

final class TwaCredentials implements \JournalKit\Credentials, \JournalKit\CredentialDirectory
{
    /** @var array<string,mixed> */
    private array $config;

    /** @param array<string,mixed> $journalConfig twa_config('journal') */
    public function __construct(array $journalConfig)
    {
        $this->config = $journalConfig;
    }

    public function resolve(string $token): ?array
    {
        $tokens = is_array($this->config['tokens'] ?? null) ? $this->config['tokens'] : [];
        $cred = \JournalKit\Support\Digests::find($token, $tokens);
        if ($cred === null) {
            return null;
        }
        return array_filter([
            'actor' => (string)($cred['actor'] ?? ''),
            'role' => (string)($cred['role'] ?? ''),
            'label' => isset($cred['label']) ? (string)$cred['label'] : null,
            'site_id' => isset($cred['site_id']) ? (string)$cred['site_id'] : null,
        ], static fn($v) => $v !== null);
    }

    public function listCredentials(): array
    {
        $out = [];
        foreach ((array)($this->config['tokens'] ?? []) as $c) {
            // Entries still holding the template's placeholder are not credentials yet.
            if (!is_array($c) || empty($c['actor']) || empty($c['role']) || !preg_match('/^[0-9a-f]{64}$/i', (string)($c['sha256'] ?? ''))) {
                continue;
            }
            $out[] = array_filter([
                'actor' => (string)$c['actor'],
                'role' => (string)$c['role'],
                'label' => isset($c['label']) ? (string)$c['label'] : null,
                'site_id' => isset($c['site_id']) ? (string)$c['site_id'] : null,
            ], static fn($v) => $v !== null);
        }
        return $out;
    }

    public function previewSecret(): string
    {
        $secret = (string)($this->config['preview_secret'] ?? '');
        if (strlen($secret) < 32) {
            throw new \JournalKit\ApiError(503, 'not_configured', 'Preview links are not configured (preview_secret must be at least 32 characters).');
        }
        return $secret;
    }
}
