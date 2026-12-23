<?php
/**
 * TWA Journal — site integration for journal-kit.
 *
 * Deployed as api/lib/journal/ (copied there by scripts/journal-build.mjs at `npm run build`).
 * Builds the kit from TWA's own pieces:
 *   site.json            branding, categories, navigation paths, copy, media folders (committed)
 *   TwaSqliteStore       database adapter (TWA's SQLite file from twa-private/site.php)
 *   TwaMedia             media adapter (the static site's image folders + approved hosts)
 *   TwaCredentials       connector tokens + preview secret (twa-private/journal.php only)
 *   accounts             Blog Admin staff accounts live in the database (TwaSqliteStore is also the
 *                        kit's StaffStore); twa-private/journal.php → accounts only seeds the first admin
 * The kit itself (api/vendor/journal-kit/) contains nothing TWA-specific and is never edited here.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

require_once dirname(__DIR__, 2) . '/vendor/journal-kit/php/autoload.php';
require_once __DIR__ . '/TwaSqliteStore.php';
require_once __DIR__ . '/TwaMedia.php';
require_once __DIR__ . '/TwaCredentials.php';

function twa_journal_kit(): \JournalKit\Kit
{
    static $kit = null;
    if ($kit instanceof \JournalKit\Kit) {
        return $kit;
    }
    $env = site_config();             // twa-private/site.php: site id, base URL, database, HTTPS
    $journal = twa_config('journal'); // twa-private/journal.php: tokens, preview secret, policy
    $site = \JournalKit\Site::fromFile(__DIR__ . '/site.json', [
        'base_url' => $env['base_url'],
        'require_https' => $env['require_https'],
        'review_policy' => $journal['review_policy'] ?? null,
        'preview_ttl_seconds' => $journal['preview_ttl_seconds'] ?? null,
        'web_root' => web_root(),
    ]);
    if ($site->id() !== $env['site_id']) {
        throw new ApiError(503, 'not_configured', 'twa-private/site.php and the journal site configuration name different sites.');
    }
    $extraHosts = is_array($journal['media_hosts'] ?? null) ? $journal['media_hosts'] : [];
    $media = new TwaMedia($site->mediaPaths(), array_merge([$site->host()], $site->mediaHosts(), $extraHosts), web_root());
    // Blog Admin staff accounts: twa-private/journal.php → accounts (session length, first admins).
    $accounts = is_array($journal['accounts'] ?? null) ? $journal['accounts'] : [];
    return $kit = new \JournalKit\Kit($site, new TwaSqliteStore($site->id()), $media, new TwaCredentials($journal), null, ['accounts' => $accounts]);
}
