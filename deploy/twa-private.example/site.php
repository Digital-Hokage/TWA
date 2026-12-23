<?php
/**
 * TWA private settings — site.
 *
 * The live site creates this folder by itself on first use (public/api/lib/first-run.php).
 * To set it up by hand instead, copy it to the server OUTSIDE the web root, next to public_html:
 *   /home/<user>/domains/twachennai.org/twa-private/site.php
 *   /home/<user>/domains/twachennai.org/twa-private/journal.php
 *   /home/<user>/domains/twachennai.org/twa-private/donations.php
 * (api/lib/core.php looks for ../twa-private relative to the web root, or the
 * TWA_PRIVATE_DIR environment variable.) Permissions: chmod 700 on the folder,
 * 600 on the files. Never commit the real files; the FTP deploy never touches them.
 */
return [
    'site_id' => 'twa-chennai',
    'base_url' => 'https://twachennai.org',          // staging: your staging URL
    'environment' => 'production',                    // 'staging' on the staging copy
    // SQLite database, created automatically on first request. Must be outside the web root.
    'db_path' => __DIR__ . '/twa.sqlite',
    'require_https' => true,
];
