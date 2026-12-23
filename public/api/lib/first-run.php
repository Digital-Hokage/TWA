<?php
/**
 * First-run setup: creates the private settings folder (twa-private/, next to the web root) from
 * the templates in deploy/twa-private.example/ the first time the live site needs it, so no file
 * has to be uploaded by hand.
 *
 *   - Runs only when the folder does not exist, and never changes one that does. Staff edit the
 *     files afterwards in DirectAdmin → File Manager.
 *   - Runs only for the site named in the template's base_url, never on a preview or test copy.
 *   - Refuses any location that the web server could serve.
 *   - The preview secret is generated here, on the server. The only credentials that travel with
 *     the code are SHA-256 digests of long random values (first-run/claims.json), which are
 *     useless without the values themselves.
 *
 * The templates are installed as api/lib/first-run/ by scripts/journal-build.mjs.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

/** @return string 'created', or a short reason why nothing was created (safe to show publicly) */
function twa_first_run(): string
{
    $env = getenv('TWA_PRIVATE_DIR');
    if (is_string($env) && $env !== '') {
        return 'custom_location'; // the operator chose a folder: theirs to fill
    }
    // Every template must match its checksum: during a deploy they may be missing or half uploaded.
    $templates = __DIR__ . '/first-run';
    $manifest = json_decode((string)@file_get_contents("$templates/manifest.json"), true);
    $files = [];
    foreach (['site.php', 'journal.php', 'donations.php', 'claims.json'] as $name) {
        $files[$name] = (string)@file_get_contents("$templates/$name");
        if (!is_array($manifest) || !hash_equals((string)($manifest[$name] ?? ''), hash('sha256', $files[$name]))) {
            return 'templates_incomplete';
        }
    }
    $site = require "$templates/site.php";
    $host = strtolower((string)parse_url((string)($site['base_url'] ?? ''), PHP_URL_HOST));
    $asked = strtolower((string)preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    if ($host === '' || $asked !== $host) {
        return 'other_host';
    }

    // The folder must sit above everything the web server serves.
    $root = realpath(web_root());
    $docRoot = realpath((string)($_SERVER['DOCUMENT_ROOT'] ?? ''));
    if ($root === false || $docRoot === false || $root !== $docRoot) {
        return 'unexpected_web_root';
    }
    $parent = dirname($root);
    if (preg_match('#(?:^|[/\\\\])(?:public_html|private_html|htdocs|httpdocs|www|public)(?:[/\\\\]|$)#i', $parent)) {
        return 'parent_is_public';
    }
    $dir = twa_private_dir();
    if (file_exists($dir)) {
        return 'folder_exists';
    }
    if (!is_writable($parent)) {
        return 'parent_not_writable';
    }

    $claims = json_decode($files['claims.json'], true);
    $claims = is_array($claims) ? $claims : [];
    unset($files['claims.json']);
    $digest = static fn($v): bool => is_string($v) && (bool)preg_match('/^[0-9a-f]{64}$/', $v);

    $files['journal.php'] = str_replace("'preview_secret' => 'REPLACE_WITH_64_HEX_CHARS'", "'preview_secret' => '" . bin2hex(random_bytes(32)) . "'", $files['journal.php']);
    $admin = is_array($claims['first_admin'] ?? null) ? $claims['first_admin'] : [];
    if ($digest($admin['claim_sha256'] ?? null) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($admin['expires'] ?? ''))) {
        $entry = "['name' => 'TWA Admin', 'claim_sha256' => '{$admin['claim_sha256']}', 'expires' => '{$admin['expires']}'],";
        $files['journal.php'] = str_replace("'bootstrap_admins' => [", "'bootstrap_admins' => [\n            " . $entry, $files['journal.php']);
    }
    if ($digest($claims['staff_accounts_sha256'] ?? null)) {
        $files['donations.php'] = str_replace('REPLACE_WITH_DIGEST', $claims['staff_accounts_sha256'], $files['donations.php']);
    }
    // Belt and braces: if a host ever serves the parent folder, nothing in here is readable.
    $files['.htaccess'] = "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n";

    // Written to a temporary folder and renamed into place, so two first visitors cannot mix
    // files and a half-written folder is never used.
    $tmp = $dir . '.tmp-' . bin2hex(random_bytes(6));
    if (!@mkdir($tmp, 0700)) {
        return 'parent_not_writable';
    }
    $done = true;
    foreach ($files as $name => $content) {
        $done = $done && @file_put_contents("$tmp/$name", $content) === strlen($content);
        @chmod("$tmp/$name", 0600);
    }
    if ($done && @rename($tmp, $dir)) {
        error_log('[twa-api] first-run setup created ' . $dir);
        return 'created';
    }
    foreach (array_keys($files) as $name) {
        @unlink("$tmp/$name");
    }
    @rmdir($tmp);
    clearstatcache();
    return is_dir($dir) ? 'created' : 'write_failed'; // another request may have won the race
}
