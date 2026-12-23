<?php
/**
 * Router for PHP's built-in server that mirrors public/.htaccess, public/api/.htaccess and the
 * deny-all .htaccess files in api/lib/ and api/vendor/ (written by journal-kit's installer),
 * so the exported ./out folder behaves like the LiteSpeed host:
 *   php -S 127.0.0.1:8090 -t out tests/php-router.php
 * Used by tests/api.test.mjs. Not deployed.
 */
$path = (string)parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$root = $_SERVER['DOCUMENT_ROOT'];

// Mirror mod_rewrite's E=HTTP_AUTHORIZATION pass-through (built-in server already exposes it).
if (preg_match('#^/api/v1(?:/|$)#', $path)) {
    require $root . '/api/index.php';
    return true;
}
if ($path === '/blog/sitemap.xml') {
    $_GET['view'] = 'sitemap';
    require $root . '/api/page.php';
    return true;
}
if (preg_match('#^/blog/preview/?$#', $path)) {
    $_GET['view'] = 'preview';
    require $root . '/api/page.php';
    return true;
}
if (preg_match('#^/blog/__shell(?:/.*)?$#', $path)) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
if (preg_match('#^/blog/([a-z0-9]+(?:-[a-z0-9]+)*)/?$#', $path, $m)) {
    $_GET['view'] = 'article';
    $_GET['slug'] = $m[1];
    require $root . '/api/page.php';
    return true;
}
if (preg_match('#^/api/(?:lib/|vendor/|.*\.php$)#', $path) && !preg_match('#^/api/(index|page|health)\.php$#', $path)) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
// Like Apache/LiteSpeed, map the percent-decoded path to the filesystem
// (Next emits folders such as _next/static/chunks/app/blog/[slug]/, requested as %5Bslug%5D).
$fsPath = rawurldecode($path);
if (strpos($fsPath, '..') !== false || strpos($fsPath, "\0") !== false) {
    http_response_code(400);
    echo 'Bad path';
    return true;
}
$file = $root . $fsPath;
// Apache/LiteSpeed never serve .htaccess/.htpasswd; the uploads folder's .htaccess serves only images.
if (preg_match('#/\.ht#i', $fsPath) || (strpos($fsPath, '/journal-media/uploads/') === 0 && !preg_match('#\.(?:jpe?g|png|webp)$#i', $fsPath))) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
if (is_file($file)) {
    return false;
}
if (is_dir($file) && is_file(rtrim($file, '/') . '/index.html')) {
    if (substr($path, -1) !== '/') {
        header('Location: ' . $path . '/', true, 301);
        return true;
    }
    return false;
}
if (is_file(rtrim($file, '/') . '/index.html')) {
    readfile(rtrim($file, '/') . '/index.html');
    return true;
}
http_response_code(404);
readfile($root . '/404.html');
return true;
