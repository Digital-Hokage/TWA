<?php
declare(strict_types=1);

namespace JournalKit\Http;

use JournalKit\ApiError;

/** An outgoing response. Front controllers call send(); tests can inspect it directly. */
final class Response
{
    public int $status;
    /** @var array<string,string> */
    public array $headers;
    public string $body;

    /** @param array<string,string> $headers */
    public function __construct(int $status, string $body = '', array $headers = [])
    {
        $this->status = $status;
        $this->body = $body;
        $this->headers = $headers;
    }

    /**
     * @param array<string,mixed> $payload
     * @param array<string,string> $headers override the JSON defaults
     */
    public static function json(int $status, array $payload, array $headers = []): self
    {
        return new self($status, (string)json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), $headers + [
            'Content-Type' => 'application/json; charset=utf-8',
            'Cache-Control' => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
            'X-Robots-Tag' => 'noindex, nofollow',
        ]);
    }

    /**
     * The success envelope: {"ok":true,"data":…,"warnings":[…]}
     * @param array<string,mixed> $data
     * @param list<array<string,string>> $warnings
     */
    public static function ok(array $data, int $status = 200, array $warnings = []): self
    {
        $body = ['ok' => true, 'data' => $data];
        if ($warnings) {
            $body['warnings'] = array_values($warnings);
        }
        return self::json($status, $body);
    }

    /** The error envelope: {"ok":false,"error":{"code":…,"message":…,…details}} */
    public static function error(ApiError $e, string $realm = 'journal'): self
    {
        $err = ['code' => $e->errorCode, 'message' => $e->getMessage()];
        if ($e->details) {
            $err = array_merge($err, $e->details);
        }
        $headers = [];
        if ($e->status === 301 && isset($e->details['url'])) {
            $headers['Location'] = (string)$e->details['url'];
        }
        if ($e->status === 401) {
            $headers['WWW-Authenticate'] = 'Bearer realm="' . preg_replace('/[^a-z0-9-]/', '', $realm) . '"';
        }
        if ($e->status === 405 && isset($e->details['allow'])) {
            $headers['Allow'] = (string)$e->details['allow'];
        }
        return self::json($e->status, ['ok' => false, 'error' => $err], $headers);
    }

    public static function internalError(): self
    {
        return self::error(new ApiError(500, 'internal_error', 'Something went wrong on the server. The request was not completed; it is safe to retry.'));
    }

    /** @param array<string,string> $headers */
    public static function html(int $status, string $html, array $headers = []): self
    {
        return new self($status, $html, $headers + [
            'Content-Type' => 'text/html; charset=utf-8',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function send(): void
    {
        http_response_code($this->status);
        foreach ($this->headers as $k => $v) {
            header($k . ': ' . $v);
        }
        echo $this->body;
    }
}
