<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Credentials adapter, implemented by each site integration. Secrets stay with the site
 * (outside the web root); the core only sees the result of a lookup.
 */
interface Credentials
{
    /**
     * Resolve a bearer token to the credential it belongs to, or null.
     * Store digests, not tokens: see Support\Digests::find().
     *
     * @return array{actor:string,role:string,label?:string,site_id?:string}|null
     *   role is one of contract.json → roles (agent | editor | publisher).
     */
    public function resolve(string $token): ?array;

    /**
     * HMAC key for signed preview links: at least 32 characters, unique to this site.
     * Throw ApiError(503, 'not_configured', …) when it is not set up.
     */
    public function previewSecret(): string;
}
