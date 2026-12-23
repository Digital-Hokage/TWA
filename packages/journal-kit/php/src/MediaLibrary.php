<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Optional: a Media adapter that can store uploaded images (contract.json → uploads).
 * The core has already checked the type from the bytes and stripped identifying metadata
 * (Support\ImageSanitizer) before calling store().
 */
interface MediaLibrary
{
    /**
     * Store sanitised image bytes under a new, unguessable name in one of the site's media paths.
     * @param array{ext:string,width:int,height:int,original_name:string,actor:string} $meta
     * @return array{src:string,width:int,height:int,bytes:int,uploaded_at:string,uploaded_by:string,original_name:string}
     */
    public function store(string $bytes, array $meta): array;

    /** @return list<array{src:string,width:int,height:int,bytes:int,uploaded_at:string,uploaded_by:string,original_name:string}> newest first */
    public function uploads(int $limit): array;
}
