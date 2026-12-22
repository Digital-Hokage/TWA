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
    private Images $images;

    public function __construct(Site $site, Contract $contract, Auth $auth, Workflow $workflow, Reader $reader, Images $images)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->auth = $auth;
        $this->workflow = $workflow;
        $this->reader = $reader;
        $this->images = $images;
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
            "GET $a/media", "POST $a/media",
            "PUT $a/media/{media_id}", "DELETE $a/media/{media_id}",
            "GET $a/public/posts", "GET $a/public/posts/{slug}", "GET $a/public/preview?token=",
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
        return $r !== null && (bool)preg_match('#^/(?:capabilities|posts(?:/.*)?|media(?:/.*)?|public/(?:posts(?:/.*)?|preview))$#', $r);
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

        if ($route === '/capabilities') {
            if ($method !== 'GET') throw self::allow(['GET']);
            return Response::ok($this->workflow->capabilities($this->auth->require($req, 'capabilities')));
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

        if ($route === '/media') {
            if ($method === 'GET') {
                $this->auth->require($req, 'media.read');
                return Response::ok(['media' => $this->images->list()]);
            }
            if ($method === 'POST') {
                $actor = $this->auth->require($req, 'media.write');
                if ($req->file('image') === null && strpos(strtolower((string)$req->header('Content-Type')), 'multipart/form-data') !== 0) {
                    throw new ApiError(415, 'unsupported_media_type', 'Send the image as multipart/form-data, in the field "image".');
                }
                $r = $this->images->add($actor, $req->file('image'), (string)$req->form('alt'), $req->form('site_id'));
                return Response::ok($r, $r['duplicate'] ? 200 : 201);
            }
            throw self::allow(['GET', 'POST']);
        }

        if (preg_match('#^/media/([A-Za-z0-9._-]{1,80})$#', $route, $m)) {
            if ($method === 'PUT') {
                return Response::ok($this->images->describeImage($this->auth->require($req, 'media.write'), $m[1], $req->json($max)));
            }
            if ($method === 'DELETE') {
                return Response::ok($this->images->remove($this->auth->require($req, 'media.delete'), $m[1], $req->json($max, true)));
            }
            throw self::allow(['PUT', 'DELETE']);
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
