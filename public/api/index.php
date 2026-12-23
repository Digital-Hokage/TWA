<?php
/**
 * TWA Chennai API v1 — front controller.
 * All requests under /api/v1/ are rewritten here by api/.htaccess.
 *   Journal connector  → journal-kit (api/vendor/journal-kit/) via TWA's integration (api/lib/journal/)
 *   UPI donations      → api/lib/donations.php (TWA-only; independent of the journal kit)
 * See docs/journal-connector/README.md and docs/donations-upi.md.
 */
declare(strict_types=1);

define('TWA_API', 1);
require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/donations.php';

$method = request_method();
$path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$pos = strpos($path, '/api/');
$route = $pos === false ? '/' : substr($path, $pos + 4);
$route = '/' . trim($route, '/');

/** @return never-returns */
function route_not_found(): void
{
    throw new ApiError(404, 'not_found', 'No such endpoint. See GET /api/v1/ for the index.');
}

function method_not_allowed(array $allowed): void
{
    header('Allow: ' . implode(', ', $allowed));
    throw new ApiError(405, 'method_not_allowed', 'Use ' . implode(' or ', $allowed) . ' for this endpoint.');
}

try {
    if ($method === 'OPTIONS') {
        header('Allow: GET, POST, PUT, OPTIONS');
        http_response_code(204);
        exit;
    }

    // ── Index ──────────────────────────────────────────────
    if ($route === '/v1') {
        ok([
            'name' => 'TWA Chennai API',
            'version' => TWA_API_VERSION,
            'docs' => '/api/schema/README.txt',
            'journal' => [
                'contract' => '/api/schema/journal-openapi.json',
                'schema' => '/api/schema/journal-post.schema.json',
                'endpoints' => [
                    'GET /api/v1/capabilities',
                    'GET /api/v1/posts', 'POST /api/v1/posts',
                    'GET /api/v1/posts/{external_post_id}', 'PUT /api/v1/posts/{external_post_id}',
                    'GET /api/v1/posts/{external_post_id}/revisions/{revision}',
                    'POST /api/v1/posts/{external_post_id}/preview',
                    'POST /api/v1/posts/{external_post_id}/review',
                    'POST /api/v1/posts/{external_post_id}/publish',
                    'POST /api/v1/posts/{external_post_id}/unpublish',
                    'GET /api/v1/public/posts', 'GET /api/v1/public/posts/{slug}', 'GET /api/v1/public/preview?token=',
                ],
                'admin' => [
                    'POST /api/v1/session', 'GET /api/v1/session', 'DELETE /api/v1/session', 'POST /api/v1/session/password',
                    'GET /api/v1/users', 'POST /api/v1/users', 'PUT /api/v1/users/{id}', 'POST /api/v1/users/{id}/reset-password',
                    'GET /api/v1/audit', 'GET /api/v1/connections', 'GET /api/v1/media', 'POST /api/v1/media',
                ],
            ],
            'donations' => [
                'GET /api/v1/donations/config', 'POST /api/v1/donations/intents',
                'GET /api/v1/donations/intents/{intent_id}', 'POST /api/v1/donations/intents/{intent_id}/claim',
                'POST /api/v1/payments/events', 'POST /api/v1/payments/reconcile', 'GET /api/v1/donations/admin/intents',
            ],
        ]);
        exit;
    }

    // ── Journal connector (journal-kit, TWA integration in lib/journal/) ──
    // Only these routes load the journal code; donation routes below never do.
    // Blog Admin accounts, activity, connections and media are journal routes too; they never touch
    // donation settings, which keep their own separate admin tokens (twa-private/donations.php).
    if (preg_match('#^/v1/(?:capabilities|posts|public|session|users|audit|connections|media)(?:/|$)#', $route)) {
        require_once __DIR__ . '/lib/journal/bootstrap.php';
        twa_journal_kit()->handleApi(\JournalKit\Http\Request::fromGlobals())->send();
        exit;
    }

    // ── Donations ──────────────────────────────────────────
    if ($route === '/v1/donations/config') {
        if ($method !== 'GET') method_not_allowed(['GET']);
        ok(donations_public_config());
        exit;
    }

    if ($route === '/v1/donations/intents') {
        if ($method !== 'POST') method_not_allowed(['POST']);
        ok(donations_create_intent(json_body(4096)), 201);
        exit;
    }

    if (preg_match('#^/v1/donations/intents/([A-Za-z0-9_-]{8,48})(/claim)?$#', $route, $m)) {
        if (!empty($m[2])) {
            if ($method !== 'POST') method_not_allowed(['POST']);
            ok(donations_claim($m[1], json_body(4096)));
            exit;
        }
        if ($method !== 'GET') method_not_allowed(['GET']);
        ok(donation_intent_view(donations_intent_for_client($m[1], header_value('X-Client-Secret'))));
        exit;
    }

    if ($route === '/v1/donations/admin/intents') {
        if ($method !== 'GET') method_not_allowed(['GET']);
        donations_auth_admin();
        $status = isset($_GET['status']) && is_string($_GET['status']) ? $_GET['status'] : null;
        ok(['intents' => donations_admin_list($status)]);
        exit;
    }

    if ($route === '/v1/payments/events') {
        if ($method !== 'POST') method_not_allowed(['POST']);
        ok(donations_receive_signed_event());
        exit;
    }

    if ($route === '/v1/payments/reconcile') {
        if ($method !== 'POST') method_not_allowed(['POST']);
        $actor = donations_auth_admin();
        ok(donations_reconcile($actor, json_body(1048576)));
        exit;
    }

    route_not_found();
} catch (\JournalKit\ApiError $e) {
    \JournalKit\Http\Response::error($e, 'twa')->send();
} catch (ApiError $e) {
    if ($e->status === 301 && isset($e->details['url'])) {
        header('Location: ' . $e->details['url']);
    }
    if ($e->status === 401) {
        header('WWW-Authenticate: Bearer realm="twa"');
    }
    send_error($e);
} catch (Throwable $e) {
    error_log('[twa-api] ' . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    send_error(new ApiError(500, 'internal_error', 'Something went wrong on the server. The request was not completed; it is safe to retry.'));
}
