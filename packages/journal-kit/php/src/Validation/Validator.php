<?php
declare(strict_types=1);

namespace JournalKit\Validation;

use JournalKit\Media;
use JournalKit\Util;

/**
 * Field-level validation with path-addressed errors and warnings.
 * Text never carries markup: raw HTML is rejected and the only inline formatting is
 * **bold**, *italic* and [label](url), which trusted components render.
 */
final class Validator
{
    /** @var list<array{path:string,message:string}> */
    public array $errors = [];
    /** @var list<array{path:string,message:string}> */
    public array $warnings = [];
    private Media $media;
    /** @var list<string> */
    private array $extensions;

    /** @param list<string> $extensions allowed image extensions (contract.json → media.extensions) */
    public function __construct(Media $media, array $extensions)
    {
        $this->media = $media;
        $this->extensions = array_map('strtolower', $extensions);
    }

    public function error(string $path, string $message): void
    {
        $this->errors[] = ['path' => $path, 'message' => $message];
    }

    public function warn(string $path, string $message): void
    {
        $this->warnings[] = ['path' => $path, 'message' => $message];
    }

    /**
     * @param mixed $v
     * @param list<string> $allowed
     * @param list<string> $required
     * @return array<string,mixed>|null
     */
    public function object($v, string $path, array $allowed, array $required = []): ?array
    {
        if (!is_array($v) || ($v !== [] && Util::isList($v))) {
            $this->error($path, 'Must be an object.');
            return null;
        }
        foreach (array_keys($v) as $k) {
            if (!in_array($k, $allowed, true)) {
                $this->error($path . '.' . $k, 'Unknown field. Allowed fields: ' . implode(', ', $allowed) . '.');
            }
        }
        foreach ($required as $k) {
            if (!array_key_exists($k, $v) || $v[$k] === null) {
                $this->error($path . '.' . $k, 'Required.');
            }
        }
        return $v;
    }

    /**
     * @param mixed $v
     * @return list<mixed>|null
     */
    public function list($v, string $path, int $min, int $max): ?array
    {
        if ($v === null) {
            if ($min > 0) {
                $this->error($path, 'Required.');
            }
            return $min > 0 ? null : [];
        }
        if (!is_array($v) || !Util::isList($v)) {
            $this->error($path, 'Must be an array.');
            return null;
        }
        if (count($v) < $min || count($v) > $max) {
            $this->error($path, "Must contain between $min and $max items.");
            return null;
        }
        return $v;
    }

    /** @param mixed $v */
    public function text($v, string $path, int $max, bool $required = true, bool $rich = false, bool $multiline = false, int $min = 1): ?string
    {
        if ($v === null || $v === '') {
            if ($required) {
                $this->error($path, 'Required.');
            }
            return null;
        }
        if (!is_string($v)) {
            $this->error($path, 'Must be a string.');
            return null;
        }
        if (!preg_match('//u', $v)) {
            $this->error($path, 'Must be valid UTF-8 text.');
            return null;
        }
        $s = str_replace(["\r\n", "\r", "\t"], ["\n", "\n", ' '], $v);
        $s = (string)preg_replace('/[\x{0000}-\x{0008}\x{000B}\x{000C}\x{000E}-\x{001F}\x{007F}\x{200B}-\x{200D}\x{2060}\x{FEFF}]/u', '', $s);
        $s = $multiline ? (string)preg_replace("/\n{3,}/", "\n\n", $s) : (string)preg_replace('/\s*\n\s*/', ' ', $s);
        $s = trim($s);
        $len = mb_strlen($s, 'UTF-8');
        if ($len < $min) {
            if ($required) {
                $this->error($path, "Must be at least $min characters.");
            }
            return $required ? null : ($s === '' ? null : $s);
        }
        if ($len > $max) {
            $this->error($path, "Must be at most $max characters (got $len).");
            return null;
        }
        if (preg_match('/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>|<!--|<!\[CDATA\[|<\?|<![A-Za-z]/', $s)) {
            $this->error($path, 'Raw HTML is not allowed. Use content blocks, and **bold**, *italic* or [label](https://…) for inline formatting.');
            return null;
        }
        if (preg_match('/\]\(\s*(?:javascript|vbscript|data|file)\s*:/i', $s)) {
            $this->error($path, 'Links must not use javascript:, vbscript: or data: URLs.');
            return null;
        }
        if ($rich && preg_match_all('/\[([^\[\]\n]{1,300})\]\(([^()\s]{1,2048})\)/u', $s, $m, PREG_SET_ORDER)) {
            foreach ($m as $i => $match) {
                $this->link($match[2], $path . '.link[' . $i . ']', true);
            }
        }
        return $s;
    }

