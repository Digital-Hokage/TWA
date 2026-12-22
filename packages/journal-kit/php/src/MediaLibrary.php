<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Optional second half of the media adapter: a library that editors upload images to over the
 * connector API (GET/POST /media, PUT/DELETE /media/{id}). A site whose Media adapter does not
 * implement it keeps working as before: those endpoints answer 404 and GET /capabilities has no
 * media.upload.
 *
 * The core has already decided that a file is an image, its type and size, and that no other item
 * has the same bytes. The adapter only keeps it: the file where the site serves journal images from
 * (a folder in which nothing is ever executed), the record wherever the site keeps its data.
 * All calls that change something run inside Store::transaction().
 *
 *   item  id string, path string (site-relative, accepted by allowsPath), mime string, width int,
 *         height int, bytes int, sha256 string, alt string, name string (as uploaded, for people),
 *         created_by string, created_at string (ISO-8601 UTC)
 */
interface MediaLibrary extends Media
{
    /** @return list<array<string,mixed>> newest first */
    public function items(int $limit): array;

    /** @return array<string,mixed>|null */
    public function findItem(string $id): ?array;

    /** @return array<string,mixed>|null */
    public function findItemByHash(string $sha256): ?array;

    /**
     * Keep the file at $file (copy or move it) and record it.
     *
     * @param array<string,mixed> $item everything but id and path
     * @param string $name suggested file name: hash + extension, safe in a URL and a folder
     * @return array<string,mixed> the stored item, with id and path
     */
    public function addItem(string $file, string $name, array $item): array;

    public function setItemAlt(string $id, string $alt): void;

    /** Forget the item and delete its file. */
    public function removeItem(string $id): void;
}
