<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;
use JournalKit\Http\Response;

/**
 * The versioned connector API (contract/openapi.json), mounted at the site's paths.api (e.g. /api/v1).
 * A site's front controller can host other APIs next to it: ask owns() first, then handle().
 */
final class Router
{
    private Site $site;
    private Contract $contract;
    private Auth $auth;
    private Workflow $workflow;
    private Reader $reader;
    private ?AdminApi $admin;
    /** @var array<string,mixed> */
    private array $features;

    /** @param array<string,mixed> $features advertised in capabilities (accounts, uploads) */
    public function __construct(Site $site, Contract $contract, Auth $auth, Workflow $workflow, Reader $reader, ?AdminApi $admin = null, array $features = [])
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->auth = $auth;
        $this->workflow = $workflow;
        $this->reader = $reader;
        $this->admin = $admin;
        $this->features = $features;
    }

    /** @return list<string> the endpoints, for API index pages */
    public function routes(): array
    {
        $a = $this->site->apiPath();
        return [
            "GET $a/capabilities",
            "GET $a/posts", "POST $a/posts",
            "GET $a/posts/{external_post_id}", "PUT $a/posts/{external_post_id}",
            "GET $a/posts/{external_post_id}/revisions/{revision}",
            "POST $a/posts/{external_post_id}/preview",
            "POST $a/posts/{external_post_id}/review",
            "POST $a/posts/{external_post_id}/publish",
            "POST $a/posts/{external_post_id}/unpublish",
            "GET $a/public/posts", "GET $a/public/posts/{slug}", "GET $a/public/preview?token=",
            "POST $a/session", "GET $a/session", "DELETE $a/session", "POST $a/session/password",
            "GET $a/users", "POST $a/users", "PUT $a/users/{id}", "POST $a/users/{id}/reset-password",
            "GET $a/audit", "GET $a/connections", "GET $a/media", "POST $a/media",
        ];
    }

    /** Route relative to the API base, or null when the path is outside it. */
    private function route(string $path): ?string
    {
        $base = $this->site->apiPath();
        $path = '/' . trim($path, '/');
        if ($path !== $base && strpos($path, $base . '/') !== 0) {
            return null;
        }
        return '/' . trim(substr($path, strlen($base)), '/');
    }

    /** Whether this request is for a journal endpoint. */
    public function owns(Request $request): bool
    {
        $r = $this->route($request->path());
        return $r !== null && ((bool)preg_match('#^/(?:capabilities|posts(?:/.*)?|public/(?:posts(?:/.*)?|preview))$#', $r) || AdminApi::owns($r));
    }

    /** @param list<string> $allowed */
    private static function allow(array $allowed): ApiError
    {
        return new ApiError(405, 'method_not_allowed', 'Use ' . implode(' or ', $allowed) . ' for this endpoint.', ['allow' => implode(', ', $allowed)]);
    }

    public function handle(Request $request): Response
    {
        try {
            return $this->dispatch($request);
        } catch (ApiError $e) {
            return Response::error($e, $this->site->id());
        }
    }

    private function dispatch(Request $req): Response
    {
        $route = $this->route($req->path());
        $method = $req->method();
        $max = (int)$this->contract->limit('max_body_bytes');
        if ($route === null || !$this->owns($req)) {
            throw new ApiError(404, 'not_found', 'No such endpoint.');
        }
        if ($method === 'OPTIONS') {
            return new Response(204, '', ['Allow' => 'GET, POST, PUT, DELETE, OPTIONS']);
        }

        if (AdminApi::owns($route)) {
            if ($this->admin === null) {
                throw new ApiError(503, 'not_configured', 'Blog Admin endpoints are not enabled on this site.');
            }
            return $this->admin->dispatch($route, $req);
        }

        if ($route === '/capabilities') {
            if ($method !== 'GET') throw self::allow(['GET']);
            return Response::ok($this->workflow->capabilities($this->auth->require($req, 'capabilities'), $this->features));
        }

        if ($route === '/posts') {
            if ($method === 'GET') {
                $this->auth->require($req, 'posts.read');
                return Response::ok(['posts' => $this->workflow->list($req->query('status'))]);
            }
            if ($method === 'POST') {
                $actor = $this->auth->require($req, 'posts.create');
                $r = $this->workflow->create($actor, $req->json($max));
                return Response::ok($r['data'], $r['status'], $r['warnings']);
            }
            throw self::allow(['GET', 'POST']);
        }

        if (preg_match('#^/posts/([^/]+)(?:/(preview|review|publish|unpublish|revisions/(\d{1,9})))?$#', $route, $m)) {
            $ext = rawurldecode($m[1]);
            if (!preg_match($this->contract->regex('external_post_id'), $ext)) {
                throw new ApiError(404, 'not_found', 'No post with this external_post_id exists for this site.');
            }
            $action = $m[2] ?? '';
            if ($action === '') {
                if ($method === 'GET') {
                    $this->auth->require($req, 'posts.read');
                    return Response::ok($this->workflow->status($this->workflow->requirePost($ext), $req->query('include') === 'content'));
                }
                if ($method === 'PUT') {
                    $actor = $this->auth->require($req, 'posts.update');
                    $r = $this->workflow->update($actor, $ext, $req->json($max));
                    return Response::ok($r['data'], $r['status'], $r['warnings']);
                }
                throw self::allow(['GET', 'PUT']);
            }
            if (strpos($action, 'revisions/') === 0) {
                if ($method !== 'GET') throw self::allow(['GET']);
                $this->auth->require($req, 'posts.read');
                return Response::ok($this->workflow->revision($ext, (int)$m[3]));
            }
            if ($method !== 'POST') throw self::allow(['POST']);
            $actor = $this->auth->require($req, ['preview' => 'posts.preview', 'review' => 'posts.review', 'publish' => 'posts.publish', 'unpublish' => 'posts.unpublish'][$action]);
            $body = $req->json($max, true);
            switch ($action) {
                case 'preview':
                    return Response::ok($this->workflow->preview($actor, $ext, $body));
                case 'review':
                    return Response::ok($this->workflow->review($actor, $ext, $body));
                case 'publish':
                    return Response::ok($this->workflow->publish($actor, $ext, $body));
                default:
                    return Response::ok($this->workflow->unpublish($actor, $ext, $body));
            }
        }

        if ($route === '/public/posts') {
            if ($method !== 'GET') throw self::allow(['GET']);
            return Response::ok(['posts' => $this->reader->list()]);
        }

        if (preg_match('#^/public/posts/([^/]+)$#', $route, $m)) {
            if ($method !== 'GET') throw self::allow(['GET']);
            $slug = $m[1];
            if (!preg_match($this->contract->regex('slug'), $slug) || strlen($slug) > (int)$this->contract->identifier('slug_max_length')) {
                throw new ApiError(404, 'not_found', 'Article not found.');
            }
            $r = $this->reader->lookup($slug);
            if ($r['kind'] === 'found') {
                return Response::ok(['post' => $r['post']]);
            }
            if ($r['kind'] === 'redirect') {
                throw new ApiError(301, 'moved', 'This article has moved.', ['slug' => $r['slug'], 'url' => $this->site->publicUrl((string)$r['slug'])]);
            }
            if ($r['kind'] === 'gone') {
                throw new ApiError(410, 'gone', 'This article is no longer available.');
            }
            throw new ApiError(404, 'not_found', 'Article not found.');
        }

        if ($route === '/public/preview') {
            if ($method !== 'GET') throw self::allow(['GET']);
            $token = (string)$req->query('token');
            $view = $token !== '' ? $this->reader->preview($token) : null;
            if ($view === null) {
                $r = Response::error(new ApiError(403, 'preview_invalid', 'This preview link is invalid or has expired.'));
            } else {
                $r = Response::ok(['post' => $view]);
            }
            $r->headers['Referrer-Policy'] = 'no-referrer';
            return $r;
        }

        throw new ApiError(404, 'not_found', 'No such endpoint.');
    }
}