    /**
     * @param mixed $v
     * @param list<string> $allowed
     */
    public function enum($v, string $path, array $allowed, bool $required = false): ?string
    {
        if ($v === null) {
            if ($required) {
                $this->error($path, 'Required. One of: ' . implode(', ', $allowed) . '.');
            }
            return null;
        }
        if (!is_string($v) || !in_array($v, $allowed, true)) {
            $this->error($path, 'Must be one of: ' . implode(', ', $allowed) . '.');
            return null;
        }
        return $v;
    }

    /** @param mixed $v */
    public function bool($v, string $path): ?bool
    {
        if ($v === null) {
            return null;
        }
        if (!is_bool($v)) {
            $this->error($path, 'Must be true or false.');
            return null;
        }
        return $v;
    }

    /** @param mixed $v */
    public function int($v, string $path, int $min, int $max, bool $required = true): ?int
    {
        if ($v === null) {
            if ($required) {
                $this->error($path, 'Required.');
            }
            return null;
        }
        if (!is_int($v) || $v < $min || $v > $max) {
            $this->error($path, "Must be a whole number between $min and $max.");
            return null;
        }
        return $v;
    }

    /** @param mixed $v */
    public function date($v, string $path, bool $required): ?string
    {
        if ($v === null) {
            if ($required) {
                $this->error($path, 'Required (YYYY-MM-DD).');
            }
            return null;
        }
        if (!is_string($v) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) || !checkdate((int)$m[2], (int)$m[3], (int)$m[1])) {
            $this->error($path, 'Must be a date in YYYY-MM-DD format.');
            return null;
        }
        return $v;
    }

    /** @param mixed $v */
    public function link($v, string $path, bool $required = true): ?string
    {
        if ($v === null || $v === '') {
            if ($required) {
                $this->error($path, 'Required.');
            }
            return null;
        }
        if (!is_string($v) || strlen($v) > 2048 || preg_match('/[\s\x00-\x1F\x7F<>"\'`\\\\]/', $v)) {
            $this->error($path, 'Must be a URL without spaces, quotes or angle brackets.');
            return null;
        }
        if (preg_match('/^#[A-Za-z0-9_-]{1,80}$/', $v)) {
            return $v;
        }
        if (preg_match('#^/(?!/)[A-Za-z0-9._~!$&()*+,;=:@%/?-]*(?:\#[A-Za-z0-9_-]*)?$#', $v)) {
            if (strpos($v, '..') !== false) {
                $this->error($path, 'Site paths must not contain "..".');
                return null;
            }
            return $v;
        }
        if (preg_match('/^mailto:[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/', $v) || preg_match('/^tel:\+?[0-9() -]{3,24}$/', $v)) {
            return $v;
        }
        $parts = parse_url($v);
        $scheme = strtolower((string)($parts['scheme'] ?? ''));
        if (!in_array($scheme, ['https', 'http'], true)) {
            $this->error($path, 'Links must be https://, http://, mailto:, tel:, a site path such as /about/, or an #anchor.');
            return null;
        }
        $host = strtolower((string)($parts['host'] ?? ''));
        if ($host === '' || strpos($host, '.') === false || isset($parts['user']) || isset($parts['pass'])) {
            $this->error($path, 'Links must include a valid public host name and no credentials.');
            return null;
        }
        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            $this->error($path, 'Links must use a domain name, not an IP address.');
            return null;
        }
        if ($scheme === 'http') {
            $this->warn($path, 'Prefer https:// links.');
        }
        return $v;
    }

    /** Universal image rules first, then the site's media adapter decides where images may live. */
    private function mediaSrc(string $src, string $path): ?string
    {
        $extOk = static function (string $p, array $exts): bool {
            $dot = strrpos($p, '.');
            return $dot !== false && in_array(strtolower(substr($p, $dot + 1)), $exts, true);
        };
        $exts = implode(', ', $this->extensions);
        $rules = $this->media->describe();
        if (preg_match('#^/(?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+$#', $src) && strpos($src, '..') === false) {
            if (!$extOk($src, $this->extensions)) {
                $this->error($path, "Images must be $exts (SVG is not accepted).");
                return null;
            }
            if (!$this->media->allowsPath($src)) {
                $this->error($path, 'Use an image under one of this site\'s media paths (' . implode(', ', $rules['site_paths']) . ') or an https URL on an approved host.');
                return null;
            }
            return $src;
        }
        if (preg_match('#^https://#i', $src)) {
            $parts = parse_url($src);
            $host = strtolower((string)($parts['host'] ?? ''));
            $p = (string)($parts['path'] ?? '');
            if ($parts === false || isset($parts['user']) || isset($parts['pass']) || $host === '' || !$this->media->allowsHost($host)) {
                $this->error($path, 'Image host is not on the approved list (' . implode(', ', $rules['approved_hosts']) . '). Use a site path such as ' . ($rules['site_paths'][0] ?? '/images/') . '… or an approved host.');
                return null;
            }
            if (!$extOk($p, $this->extensions) || preg_match('/[\s<>"\'`\\\\]/', $src) || strpos($p, '..') !== false) {
                $this->error($path, "Images must be $exts URLs.");
                return null;
            }
            return $src;
        }
        $this->error($path, 'Use a site path (' . implode(', ', $rules['site_paths']) . ') or an https:// URL on an approved host.');
        return null;
    }

    /**
     * @param mixed $v
     * @return array<string,mixed>|null
     */
    public function media($v, string $path, bool $withCaption = true): ?array
    {
        $allowed = $withCaption ? ['src', 'alt', 'caption', 'credit', 'decorative', 'focal'] : ['src', 'alt', 'credit', 'decorative', 'focal'];
        $o = $this->object($v, $path, $allowed, ['src']);
        if ($o === null) {
            return null;
        }
        $src = $o['src'] ?? null;
        $cleanSrc = is_string($src) ? $this->mediaSrc($src, $path . '.src') : null;
        if (!is_string($src) && $src !== null) {
            $this->error($path . '.src', 'Required string.');
        }
        $decorative = $this->bool($o['decorative'] ?? null, $path . '.decorative') ?? false;
        $alt = $decorative
            ? ($this->text($o['alt'] ?? null, $path . '.alt', 300, false) ?? '')
            : $this->text($o['alt'] ?? null, $path . '.alt', 300, true);
        if (!$decorative && ($o['alt'] ?? null) === null) {
            $this->warn($path . '.alt', 'Describe the image for screen-reader users, or set "decorative": true if it adds no information.');
        }
        $out = ['src' => $cleanSrc, 'alt' => $alt ?? ''];
        if ($withCaption && ($cap = $this->text($o['caption'] ?? null, $path . '.caption', 300, false)) !== null) {
            $out['caption'] = $cap;
        }
        if (($credit = $this->text($o['credit'] ?? null, $path . '.credit', 120, false)) !== null) {
            $out['credit'] = $credit;
        }
        if ($decorative) {
            $out['decorative'] = true;
        }
        if (($focal = $this->enum($o['focal'] ?? null, $path . '.focal', ['center', 'top', 'bottom'])) !== null) {
            $out['focal'] = $focal;
        }
        return $out;
    }
}
