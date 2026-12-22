<?php
declare(strict_types=1);

namespace JournalKit;

/** The image library behind /media: what may be uploaded, who uses an image, and when it may go. */
final class Images
{
    private const TYPES = [
        IMAGETYPE_JPEG => ['jpg', 'image/jpeg'],
        IMAGETYPE_PNG => ['png', 'image/png'],
        IMAGETYPE_WEBP => ['webp', 'image/webp'],
        IMAGETYPE_GIF => ['gif', 'image/gif'],
    ];

    private Site $site;
    private Contract $contract;
    private Store $store;
    private Media $media;

    public function __construct(Site $site, Contract $contract, Store $store, Media $media)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->store = $store;
        $this->media = $media;
    }

    private function library(): MediaLibrary
    {
        if (!$this->media instanceof MediaLibrary) {
            throw new ApiError(404, 'not_found', 'This site does not take image uploads. Use an image that is already on the site.');
        }
        return $this->media;
    }

    /** What GET /capabilities says about uploads, or null when the site takes none. @return array<string,mixed>|null */
    public function describe(): ?array
    {
        if (!$this->media instanceof MediaLibrary) {
            return null;
        }
        return [
            'max_bytes' => $this->maxBytes(),
            'min_pixels' => (int)$this->contract->limit('image_pixels')['min'],
            'max_pixels' => (int)$this->contract->limit('image_pixels')['max'],
            'types' => array_column(self::TYPES, 1),
        ];
    }

    /** The contract's limit, or the server's own when that is lower. */
    private function maxBytes(): int
    {
        $max = (int)$this->contract->limit('max_image_bytes');
        foreach (['upload_max_filesize', 'post_max_size'] as $key) {
            $v = trim((string)ini_get($key));
            $n = (int)$v * (['k' => 1024, 'm' => 1048576, 'g' => 1073741824][strtolower(substr($v, -1))] ?? 1);
            if ($n > 0) {
                $max = min($max, $n);
            }
        }
        return $max;
    }

    /**
     * Which posts use each image, in their latest or their live revision.
     *
     * @return array<string,array<string,string>> path => external_post_id => title
     */
    private function usage(): array
    {
        $out = [];
        foreach ($this->store->listPosts(null, PHP_INT_MAX) as $post) {
            $ext = (string)$post['external_post_id'];
            foreach (array_unique(array_filter([$post['latest_revision'], $post['published_revision']])) as $n) {
                $rev = $this->store->findRevision($ext, (int)$n);
                if ($rev === null) {
                    continue;
                }
                array_walk_recursive($rev['content'], static function ($v) use (&$out, $ext, $rev) {
                    if (is_string($v) && $v !== '' && $v[0] === '/') {
                        $out[$v][$ext] = (string)($rev['content']['title'] ?? $ext);
                    }
                });
            }
        }
        return $out;
    }

    /** @param array<string,mixed> $item @param array<string,string> $usedBy @return array<string,mixed> */
    private function view(array $item, array $usedBy): array
    {
        return [
            'id' => (string)$item['id'],
            'path' => (string)$item['path'],
            'url' => $this->site->absoluteUrl((string)$item['path']),
            'alt' => (string)$item['alt'],
            'name' => (string)$item['name'],
            'mime' => (string)$item['mime'],
            'width' => (int)$item['width'],
            'height' => (int)$item['height'],
            'bytes' => (int)$item['bytes'],
            'created_by' => (string)$item['created_by'],
            'created_at' => (string)$item['created_at'],
            'used_by' => (object)$usedBy,
        ];
    }

    /** @return list<array<string,mixed>> */
    public function list(): array
    {
        $items = $this->library()->items((int)$this->contract->limit('list_limit'));
        $usage = $items ? $this->usage() : [];
        return array_map(fn($i) => $this->view($i, $usage[$i['path']] ?? []), $items);
    }

    private function checkSite(?string $siteId): void
    {
        if ($siteId !== null && $siteId !== $this->site->id()) {
            throw new ApiError(403, 'site_mismatch', "This connector only accepts requests for site '{$this->site->id()}'.");
        }
    }

    private static function invalid(string $path, string $message): ApiError
    {
        return new ApiError(422, 'validation_failed', $message, ['fields' => [['path' => $path, 'message' => $message]]]);
    }

    private static function text(string $s, int $max): string
    {
        return mb_substr(trim((string)preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s)), 0, $max);
    }

    /** @return array<string,mixed> */
    private function item(string $id): array
    {
        $item = $this->library()->findItem($id);
        if ($item === null) {
            throw new ApiError(404, 'not_found', 'That image is not in this site’s library.');
        }
        return $item;
    }

    /**
     * The bytes decide what a file is, never its name or the type the client sends. The same image
     * sent twice (a retry, or another article) is the same item.
     *
     * @param array{actor_id:string} $actor
     * @param array{path:string,name:string,size:int,error:int}|null $file
     * @return array{media:array<string,mixed>,duplicate:bool}
     */
    public function add(array $actor, ?array $file, string $alt, ?string $siteId): array
    {
        $lib = $this->library();
        $this->checkSite($siteId);
        $max = $this->maxBytes();
        $mb = round($max / 1048576, 1);
        if ($file === null || $file['error'] === UPLOAD_ERR_NO_FILE) {
            throw self::invalid('$.image', 'Send the image as the multipart field "image".');
        }
        if (in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || (is_file($file['path']) && filesize($file['path']) > $max)) {
            throw new ApiError(413, 'payload_too_large', "Images can be up to $mb MB.");
        }
        if ($file['error'] !== UPLOAD_ERR_OK || !is_file($file['path'])) {
            throw self::invalid('$.image', 'The image did not arrive whole. Send it again.');
        }
        $info = @getimagesize($file['path']);
        $type = $info ? (self::TYPES[$info[2]] ?? null) : null;
        if ($type === null) {
            throw self::invalid('$.image', 'Send a JPEG, PNG, WebP or GIF image. SVG and other formats are not accepted.');
        }
        $px = $this->contract->limit('image_pixels');
        if (min($info[0], $info[1]) < $px['min'] || max($info[0], $info[1]) > $px['max']) {
            throw self::invalid('$.image', "Images must be between {$px['min']} and {$px['max']} pixels on each side.");
        }
        $sha = (string)hash_file('sha256', $file['path']);
        $alt = self::text($alt, 300);
        return $this->store->transaction(function () use ($lib, $actor, $file, $info, $type, $sha, $alt) {
            $old = $lib->findItemByHash($sha);
            if ($old !== null) {
                if ($alt !== '' && $old['alt'] === '') {
                    $lib->setItemAlt((string)$old['id'], $alt);
                    $old['alt'] = $alt;
                }
                return ['media' => $this->view($old, []), 'duplicate' => true];
            }
            $item = $lib->addItem($file['path'], substr($sha, 0, 20) . '.' . $type[0], [
                'mime' => $type[1],
                'width' => (int)$info[0],
                'height' => (int)$info[1],
                'bytes' => (int)filesize($file['path']),
                'sha256' => $sha,
                'alt' => $alt,
                'name' => self::text(basename(str_replace('\\', '/', $file['name'])), 160),
                'created_by' => $actor['actor_id'],
                'created_at' => Util::now(),
            ]);
            $this->store->audit($actor['actor_id'], 'media.upload', (string)$item['path'], ['bytes' => $item['bytes']]);
            return ['media' => $this->view($item, []), 'duplicate' => false];
        });
    }

    /** @param array{actor_id:string} $actor @param array<string,mixed> $body @return array{media:array<string,mixed>} */
    public function describeImage(array $actor, string $id, array $body): array
    {
        $this->checkSite(isset($body['site_id']) ? (string)$body['site_id'] : null);
        if (!is_string($body['alt'] ?? null)) {
            throw self::invalid('$.alt', 'Send alt: what the image shows (an empty text clears it).');
        }
        return $this->store->transaction(function () use ($actor, $id, $body) {
            $item = $this->item($id);
            $item['alt'] = self::text($body['alt'], 300);
            $this->library()->setItemAlt($id, $item['alt']);
            $this->store->audit($actor['actor_id'], 'media.alt', (string)$item['path']);
            return ['media' => $this->view($item, $this->usage()[$item['path']] ?? [])];
        });
    }

    /** @param array{actor_id:string} $actor @param array<string,mixed> $body @return array{deleted:string} */
    public function remove(array $actor, string $id, array $body): array
    {
        $this->checkSite(isset($body['site_id']) ? (string)$body['site_id'] : null);
        return $this->store->transaction(function () use ($actor, $id) {
            $item = $this->item($id);
            $used = $this->usage()[$item['path']] ?? [];
            if ($used) {
                throw new ApiError(409, 'media_in_use', 'Still used by: ' . implode(', ', array_slice($used, 0, 5)) . '. Remove it from those articles first.', ['posts' => array_map('strval', array_keys($used))]);
            }
            $this->library()->removeItem($id);
            $this->store->audit($actor['actor_id'], 'media.delete', (string)$item['path']);
            return ['deleted' => $id];
        });
    }
}
