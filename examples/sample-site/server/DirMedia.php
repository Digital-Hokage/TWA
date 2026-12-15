<?php
/**
 * Sample integration — media adapter: images under the site's own folders (site.json → media.site_paths)
 * or on the approved https hosts listed in the private config.
 */
declare(strict_types=1);

final class DirMedia implements \JournalKit\Media
{
    /** @var list<string> */
    private array $paths;
    /** @var list<string> */
    private array $hosts;
    private string $webRoot;

    /** @param list<string> $paths @param list<string> $hosts */
    public function __construct(array $paths, array $hosts, string $webRoot)
    {
        $this->paths = array_values($paths);
        $this->hosts = array_values(array_unique(array_map('strtolower', array_filter($hosts, 'is_string'))));
        $this->webRoot = rtrim($webRoot, '/\\');
    }

    public function allowsPath(string $path): bool
    {
        foreach ($this->paths as $prefix) {
            if (str_starts_with($path, $prefix) && strlen($path) > strlen($prefix)) {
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
