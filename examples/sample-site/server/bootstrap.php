<?php
/**
 * Sample integration for journal-kit: "Workshop Notes" for a fictional makerspace.
 *
 * Deployed as connector/lib/ next to connector/vendor/journal-kit/ (examples/sample-site/build.mjs).
 * The kit is used exactly as shipped; everything site-specific is here:
 *   site.json          branding, topics, paths, copy (committed, public)
 *   JsonFileStore      database adapter (one JSON file in the private folder)
 *   DirMedia           media adapter (the export's /assets/notes/ and /uploads/ folders)
 *   FileCredentials    token digests + preview secret (private journal.json)
 * Private settings come from SAMPLE_PRIVATE_DIR/journal.json, outside the web root:
 *   { "base_url", "require_https", "data_file", "tokens": [{actor, role, sha256}], "preview_secret", "media_hosts" }
 */
declare(strict_types=1);

if (!defined('SAMPLE_JOURNAL')) { http_response_code(404); exit; }

require_once dirname(__DIR__) . '/vendor/journal-kit/php/autoload.php';
require_once __DIR__ . '/JsonFileStore.php';
require_once __DIR__ . '/DirMedia.php';
require_once __DIR__ . '/FileCredentials.php';

function sample_private(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $dir = getenv('SAMPLE_PRIVATE_DIR') ?: dirname(__DIR__, 3) . '/sample-private';
        $raw = is_file("$dir/journal.json") ? file_get_contents("$dir/journal.json") : false;
        $cfg = $raw === false ? null : json_decode($raw, true);
        if (!is_array($cfg)) {
            throw new \JournalKit\ApiError(503, 'not_configured', 'The journal is not configured on this server.');
        }
    }
    return $cfg;
}

function sample_kit(): \JournalKit\Kit
{
    static $kit = null;
    if ($kit) {
        return $kit;
    }
    $private = sample_private();
    $webRoot = dirname(__DIR__, 2);
    $site = \JournalKit\Site::fromFile(__DIR__ . '/site.json', [
        'base_url' => (string)$private['base_url'],
        'require_https' => (bool)($private['require_https'] ?? true),
        'web_root' => $webRoot,
    ]);
    $media = new DirMedia($site->mediaPaths(), array_merge($site->mediaHosts(), (array)($private['media_hosts'] ?? [])), $webRoot);
    return $kit = new \JournalKit\Kit($site, new JsonFileStore((string)$private['data_file']), $media, new FileCredentials($private));
}
