<?php
/**
 * Server-rendered TWA Journal pages on static hosting (rewritten here by public/.htaccess):
 *
 *   /blog/<slug>/          → view=article  (published posts only)
 *   /blog/preview/?token=  → view=preview  (private, signed, expiring; never indexed)
 *   /blog/sitemap.xml      → view=sitemap  (published posts only)
 *
 * Rendering is done by journal-kit (JournalKit\Pages) with TWA's branding from lib/journal/site.json:
 * it reuses the exported Next.js shell (blog/__shell/index.html) and adds the per-article head tags
 * (title, description, canonical, Open Graph, JSON-LD) and the article as inert JSON.
 */
declare(strict_types=1);

define('TWA_API', 1);
require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/journal/bootstrap.php';

$view = is_string($_GET['view'] ?? null) ? $_GET['view'] : '';

try {
    $kit = twa_journal_kit();
} catch (Throwable $e) {
    // Not configured on this server yet (or misconfigured): no articles exist to show.
    error_log('[twa-page] ' . get_class($e) . ': ' . $e->getMessage());
    if ($view === 'sitemap') {
        $cfg = json_decode((string)@file_get_contents(__DIR__ . '/lib/journal/site.json'), true);
        $loc = htmlspecialchars(($cfg['origin'] ?? '') . ($cfg['paths']['journal'] ?? '/blog') . '/', ENT_QUOTES, 'UTF-8');
        header('Content-Type: application/xml; charset=utf-8');
        echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n<url><loc>$loc</loc></url>\n</urlset>\n";
        exit;
    }
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    header('X-Robots-Tag: noindex');
    $file = web_root() . '/404.html';
    echo is_file($file) ? (string)file_get_contents($file) : '<!doctype html><meta charset="utf-8"><title>Not found</title><h1>Page not found</h1>';
    exit;
}

$kit->handlePage($view, \JournalKit\Http\Request::fromGlobals())->send();
