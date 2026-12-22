<?php
declare(strict_types=1);

namespace JournalKit\Http;

use JournalKit\ApiError;
use JournalKit\Util;

/** An incoming HTTP request. Build it from PHP globals, or explicitly (tests, other front controllers). */
final class Request
{
    private string $method;
    private string $path;
    /** @var array<string,mixed> */
    private array $query;
    /** @var array<string,string> lower-cased header name => value */
    private array $headers;
    private ?string $body;
    /** @var (callable(int):string)|null */
    private $bodyReader;
    private bool $https;
    /** @var array<string,string> fields of a multipart/form-data body */
    private array $form;
    /** @var array<string,array{path:string,name:string,size:int,error:int}> its files */
    private array $files;

    /**
     * @param array<string,mixed> $query
     * @param array<string,string> $headers
     * @param (callable(int):string)|null $bodyReader reads at most N+1 bytes of the body on first use
     * @param array<string,string> $form fields of a multipart/form-data body
     * @param array<string,array{path:string,name:string,size:int,error:int}> $files its files
     */
    public function __construct(string $method, string $path, array $query = [], array $headers = [], ?string $body = null, bool $https = false, ?callable $bodyReader = null, array $form = [], array $files = [])
    {
        $this->method = strtoupper($method);
        $this->path = $path === '' ? '/' : $path;
        $this->query = $query;
        $this->headers = [];
        foreach ($headers as $k => $v) {
            $this->headers[strtolower((string)$k)] = (string)$v;
        }
        $this->body = $body;
        $this->bodyReader = $bodyReader;
        $this->https = $https;
        $this->form = $form;
        $this->files = $files;
    }

    public static function fromGlobals(): self
    {
        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (!is_string($v) || $v === '') {
                continue;
            }
            if (strpos($k, 'REDIRECT_HTTP_') === 0) {
                $headers[str_replace('_', '-', substr($k, 14))] ??= $v;
            } elseif (strpos($k, 'HTTP_') === 0) {
                $headers[str_replace('_', '-', substr($k, 5))] = $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['CONTENT-TYPE'] = (string)$_SERVER['CONTENT_TYPE'];
        }
        if (function_exists('getallheaders')) {
            foreach ((array)getallheaders() as $k => $v) {
                $headers[(string)$k] = (string)$v;
            }
        }
        $https = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off');
        $path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
        $reader = static function (int $max): string {
            $in = fopen('php://input', 'rb');
            return $in ? (string)stream_get_contents($in, $max + 1) : '';
        };
        $req = new self((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'), $path, $_GET, $headers, null, $https, $reader, array_filter($_POST, 'is_string'), self::uploads());
        if (!$https && strtolower((string)$req->header('X-Forwarded-Proto')) === 'https') {
            $req->https = true;
        }
        return $req;
    }

    /** @return array<string,array{path:string,name:string,size:int,error:int}> single files only, each really uploaded */
    private static function uploads(): array
    {
        $out = [];
        foreach ($_FILES as $field => $f) {
            if (!is_string($f['tmp_name'] ?? null)) {
                continue;
            }
            $ok = $f['error'] !== UPLOAD_ERR_OK || is_uploaded_file($f['tmp_name']);
            $out[(string)$field] = ['path' => $f['tmp_name'], 'name' => (string)$f['name'], 'size' => (int)$f['size'], 'error' => $ok ? (int)$f['error'] : UPLOAD_ERR_PARTIAL];
        }
        return $out;
    }

    /** One field of a multipart/form-data body. */
    public function form(string $name): ?string
    {
        return $this->form[$name] ?? null;
    }

    /** @return array{path:string,name:string,size:int,error:int}|null one file of a multipart/form-data body */
    public function file(string $name): ?array
    {
        return $this->files[$name] ?? null;
    }

    public function method(): string
    {
        return $this->method;
    }

    public function path(): string
    {
        return $this->path;
    }

    public function query(string $name): ?string
    {
        $v = $this->query[$name] ?? null;
        return is_string($v) ? $v : null;
    }

    /** @param array<string,mixed> $query */
    public function withQuery(array $query): self
    {
        $r = clone $this;
        $r->query = $query + $this->query;
        return $r;
    }

    public function header(string $name): ?string
    {
        $v = $this->headers[strtolower($name)] ?? null;
        return ($v === null || $v === '') ? null : $v;
    }

    public function isHttps(): bool
    {
        return $this->https;
    }

    /** Bearer token from Authorization, or from the site's fallback header for hosts that strip it. */
    public function bearerToken(?string $fallbackHeader = null): ?string
    {
        $auth = $this->header('Authorization');
        if ($auth !== null && preg_match('/^\s*Bearer\s+(\S+)\s*$/i', $auth, $m)) {
            return $m[1];
        }
        foreach (array_filter([$fallbackHeader, 'X-Journal-Token']) as $h) {
            $alt = $this->header((string)$h);
            if ($alt !== null) {
                return trim($alt);
            }
        }
        return null;
    }

    public function body(int $maxBytes): string
    {
        if ($this->body === null) {
            $this->body = $this->bodyReader ? ($this->bodyReader)($maxBytes) : '';
        }
        if (strlen($this->body) > $maxBytes) {
            throw new ApiError(413, 'payload_too_large', 'Request body is larger than ' . $maxBytes . ' bytes.');
        }
        return $this->body;
    }

    /** @return array<string,mixed> the JSON object body; an empty body gives [] when $allowEmpty */
    public function json(int $maxBytes, bool $allowEmpty = false): array
    {
        $raw = $this->body($maxBytes);
        if ($allowEmpty && trim($raw) === '') {
            return [];
        }
        $type = strtolower((string)$this->header('Content-Type'));
        if (strpos($type, 'application/json') !== 0) {
            throw new ApiError(415, 'unsupported_media_type', 'Send the request body as application/json.');
        }
        try {
            $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
        } catch (\JsonException $e) {
            throw new ApiError(400, 'invalid_json', 'Request body is not valid JSON.');
        }
        if (!is_array($data) || ($data !== [] && Util::isList($data))) {
            throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object.');
        }
        return $data;
    }
}
