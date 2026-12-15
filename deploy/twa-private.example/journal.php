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
 * This file never contains payment settings; the Journal code cannot read donations.php.
 */
return [
    'tokens' => [
        ['actor' => 'agent:muse',   'role' => 'agent',     'label' => 'Muse drafting agent',   'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'agent:dots',   'role' => 'agent',     'label' => 'dots drafting agent',   'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'agent:claude', 'role' => 'agent',     'label' => 'Claude drafting agent', 'sha256' => 'REPLACE_WITH_DIGEST'],
        // The central publishing portal's connector, if it submits on behalf of agents (draft-only):
        // ['actor' => 'portal:central', 'role' => 'agent', 'label' => 'Central portal', 'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'editor:twa-editor', 'role' => 'editor',   'label' => 'TWA editor',     'sha256' => 'REPLACE_WITH_DIGEST'],
        ['actor' => 'publisher:twa',     'role' => 'publisher', 'label' => 'TWA publisher', 'sha256' => 'REPLACE_WITH_DIGEST'],
    ],
    // HMAC key for private preview links. 64 random hex chars:  node scripts/twa-secrets.mjs secret
    'preview_secret' => 'REPLACE_WITH_64_HEX_CHARS',
    'preview_ttl_seconds' => 3600,
    // 'all_agent'   — every agent-written revision needs a human approval before publishing (default)
    // 'agent_health'— only agent-written health content needs approval
    'review_policy' => 'all_agent',
    // Extra https hosts allowed for images (the site's own host is always allowed).
    'media_hosts' => [],
];
