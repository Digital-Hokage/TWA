<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Media adapter, implemented by each site integration.
 *
 * The core already enforces the universal rules before asking the adapter: https only for remote
 * images, an allowed image extension (contract.json → media.extensions; never SVG), no "..",
 * no empty path segments, no credentials in URLs, no quotes/brackets/whitespace.
 * The adapter decides WHERE images may come from and whether a local file exists.
 */
interface Media
{
    /** Is $path (site-relative, already sanitised) in a folder this site serves journal images from? */
    public function allowsPath(string $path): bool;

    /** Is $host (lower-case) approved for remote https images? */
    public function allowsHost(string $host): bool;

    /** Does the site-relative image $path exist and is it servable? Checked before publishing. */
    public function exists(string $path): bool;

    /** @return array{site_paths:list<string>,approved_hosts:list<string>} rules advertised to agents */
    public function describe(): array;
}
