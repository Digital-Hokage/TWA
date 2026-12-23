<?php
/**
 * TWA private settings — Journal publishing connector.
 *
 * Tokens are stored as SHA-256 digests only. Generate a token + digest with:
 *   node scripts/twa-secrets.mjs token agent muse
 * Give the plain token to that agent/person once; paste only the digest here.
 *
 * Roles
 *   agent     — capabilities, read status, create/update drafts, private previews (draft-only)
 *   editor    — agent + record reviews (approve / request changes) + choose featured story
 *   publisher — editor + publish / unpublish  (separate credential, held by TWA staff)
 *
 * Every token carries 'site_id' => 'twa-chennai': a credential issued for another site is refused here.
 *
 * This file never contains payment settings; the Journal code cannot read donations.php.
 */
return [
    'tokens' => [
        ['actor' => 'agent:muse',   'role' => 'agent', 'label' => 'Muse drafting agent',   'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'agent:dots',   'role' => 'agent', 'label' => 'dots drafting agent',   'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'agent:claude', 'role' => 'agent', 'label' => 'Claude drafting agent', 'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        // BillBase Blog Portal: two credentials, so drafting never carries publish rights.
        //   portal:billbase           — drafts and previews (agent role), used for everything by default
        //   portal:billbase-publisher — publish/unpublish (publisher role), used only when a human
        //                               publisher in BillBase presses Publish. See docs/journal-connector/billbase-portal.md
        ['actor' => 'portal:billbase',           'role' => 'agent',     'label' => 'BillBase Blog Portal',             'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'portal:billbase-publisher', 'role' => 'publisher', 'label' => 'BillBase Blog Portal (publisher)', 'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        // Connector tokens for people are optional now that staff sign in to /journal-desk/ with accounts.
        // ['actor' => 'editor:twa-editor', 'role' => 'editor',    'label' => 'TWA editor',    'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
        // ['actor' => 'publisher:twa',     'role' => 'publisher', 'label' => 'TWA publisher', 'site_id' => 'twa-chennai', 'sha256' => 'REPLACE_WITH_DIGEST'],
    ],
    // HMAC key for private preview links. 64 random hex chars:  node scripts/twa-secrets.mjs secret
    'preview_secret' => 'REPLACE_WITH_64_HEX_CHARS',
    'preview_ttl_seconds' => 3600,
    // 'all_agent'   — every agent-written revision needs a human approval before publishing (default)
    // 'agent_health'— only agent-written health content needs approval
    'review_policy' => 'all_agent',
    // Extra https hosts allowed for images (the site's own host is always allowed).
    'media_hosts' => [],
    // Staff accounts for the Blog Admin (/journal-desk/): email + password, roles admin/publisher/editor.
    'accounts' => [
        // How long a sign-in lasts (900–604800 seconds). Default 12 hours.
        'session_ttl_seconds' => 43200,
        // The first admin, created at their first sign-in (no SSH needed). Generate an entry with
        //   node scripts/twa-secrets.mjs admin <email> "<Full Name>"
        // and remove it once that person has signed in. Further people are added in the Blog Admin → Team.
        'bootstrap_admins' => [
            // ['email' => 'someone@twachennai.org', 'name' => 'Full Name', 'password_hash' => '$2b$10$…'],
        ],
    ],
];
