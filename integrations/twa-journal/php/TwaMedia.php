<?php
/**
 * TWA Journal — media adapter: images live in the static site's own folders
 * (site.json → media.site_paths) or on approved https hosts.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

final class TwaMedia implements \JournalKit\Media
{
    /** @var list<string> */
    private array $paths;
    /** @var list<string> */
    private array $hosts;
    private string $webRoot;

    /**
     * @param list<string> $paths e.g. ["/images/"]
     * @param list<string> $hosts
     */
    public function __construct(array $paths, array $hosts, string $webRoot)
    {
        $this->paths = array_values($paths);
        $this->hosts = array_values(array_unique(array_filter(array_map('strtolower', $hosts))));
        $this->webRoot = rtrim($webRoot, '/\\');
    }

    public function allowsPath(string $path): bool
    {
        foreach ($this->paths as $prefix) {
            if (strpos($path, $prefix) === 0 && strlen($path) > strlen($prefix)) {
                return true;
            }
        }
        return false;
    }

    public function allowsHost(string $host): bool
    {
        return in_array($host, $this->hosts, true);
    }

    public function exists(string $path): bool
    {
        return $this->allowsPath($path) && is_file($this->webRoot . $path);
    }

    public function describe(): array
    {
        return ['site_paths' => $this->paths, 'approved_hosts' => $this->hosts];
    }
}
