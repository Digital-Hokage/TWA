<?php
/**
 * TWA Journal — media adapter: images live in the static site's own folders
 * (site.json → media.site_paths) or on approved https hosts. As the kit's optional MediaLibrary,
 * Blog Admin uploads are written to /journal-media/uploads/YYYY/MM/<random>.<ext> under the web
 * root and listed from the media_uploads table. Upload folders refuse script execution
 * (.htaccess written on first upload).
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

final class TwaMedia implements \JournalKit\Media, \JournalKit\MediaLibrary
{
    public const UPLOAD_PATH = '/journal-media/uploads/';
    /** Served from the uploads folder: only the images this adapter names (18 hex digits + jpg/png/webp). */
    private const GUARD = <<<'HTACCESS'
# Written by the TWA Blog Admin. Only the images it saves are served from this folder.
<IfModule mod_authz_core.c>
  Require all denied
  <FilesMatch "(?i)^[0-9a-f]{18}\.(jpg|png|webp)$">
    Require all granted
  </FilesMatch>
</IfModule>
<IfModule !mod_authz_core.c>
  Order deny,allow
  Deny from all
  <FilesMatch "(?i)^[0-9a-f]{18}\.(jpg|png|webp)$">
    Allow from all
  </FilesMatch>
</IfModule>
<IfModule mod_headers.c>
  Header set X-Content-Type-Options nosniff
</IfModule>

HTACCESS;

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

    public function store(string $bytes, array $meta): array
    {
        $sub = gmdate('Y/m');
        $dir = $this->webRoot . self::UPLOAD_PATH . $sub;
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new \JournalKit\ApiError(503, 'not_configured', 'The upload folder ' . self::UPLOAD_PATH . ' is not writable on this server.');
        }
        $guard = $this->webRoot . self::UPLOAD_PATH . '.htaccess';
        if (!is_file($guard) || (string)@file_get_contents($guard) !== self::GUARD) {
            @file_put_contents($guard, self::GUARD, LOCK_EX);
        }
        $ext = $meta['ext'] === 'jpeg' ? 'jpg' : (string)$meta['ext'];
        $name = bin2hex(random_bytes(9)) . '.' . $ext;
        if (@file_put_contents($dir . '/' . $name, $bytes, LOCK_EX) !== strlen($bytes)) {
            throw new \JournalKit\ApiError(503, 'not_configured', 'The image could not be saved on this server.');
        }
        $row = [
            'src' => self::UPLOAD_PATH . $sub . '/' . $name,
            'width' => (int)$meta['width'],
            'height' => (int)$meta['height'],
            'bytes' => strlen($bytes),
            'uploaded_at' => now_iso(),
            'uploaded_by' => (string)$meta['actor'],
            'original_name' => (string)$meta['original_name'],
        ];
        db()->prepare('INSERT INTO media_uploads (site_id, src, width, height, bytes, original_name, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([site_config()['site_id'], $row['src'], $row['width'], $row['height'], $row['bytes'], $row['original_name'], $row['uploaded_by'], $row['uploaded_at']]);
        return $row;
    }

    public function uploads(int $limit): array
    {
        $st = db()->prepare('SELECT src, width, height, bytes, original_name, uploaded_by, uploaded_at FROM media_uploads WHERE site_id = ? ORDER BY id DESC LIMIT ?');
        $st->execute([site_config()['site_id'], $limit]);
        return array_map(static fn($r) => [
            'src' => (string)$r['src'], 'width' => (int)$r['width'], 'height' => (int)$r['height'], 'bytes' => (int)$r['bytes'],
            'uploaded_at' => (string)$r['uploaded_at'], 'uploaded_by' => (string)$r['uploaded_by'], 'original_name' => (string)$r['original_name'],
        ], $st->fetchAll());
    }
}
