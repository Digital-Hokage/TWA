<?php
/**
 * TWA Journal — media adapter: images live in the static site's own folders
 * (site.json → media.site_paths) or on approved https hosts. Images uploaded over the
 * connector are kept in /journal-media/YYYY/MM/ (that folder's .htaccess never executes
 * anything, and the FTP deploy only removes files it uploaded itself) and listed in the
 * journal_media table that api/lib/core.php creates.
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

final class TwaMedia implements \JournalKit\MediaLibrary
{
    /** @var list<string> */
    private array $paths;
    /** @var list<string> */
    private array $hosts;
    private string $webRoot;
    private string $siteId;
    private const UPLOADS = '/journal-media/';

    /**
     * @param list<string> $paths e.g. ["/images/"]
     * @param list<string> $hosts
     */
    public function __construct(array $paths, array $hosts, string $webRoot, string $siteId)
    {
        $this->paths = array_values($paths);
        $this->hosts = array_values(array_unique(array_filter(array_map('strtolower', $hosts))));
        $this->webRoot = rtrim($webRoot, '/\\');
        $this->siteId = $siteId;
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

    /** @return array<string,mixed>|null */
    private function row(string $where, string $value): ?array
    {
        $st = db()->prepare("SELECT * FROM journal_media WHERE site_id = ? AND $where = ?");
        $st->execute([$this->siteId, $value]);
        $r = $st->fetch();
        return $r ? ['id' => (string)$r['id']] + $r : null;
    }

    public function items(int $limit): array
    {
        $st = db()->prepare('SELECT * FROM journal_media WHERE site_id = ? ORDER BY id DESC LIMIT ' . max(1, $limit));
        $st->execute([$this->siteId]);
        return array_map(static fn($r) => ['id' => (string)$r['id']] + $r, $st->fetchAll());
    }

    public function findItem(string $id): ?array
    {
        return ctype_digit($id) ? $this->row('id', $id) : null;
    }

    public function findItemByHash(string $sha256): ?array
    {
        return $this->row('sha256', $sha256);
    }

    public function addItem(string $file, string $name, array $item): array
    {
        $path = self::UPLOADS . gmdate('Y/m') . '/' . $name;
        $dest = $this->webRoot . $path;
        if (!is_dir(dirname($dest)) && !@mkdir(dirname($dest), 0755, true) && !is_dir(dirname($dest))) {
            throw new RuntimeException('The journal-media folder is not writable.');
        }
        if (!@copy($file, $dest)) {
            throw new RuntimeException('The image could not be stored.');
        }
        @chmod($dest, 0644);
        try {
            $keys = ['mime', 'width', 'height', 'bytes', 'sha256', 'alt', 'name', 'created_by', 'created_at'];
            db()->prepare('INSERT INTO journal_media (site_id, path, ' . implode(', ', $keys) . ') VALUES (?, ?' . str_repeat(', ?', count($keys)) . ')')
                ->execute(array_merge([$this->siteId, $path], array_map(static fn($k) => $item[$k], $keys)));
        } catch (Throwable $e) {
            @unlink($dest);
            throw $e;
        }
        return ['id' => (string)db()->lastInsertId(), 'path' => $path] + $item;
    }

    public function setItemAlt(string $id, string $alt): void
    {
        db()->prepare('UPDATE journal_media SET alt = ? WHERE site_id = ? AND id = ?')->execute([$alt, $this->siteId, $id]);
    }

    public function removeItem(string $id): void
    {
        $item = $this->findItem($id);
        if ($item === null) {
            return;
        }
        db()->prepare('DELETE FROM journal_media WHERE site_id = ? AND id = ?')->execute([$this->siteId, $id]);
        if (strpos((string)$item['path'], self::UPLOADS) === 0 && strpos((string)$item['path'], '..') === false) {
            @unlink($this->webRoot . $item['path']);
        }
    }
}
