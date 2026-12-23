<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;
use JournalKit\Http\Response;
use JournalKit\Support\ImageSanitizer;

/**
 * Blog Admin endpoints next to the connector workflow (contract.json → accounts, uploads):
 * staff sign-in, account management, the activity log, connection status and media uploads.
 * Each is optional: it answers 503 not_configured when the site's adapters do not provide it.
 */
final class AdminApi
{
    private Site $site;
    private Contract $contract;
    private Auth $auth;
    private Store $store;
    private Media $media;
    private Credentials $credentials;
    private ?Accounts $accounts;

    public function __construct(Site $site, Contract $contract, Auth $auth, Store $store, Media $media, Credentials $credentials, ?Accounts $accounts)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->auth = $auth;
        $this->store = $store;
        $this->media = $media;
        $this->credentials = $credentials;
        $this->accounts = $accounts;
    }

    public static function owns(string $route): bool
    {
        return (bool)preg_match('#^/(?:session(?:/password)?|users(?:/[^/]+(?:/reset-password)?)?|audit|connections|media)$#', $route);
    }

    private function accounts(): Accounts
    {
        if ($this->accounts === null) {
            throw new ApiError(503, 'not_configured', 'Staff accounts are not available on this site. Use a connector token.');
        }
        return $this->accounts;
    }

    private function staff(): StaffStore
    {
        if (!$this->store instanceof StaffStore) {
            throw new ApiError(503, 'not_configured', 'The activity log is not available on this site.');
        }
        return $this->store;
    }

    /** @param list<string> $allowed */
    private static function allow(array $allowed): ApiError
    {
        return new ApiError(405, 'method_not_allowed', 'Use ' . implode(' or ', $allowed) . ' for this endpoint.', ['allow' => implode(', ', $allowed)]);
    }

    public function dispatch(string $route, Request $req): Response
    {
        $method = $req->method();
        $max = (int)$this->contract->limit('max_body_bytes');

        if ($route === '/session') {
            if ($method === 'POST') {
                $r = Response::ok($this->accounts()->signIn($req->json(8192), $req->clientIp()));
                $r->headers['Cache-Control'] = 'no-store';
                return $r;
            }
            if ($method === 'GET') {
                return Response::ok($this->accounts()->current($this->auth->require($req, 'capabilities', true)));
            }
            if ($method === 'DELETE') {
                $this->accounts()->signOut($this->auth->require($req, 'capabilities', true));
                return Response::ok(['signed_out' => true]);
            }
            throw self::allow(['GET', 'POST', 'DELETE']);
        }
        if ($route === '/session/password') {
            if ($method !== 'POST') throw self::allow(['POST']);
            $actor = $this->auth->require($req, 'capabilities', true);
            return Response::ok($this->accounts()->changePassword($actor, $req->json(8192)));
        }

        if ($route === '/users') {
            if ($method === 'GET') {
                $this->auth->require($req, 'users.manage');
                return Response::ok(['users' => $this->accounts()->listUsers(), 'roles' => $this->accounts()->roles()]);
            }
            if ($method === 'POST') {
                $actor = $this->auth->require($req, 'users.manage');
                return Response::ok($this->accounts()->createUser($actor, $req->json(8192)), 201);
            }
            throw self::allow(['GET', 'POST']);
        }
        if (preg_match('#^/users/([a-z0-9-]{1,60})(/reset-password)?$#', $route, $m)) {
            $actor = $this->auth->require($req, 'users.manage');
            if (!empty($m[2])) {
                if ($method !== 'POST') throw self::allow(['POST']);
                return Response::ok($this->accounts()->resetPassword($actor, $m[1]));
            }
            if ($method !== 'PUT') throw self::allow(['PUT']);
            return Response::ok(['user' => $this->accounts()->updateUser($actor, $m[1], $req->json(8192))]);
        }
        if (strpos($route, '/users/') === 0) {
            throw new ApiError(404, 'not_found', 'No such account.');
        }

        if ($route === '/audit') {
            if ($method !== 'GET') throw self::allow(['GET']);
            $this->auth->require($req, 'audit.read');
            $limit = max(1, min(500, (int)($req->query('limit') ?? 100)));
            $names = $this->names();
            $entries = array_map(static fn($e) => $e + ['actor_name' => $names[$e['actor_id']] ?? null], $this->staff()->listAudit($req->query('post'), $req->query('actor'), $limit));
            return Response::ok(['entries' => $entries]);
        }

        if ($route === '/connections') {
            if ($method !== 'GET') throw self::allow(['GET']);
            $this->auth->require($req, 'connections.read');
            return Response::ok($this->connections());
        }

        if ($route === '/media') {
            if (!$this->media instanceof MediaLibrary) {
                throw new ApiError(503, 'not_configured', 'Uploads are not available on this site. Use images already on the site or an approved host.');
            }
            if ($method === 'GET') {
                $this->auth->require($req, 'media.read');
                return Response::ok(['uploads' => $this->media->uploads(200)]);
            }
            if ($method === 'POST') {
                $actor = $this->auth->require($req, 'media.upload');
                return Response::ok(['upload' => $this->upload($req, $actor)], 201);
            }
            throw self::allow(['GET', 'POST']);
        }

        throw new ApiError(404, 'not_found', 'No such endpoint.');
    }

    /** @return array<string,string> actor id → display name (staff accounts and connector labels) */
    public function names(): array
    {
        $names = [];
        if ($this->credentials instanceof CredentialDirectory) {
            foreach ($this->credentials->listCredentials() as $c) {
                $names[(string)$c['actor']] = (string)($c['label'] ?? $c['actor']);
            }
        }
        if ($this->accounts !== null) {
            $names = $this->accounts->names() + $names;
        }
        return $names;
    }

    /** @return array<string,mixed> */
    private function connections(): array
    {
        $activity = $this->store instanceof StaffStore ? $this->store->actorActivity() : [];
        $list = [];
        if ($this->credentials instanceof CredentialDirectory) {
            foreach ($this->credentials->listCredentials() as $c) {
                $a = $activity[(string)$c['actor']] ?? null;
                $list[] = [
                    'actor' => (string)$c['actor'],
                    'label' => (string)($c['label'] ?? $c['actor']),
                    'role' => (string)$c['role'],
                    'site_scoped' => isset($c['site_id']) && $c['site_id'] === $this->site->id(),
                    'kind' => strpos((string)$c['actor'], 'portal:') === 0 ? 'portal' : ($c['role'] === 'agent' ? 'agent' : 'token'),
                    'last_seen_at' => $a['last_seen_at'] ?? null,
                    'last_route' => $a['last_route'] ?? null,
                    'requests' => $a['requests'] ?? 0,
                ];
            }
        }
        return [
            'site_id' => $this->site->id(),
            'api_version' => $this->contract->apiVersion(),
            'kit_version' => $this->contract->version(),
            'schema_versions' => $this->contract->schemaVersions(),
            'credentials' => $list,
            'listing_available' => $this->credentials instanceof CredentialDirectory,
        ];
    }

    /** @param array<string,mixed> $actor */
    private function upload(Request $req, array $actor): array
    {
        $rules = (array)($this->contract->raw()['uploads'] ?? []);
        $type = strtolower(trim(explode(';', (string)$req->header('Content-Type'))[0]));
        if (!in_array($type, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            throw new ApiError(415, 'unsupported_media_type', 'Send the image bytes with Content-Type image/jpeg, image/png or image/webp.');
        }
        $name = (string)($req->query('filename') ?? 'upload');
        $name = mb_substr(trim((string)preg_replace('/[\x00-\x1F\x7F\/\\\\]+/u', '', $name)), 0, 120) ?: 'upload';
        $bytes = $req->body((int)($rules['max_bytes'] ?? 5242880));
        if ($bytes === '') {
            throw new ApiError(422, 'validation_failed', 'The upload is empty.', ['fields' => [['path' => '$body', 'message' => 'Empty.']]]);
        }
        $img = ImageSanitizer::sanitize($bytes);
        $declared = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$type];
        if ($declared !== $img['ext']) {
            throw new ApiError(415, 'unsupported_media_type', 'The file content does not match its type (' . $type . ').');
        }
        $stored = $this->media->store($img['bytes'], ['ext' => $img['ext'], 'width' => $img['width'], 'height' => $img['height'], 'original_name' => $name, 'actor' => (string)$actor['actor_id']]);
        $this->store->audit((string)$actor['actor_id'], 'media.upload', $stored['src'], ['bytes' => $stored['bytes'], 'width' => $stored['width'], 'height' => $stored['height']]);
        return $stored;
    }
}
