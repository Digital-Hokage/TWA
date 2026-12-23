<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Optional: a Credentials adapter that can list the connector credentials it knows (never the
 * tokens or their digests). Used by GET /connections to show which agents and portals are
 * paired with the site and when each was last seen.
 */
interface CredentialDirectory
{
    /** @return list<array{actor:string,role:string,label?:string,site_id?:string}> */
    public function listCredentials(): array;
}
