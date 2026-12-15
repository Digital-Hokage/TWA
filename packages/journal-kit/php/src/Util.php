<?php
declare(strict_types=1);

namespace JournalKit;

final class Util
{
    /** @param array<mixed> $a */
    public static function isList(array $a): bool
    {
        $i = 0;
        foreach ($a as $k => $_) {
            if ($k !== $i++) {
                return false;
            }
        }
        return true;
    }

    /**
     * Canonical JSON: object keys sorted recursively so the same content always hashes the same.
     * @param mixed $v
     */
    public static function canonicalJson($v): string
    {
        $sort = static function ($x) use (&$sort) {
            if (is_array($x)) {
                if (!self::isList($x)) {
                    ksort($x, SORT_STRING);
                }
                foreach ($x as $k => $item) {
                    $x[$k] = $sort($item);
                }
            }
            return $x;
        };
        return (string)json_encode($sort($v), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    public static function b64url(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    public static function b64urlDecode(string $s): ?string
    {
        if (!preg_match('/^[A-Za-z0-9_-]*$/', $s)) {
            return null;
        }
        $d = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
        return $d === false ? null : $d;
    }

    public static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s\Z');
    }

    public static function slugify(string $text): string
    {
        $ascii = function_exists('iconv') ? @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text) : false;
        $s = strtolower((string)preg_replace('/[^A-Za-z0-9]+/', '-', is_string($ascii) && $ascii !== '' ? $ascii : $text));
        $s = trim($s, '-');
        return $s === '' ? 'section' : substr($s, 0, 60);
    }

    /**
     * @param array<string,mixed> $a
     * @return array<string,mixed>
     */
    public static function withoutNulls(array $a): array
    {
        return array_filter($a, static fn($x) => $x !== null);
    }

    /** @param mixed $v */
    public static function json($v): string
    {
        return (string)json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }
}
