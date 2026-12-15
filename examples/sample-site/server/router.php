<?php
/**
 * Router for PHP's built-in server, standing in for the sample site's web server rules:
 *   SAMPLE_PRIVATE_DIR=… php -S 127.0.0.1:8095 -t examples/sample-site/web/out examples/sample-site/server/router.php
 * Not deployed.
 */
$path = (string)parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$root = $_SERVER['DOCUMENT_ROOT'];
$page = static function (string $view, array $extra = []) use ($root) {
    $_GET = ['view' => $view] + $extra + $_GET;
    require $root . '/connector/page.php';
    return true;
};

if (preg_match('#^/connector/v1(?:/|$)#', $path)) {
    require $root . '/connector/index.php';
    return true;
}
if (preg_match('#^/connector/(?:lib|vendor)/|^/connector/.*\.php$#', $path)) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
if ($path === '/notes/sitemap.xml') {
    return $page('sitemap');
}
if (preg_match('#^/notes/preview/?$#', $path)) {
    return $page('preview');
}
if (preg_match('#^/notes/__shell(?:/.*)?$#', $path)) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
if (preg_match('#^/notes/([a-z0-9]+(?:-[a-z0-9]+)*)/?$#', $path, $m)) {
    return $page('article', ['slug' => $m[1]]);
}
$fs = rawurldecode($path);
if (strpos($fs, '..') !== false || strpos($fs, "\0") !== false) {
    http_response_code(400);
    return true;
}
$file = $root . $fs;
if (is_file($file)) {
    return false;
}
if (is_file(rtrim($file, '/') . '/index.html')) {
    if (substr($path, -1) !== '/') {
        header('Location: ' . $path . '/', true, 301);
        return true;
    }
    return false;
}
http_response_code(404);
if (is_file($root . '/404.html')) {
    readfile($root . '/404.html');
}
return true;
