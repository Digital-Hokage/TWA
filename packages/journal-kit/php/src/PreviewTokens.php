<?php
declare(strict_types=1);

namespace JournalKit;

/** Signed, expiring links to one revision: HMAC-SHA256 over a small JSON payload, bound to the site. */
final class PreviewTokens
{
    private Credentials $credentials;
    private string $siteId;

    public function __construct(Credentials $credentials, string $siteId)
    {
        $this->credentials = $credentials;
        $this->siteId = $siteId;
    }

    private function secret(): string
    {
        $secret = $this->credentials->previewSecret();
        if (strlen($secret) < 32) {
            throw new ApiError(503, 'not_configured', 'Preview links are not configured (the preview secret must be at least 32 characters).');
        }
        return $secret;
    }

    public function issue(string $externalId, int $revision, int $expires): string
    {
        $payload = Util::b64url(Util::json(['s' => $this->siteId, 'x' => $externalId, 'r' => $revision, 'e' => $expires]));
        return $payload . '.' . Util::b64url(hash_hmac('sha256', 'preview.' . $payload, $this->secret(), true));
    }

    /** @return array{external_post_id:string,revision:int}|null */
    public function verify(string $token): ?array
    {
        if (strlen($token) > 768 || substr_count($token, '.') !== 1) {
            return null;
        }
        [$payload, $sig] = explode('.', $token);
        $expected = Util::b64url(hash_hmac('sha256', 'preview.' . $payload, $this->secret(), true));
        if (!hash_equals($expected, $sig)) {
            return null;
        }
        $data = json_decode((string)Util::b64urlDecode($payload), true);
        if (!is_array($data) || !isset($data['s'], $data['x'], $data['r'], $data['e']) || $data['s'] !== $this->siteId || (int)$data['e'] < time()) {
            return null;
        }
        return ['external_post_id' => (string)$data['x'], 'revision' => (int)$data['r']];
    }
}
