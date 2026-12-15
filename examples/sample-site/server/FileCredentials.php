<?php
/**
 * Sample integration — credentials adapter: token digests and the preview secret from a private
 * JSON file outside the web root (SAMPLE_PRIVATE_DIR/journal.json). Tokens are never stored, only
 * their SHA-256 digests.
 */
declare(strict_types=1);

final class FileCredentials implements \JournalKit\Credentials
{
    /** @var array<string,mixed> */
    private array $config;

    /** @param array<string,mixed> $config */
    public function __construct(array $config)
    {
        $this->config = $config;
    }

    public function resolve(string $token): ?array
    {
        $cred = \JournalKit\Support\Digests::find($token, is_array($this->config['tokens'] ?? null) ? $this->config['tokens'] : []);
        return $cred === null ? null : ['actor' => (string)($cred['actor'] ?? ''), 'role' => (string)($cred['role'] ?? '')];
    }

    public function previewSecret(): string
    {
        $secret = (string)($this->config['preview_secret'] ?? '');
        if (strlen($secret) < 32) {
            throw new \JournalKit\ApiError(503, 'not_configured', 'Preview links are not configured.');
        }
        return $secret;
    }
}
