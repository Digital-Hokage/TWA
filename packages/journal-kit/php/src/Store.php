<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Persistence adapter, implemented by each site integration (SQL, document store, files…).
 * A store is scoped to ONE site: it never returns another site's posts.
 *
 * Record shapes (arrays with exactly these keys and PHP types):
 *
 *   post      external_post_id string, slug string, status 'draft'|'published'|'unpublished',
 *             latest_revision int, published_revision ?int, published_slug ?string,
 *             first_published_at ?string, published_at ?string, unpublished_at ?string,
 *             featured bool, agent_involved bool, created_by string, created_at string, updated_at string
 *   revision  revision int, base_revision ?int, schema_version string, content array, content_hash string,
 *             actor_id string, actor_role string, actor_type 'agent'|'human', submitted_by ?array, created_at string
 *   review    revision int, decision 'approved'|'changes_requested', reviewer_name string,
 *             reviewer_credentials ?string, notes ?string, actor_id string, created_at string
 *
 * Timestamps are ISO-8601 UTC strings (Util::now()), so string order is time order.
 * Revisions and reviews are append-only. The conformance suite (conformance/) exercises every method.
 */
interface Store
{
    /**
     * Run $fn with exclusive write access: concurrent writers must serialise, and either every
     * change made inside $fn is kept or none is (on exception).
     *
     * @template T
     * @param callable():T $fn
     * @return T
     */
    public function transaction(callable $fn);

    /** @return array<string,mixed>|null */
    public function findPost(string $externalId): ?array;

    /** The post whose published_slug is $slug (whatever its status now), or null. @return array<string,mixed>|null */
    public function findPostByPublishedSlug(string $slug): ?array;

    /**
     * Whether $slug is in use by a post other than $exceptExternalId: as its slug, its published slug,
     * or an old slug that redirects to it. Returns that post's external id, or null when free.
     */
    public function slugOwner(string $slug, ?string $exceptExternalId): ?string;

    /** @param array<string,mixed> $post */
    public function insertPost(array $post): void;

    /** @param array<string,mixed> $fields subset of post keys to change */
    public function updatePost(string $externalId, array $fields): void;

    /** @return list<array<string,mixed>> posts (optionally with this status), most recently updated first */
    public function listPosts(?string $status, int $limit): array;

    /** @return list<array<string,mixed>> published posts, newest first_published_at first */
    public function listPublished(int $limit): array;

    /** @param array<string,mixed> $revision */
    public function insertRevision(string $externalId, array $revision): void;

    /** @return array<string,mixed>|null */
    public function findRevision(string $externalId, int $revision): ?array;

    /** @return list<array<string,mixed>> revisions in order, WITHOUT the content key */
    public function listRevisions(string $externalId): array;

    /** @param array<string,mixed> $review */
    public function insertReview(string $externalId, array $review): void;

    /** The most recent decision recorded for this revision. @return array<string,mixed>|null */
    public function latestReview(string $externalId, int $revision): ?array;

    /** @return list<array<string,mixed>> in the order recorded */
    public function listReviews(string $externalId): array;

    /** Make $oldSlug redirect to $externalId (replacing any earlier redirect for $oldSlug). */
    public function putRedirect(string $oldSlug, string $externalId): void;

    public function deleteRedirect(string $slug): void;

    /** External id that $slug redirects to, or null. */
    public function findRedirect(string $slug): ?string;

    /** @param array<string,mixed> $detail */
    public function audit(string $actorId, string $action, string $subject, array $detail = []): void;
}
