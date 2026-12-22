<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * One site's configuration: the committed site.json (branding, topics, paths, copy, media rules)
 * plus runtime settings the integration supplies per environment:
 *
 *   base_url             string  required  e.g. https://example.org (no trailing slash)
 *   require_https        bool    default true; authenticated API calls over http are refused
 *   review_policy        ?string overrides site.json review.default_policy
 *   preview_ttl_seconds  ?int    clamped to contract limits
 *   web_root             ?string absolute path of the deployed static site; gives the defaults below
 *   shell_file           ?string exported article shell (default {web_root}{journal}/__shell/index.html)
 *   not_found_file       ?string the site's 404 page (default {web_root}/404.html)
 */
final class Site
{
    /** @var array<string,mixed> */
    private array $c;
    /** @var array<string,mixed> */
    private array $rt;
    private Contract $contract;

    /**
     * @param array<string,mixed> $config  decoded site.json
     * @param array<string,mixed> $runtime
     */
    public function __construct(array $config, array $runtime, ?Contract $contract = null)
    {
        $this->contract = $contract ?? Contract::load();
        $this->c = $config;
        $this->rt = $runtime;
        $this->check();
    }

    /** @param array<string,mixed> $runtime */
    public static function fromFile(string $jsonFile, array $runtime, ?Contract $contract = null): self
    {
        $raw = is_file($jsonFile) ? file_get_contents($jsonFile) : false;
        $data = $raw === false ? null : json_decode($raw, true);
        if (!is_array($data)) {
            throw new ApiError(503, 'not_configured', 'The journal site configuration is missing or is not valid JSON.');
        }
        return new self($data, $runtime, $contract);
    }

    /** "^1.2.0" is satisfied by 1.2.0 … <2.0.0. */
    public static function satisfies(string $range, string $version): bool
    {
        if (!preg_match('/^\^(\d+)\.(\d+)\.(\d+)$/', $range, $m) || !preg_match('/^(\d+)\.\d+\.\d+/', $version, $v)) {
            return false;
        }
        return $m[1] === $v[1] && version_compare($version, "$m[1].$m[2].$m[3]", '>=');
    }

    private function check(): void
    {
        $missing = [];
        foreach (['kit', 'site_id', 'name', 'journal_name', 'origin', 'paths', 'locale', 'time_zone', 'languages', 'topics', 'media', 'seo'] as $k) {
            if (!isset($this->c[$k])) {
                $missing[] = $k;
            }
        }
        if (!isset($this->c['paths']['journal'], $this->c['paths']['api'])) {
            $missing[] = 'paths.journal/paths.api';
        }
        if ($missing) {
            throw new ApiError(503, 'not_configured', 'Site configuration is incomplete: ' . implode(', ', $missing) . '.');
        }
        if (!self::satisfies((string)$this->c['kit'], $this->contract->version())) {
            throw new ApiError(503, 'not_configured', "Site configuration needs journal-kit {$this->c['kit']} but this server runs {$this->contract->version()}.");
        }
        if (!preg_match($this->contract->regex('site_id'), (string)$this->c['site_id'])) {
            throw new ApiError(503, 'not_configured', 'site_id is not a valid identifier.');
        }
        $base = (string)($this->rt['base_url'] ?? '');
        if (!preg_match('#^https?://[^/\s]+$#', rtrim($base, '/'))) {
            throw new ApiError(503, 'not_configured', 'The runtime base_url is missing or invalid.');
        }
        $this->rt['base_url'] = rtrim($base, '/');
    }

    /** @return array<string,mixed> the site.json data */
    public function config(): array
    {
        return $this->c;
    }

    public function id(): string
    {
        return (string)$this->c['site_id'];
    }

    public function name(): string
    {
        return (string)$this->c['name'];
    }

    public function journalName(): string
    {
        return (string)$this->c['journal_name'];
    }

    public function baseUrl(): string
    {
        return (string)$this->rt['base_url'];
    }

    public function host(): string
    {
        return strtolower((string)parse_url($this->baseUrl(), PHP_URL_HOST));
    }

    public function requireHttps(): bool
    {
        return (bool)($this->rt['require_https'] ?? true);
    }

    public function journalPath(): string
    {
        return rtrim((string)$this->c['paths']['journal'], '/');
    }

    public function apiPath(): string
    {
        return rtrim((string)$this->c['paths']['api'], '/');
    }

    public function deskPath(): ?string
    {
        return isset($this->c['paths']['desk']) ? rtrim((string)$this->c['paths']['desk'], '/') : null;
    }

    public function schemaPath(): ?string
    {
        return $this->c['paths']['schema'] ?? null;
    }

    public function dataElementId(): string
    {
        return (string)($this->c['data_element_id'] ?? 'journal-kit-data');
    }

