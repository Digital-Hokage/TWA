<?php
declare(strict_types=1);

namespace JournalKit;

/** Read-only view of contract/contract.json: presets, blocks, roles, rules and limits. */
final class Contract
{
    /** @var array<string,mixed> */
    private array $c;
    private static ?Contract $default = null;

    /** @param array<string,mixed> $data */
    public function __construct(array $data)
    {
        $this->c = $data;
    }

    public static function load(?string $file = null): self
    {
        if ($file === null && self::$default !== null) {
            return self::$default;
        }
        $path = $file ?? dirname(__DIR__, 2) . '/contract/contract.json';
        $raw = is_file($path) ? file_get_contents($path) : false;
        $data = $raw === false ? null : json_decode($raw, true);
        if (!is_array($data) || ($data['kit'] ?? null) !== 'journal-kit') {
            throw new ApiError(503, 'not_configured', 'journal-kit contract.json is missing or invalid.');
        }
        $c = new self($data);
        if ($file === null) {
            self::$default = $c;
        }
        return $c;
    }

    /** @return array<string,mixed> */
    public function raw(): array
    {
        return $this->c;
    }

    public function version(): string
    {
        return (string)$this->c['kit_version'];
    }

    public function apiVersion(): string
    {
        return (string)$this->c['api_version'];
    }

    /** @return list<string> */
    public function schemaVersions(): array
    {
        return array_values($this->c['schema_versions']);
    }

    /** PCRE for an identifier kind in contract.json → identifiers (site_id, topic_id, slug, external_post_id, language). */
    public function regex(string $kind): string
    {
        return '/' . str_replace('/', '\/', (string)$this->c['identifiers'][$kind]) . '/';
    }

    /** @return mixed */
    public function identifier(string $key)
    {
        return $this->c['identifiers'][$key];
    }

    /** @return list<string> */
    public function reservedSlugs(): array
    {
        return array_values($this->c['reserved_slugs']);
    }

    /** @return mixed */
    public function limit(string $key)
    {
        return $this->c['limits'][$key];
    }

    /** @return list<string> */
    public function layouts(): array
    {
        return array_keys($this->c['layouts']);
    }

    /** @return array<string,mixed> */
    public function layout(string $id): array
    {
        return $this->c['layouts'][$id] ?? $this->c['layouts']['story'];
    }

    /** @return list<string> */
    public function palettes(): array
    {
        return array_keys($this->c['palettes']);
    }

    /** @return list<string> */
    public function heroStyles(): array
    {
        return array_keys($this->c['hero_styles']);
    }

    /** @return list<string> */
    public function imageHeroStyles(): array
    {
        return array_keys(array_filter($this->c['hero_styles'], static fn($h) => !empty($h['needs_image'])));
    }

    /** @return list<string> */
    public function blockTypes(): array
    {
        return array_keys($this->c['blocks']);
    }

    /** @return list<string> */
    public function interactiveBlocks(): array
    {
        return array_keys(array_filter($this->c['blocks'], static fn($b) => !empty($b['interactive'])));
    }

    /** @return array<string,list<string>> role => permissions */
    public function roles(): array
    {
        return $this->c['roles'];
    }

    /** @return list<string> */
    public function reviewPolicies(): array
    {
        return array_keys($this->c['review_policies']);
    }

    public function defaultReviewPolicy(): string
    {
        return (string)$this->c['default_review_policy'];
    }

    /** @return list<string> */
    public function mediaExtensions(): array
    {
        return array_values($this->c['media']['extensions']);
    }

    /** @return list<string> */
    public function inlineFormatting(): array
    {
        return array_values($this->c['inline_formatting']);
    }
}
