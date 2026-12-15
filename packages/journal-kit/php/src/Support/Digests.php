<?php
declare(strict_types=1);

namespace JournalKit\Support;

/** Helper for Credentials adapters: tokens are configured as SHA-256 hex digests, never in plain text. */
final class Digests
{
    /**
     * @param list<array<string,mixed>> $entries each with a 'sha256' hex digest
     * @return array<string,mixed>|null the matching entry
     */
    public static function find(?string $token, array $entries): ?array
    {
        if ($token === null || strlen($token) < 24 || strlen($token) > 256) {
            return null;
        }
        $digest = hash('sha256', $token);
        $found = null;
        foreach ($entries as $entry) {
            $stored = strtolower((string)($entry['sha256'] ?? ''));
            if (strlen($stored) === 64 && hash_equals($stored, $digest)) {
                $found = $entry; // keep looping: similar time for every entry
            }
        }
        return $found;
    }
}