    public function tokenHeader(): ?string
    {
        return isset($this->c['token_header']) ? (string)$this->c['token_header'] : null;
    }

    /** @return list<string> */
    public function topicIds(): array
    {
        return array_values(array_map(static fn($t) => (string)$t['id'], $this->c['topics']));
    }

    /** @return list<string> topics whose articles count as sensitive (health_content) */
    public function sensitiveTopicIds(): array
    {
        return array_values(array_map(static fn($t) => (string)$t['id'], array_filter($this->c['topics'], static fn($t) => !empty($t['sensitive']))));
    }

    /** @return list<array{id:string,label:string,sensitive:bool}> */
    public function topics(): array
    {
        return array_values(array_map(static fn($t) => ['id' => (string)$t['id'], 'label' => (string)$t['label'], 'sensitive' => !empty($t['sensitive'])], $this->c['topics']));
    }

    /** @return list<string> */
    public function languages(): array
    {
        return array_values(array_map(static fn($l) => (string)$l['code'], $this->c['languages']));
    }

    public function defaultLanguage(): string
    {
        return $this->languages()[0];
    }

    public function ogLocale(string $language): ?string
    {
        foreach ($this->c['languages'] as $l) {
            if ($l['code'] === $language) {
                return $l['og_locale'] ?? null;
            }
        }
        return null;
    }

    public function layoutLabel(string $layout): string
    {
        return (string)($this->c['layouts'][$layout]['label'] ?? $this->contract->layout($layout)['label']);
    }

    /** @return mixed */
    public function seo(string $key, $default = null)
    {
        return $this->c['seo'][$key] ?? $default;
    }

    public function titleSuffix(): string
    {
        return (string)$this->seo('title_suffix', ' · ' . $this->journalName());
    }

    public function copy(string $key, string $default): string
    {
        $v = $this->c['copy'][$key] ?? null;
        return is_string($v) && $v !== '' ? $v : $default;
    }

    /** @return list<string> configured media folders, e.g. ["/images/"] */
    public function mediaPaths(): array
    {
        return array_values($this->c['media']['site_paths'] ?? []);
    }

    /** @return list<string> */
    public function mediaHosts(): array
    {
        return array_values($this->c['media']['approved_hosts'] ?? []);
    }

    public function reviewPolicy(): string
    {
        $p = (string)($this->rt['review_policy'] ?? $this->c['review']['default_policy'] ?? $this->contract->defaultReviewPolicy());
        return in_array($p, $this->contract->reviewPolicies(), true) ? $p : $this->contract->defaultReviewPolicy();
    }

    /**
     * What "sensitive" (health_content) means on this site, in the words an editor's screen uses:
     * site.json → review.sensitive. @return array<string,string>
     */
    public function sensitiveCopy(): array
    {
        return array_map('strval', (array)($this->c['review']['sensitive'] ?? []));
    }

    public function previewTtl(): int
    {
        $lim = $this->contract->limit('preview_ttl_seconds');
        $ttl = (int)($this->rt['preview_ttl_seconds'] ?? $lim['default']);
        return max((int)$lim['min'], min($ttl, (int)$lim['max']));
    }

    public function shellFile(): ?string
    {
        if (isset($this->rt['shell_file'])) {
            return (string)$this->rt['shell_file'];
        }
        return isset($this->rt['web_root']) ? rtrim((string)$this->rt['web_root'], '/\\') . $this->journalPath() . '/__shell/index.html' : null;
    }

    public function notFoundFile(): ?string
    {
        if (isset($this->rt['not_found_file'])) {
            return (string)$this->rt['not_found_file'];
        }
        return isset($this->rt['web_root']) ? rtrim((string)$this->rt['web_root'], '/\\') . '/404.html' : null;
    }

    public function absoluteUrl(string $pathOrUrl): string
    {
        return strpos($pathOrUrl, '/') === 0 ? $this->baseUrl() . $pathOrUrl : $pathOrUrl;
    }

    /** '/' or, on a site whose addresses have no trailing slash (paths.trailing_slash: false), ''. */
    private function end(): string
    {
        return ($this->c['paths']['trailing_slash'] ?? true) ? '/' : '';
    }

    public function journalUrl(): string
    {
        return $this->baseUrl() . $this->journalPath() . $this->end();
    }

    /** Path of an article, e.g. /blog/my-slug/ */
    public function articlePath(string $slug): string
    {
        return $this->journalPath() . '/' . rawurlencode($slug) . $this->end();
    }

    public function publicUrl(string $slug): string
    {
        return $this->baseUrl() . $this->articlePath($slug);
    }

    public function previewUrl(string $token): string
    {
        return $this->baseUrl() . $this->journalPath() . '/preview' . $this->end() . '?token=' . $token;
    }
}
