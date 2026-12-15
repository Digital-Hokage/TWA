<?php
/** Sample journal pages (deployed as connector/page.php): article, preview and sitemap views. */
declare(strict_types=1);

define('SAMPLE_JOURNAL', 1);
require __DIR__ . '/lib/bootstrap.php';

$view = is_string($_GET['view'] ?? null) ? $_GET['view'] : '';
try {
    $kit = sample_kit();
} catch (Throwable $e) {
    error_log('[sample-journal] ' . $e->getMessage());
    http_response_code(503);
    echo 'Workshop Notes is not configured on this server.';
    exit;
}
$kit->handlePage($view, \JournalKit\Http\Request::fromGlobals())->send();
