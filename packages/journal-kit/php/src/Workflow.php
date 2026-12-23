<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Validation\ArticleValidator;

/**
 * The editorial workflow behind the connector: draft → preview → review → publish / unpublish.
 * Every rule here is listed in contract.json → workflow.rules. Storage goes through the site's Store.
 */
final class Workflow
{
    private Site $site;
    private Contract $contract;
    private Store $store;
    private Media $media;
    private Policy $policy;
    private ArticleValidator $articles;
    private PreviewTokens $tokens;
    /** @var (callable():array<string,string>)|null actor id → display name */
    private $namesProvider = null;
    /** @var array<string,string>|null */
    private ?array $names = null;

    public function __construct(Site $site, Contract $contract, Store $store, Media $media, Policy $policy, ArticleValidator $articles, PreviewTokens $tokens)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->store = $store;
        $this->media = $media;
        $this->policy = $policy;
        $this->articles = $articles;
        $this->tokens = $tokens;
    }

    /** @param callable():array<string,string> $provider actor id → display name, for status views */
    public function setNames(callable $provider): void
    {
        $this->namesProvider = $provider;
        $this->names = null;
    }

    private function nameOf(?string $actorId): ?string
    {
        if ($actorId === null || $this->namesProvider === null) {
            return null;
        }
        $this->names ??= ($this->namesProvider)();
        return $this->names[$actorId] ?? null;
    }

    /** @return array<string,mixed> */
    public function requirePost(string $externalId): array
    {
        $post = $this->store->findPost($externalId);
        if ($post === null) {
            throw new ApiError(404, 'not_found', 'No post with this external_post_id exists for this site.');
        }
        return $post;
    }

    /** @param array<string,mixed> $body */
    private function checkBodySite(array $body): void
    {
        if (isset($body['site_id']) && $body['site_id'] !== $this->site->id()) {
            throw new ApiError(403, 'site_mismatch', "This connector only accepts requests for site '{$this->site->id()}'.");
        }
    }

    private function assertSlugFree(string $slug, ?string $exceptExternalId): void
    {
        if ($this->store->slugOwner($slug, $exceptExternalId) !== null) {
            throw new ApiError(409, 'slug_taken', "The slug \"$slug\" is already used by another article. Choose a different slug.");
        }
    }

    /**
     * Site-relative image paths used anywhere in stored content (hero, blocks, SEO image).
     * @param array<string,mixed> $content
     * @return list<string>
     */
    public static function localMedia(array $content): array
    {
        $found = [];
        $walk = static function ($x) use (&$walk, &$found) {
            if (!is_array($x)) {
                return;
            }
            if (isset($x['src']) && is_string($x['src']) && strpos($x['src'], '/') === 0) {
                $found[$x['src']] = true;
            }
            foreach ($x as $y) {
                $walk($y);
            }
        };
        $walk($content);
        return array_keys($found);
    }

    /**
     * Status view for editors and agents (never public).
     * @param array<string,mixed> $post
     * @return array<string,mixed>
     */
    public function status(array $post, bool $withContent = false): array
    {
        $ext = (string)$post['external_post_id'];
        $latestNo = (int)$post['latest_revision'];
        $latest = $this->store->findRevision($ext, $latestNo);
        $content = $latest['content'] ?? [];
        $req = $this->policy->reviewRequirement($post, $content);
        $decision = $this->store->latestReview($ext, $latestNo);
        $approved = $decision !== null && $decision['decision'] === 'approved';

        $blockers = [];
        if ($req['required'] && !$approved) {
            $blockers[] = 'review_required';
        }
        if ($post['status'] === 'published' && $post['published_revision'] === $latestNo) {
            $blockers[] = 'already_published';
        }

        $view = [
            'site_id' => $this->site->id(),
            'external_post_id' => $ext,
            'slug' => $post['slug'],
            'title' => $content['title'] ?? null,
            'layout' => $content['layout'] ?? null,
            'status' => $post['status'],
            'latest_revision' => $latestNo,
            'published_revision' => $post['published_revision'],
            'has_unpublished_changes' => $post['status'] === 'published' && $latestNo > (int)$post['published_revision'],
            'public_url' => $post['status'] === 'published' ? $this->site->publicUrl((string)$post['published_slug']) : null,
            'featured' => (bool)$post['featured'],
            'agent_involved' => (bool)$post['agent_involved'],
            'review' => $req + [
                'latest_revision_decision' => $decision ? [
                    'decision' => $decision['decision'],
                    'reviewer_name' => $decision['reviewer_name'],
                    'reviewer_credentials' => $decision['reviewer_credentials'],
                    'notes' => $decision['notes'],
                    'reviewed_at' => $decision['created_at'],
                ] : null,
            ],
            'publish_blockers' => $blockers,
            'revisions' => array_map(fn($r) => $r + ['actor_name' => $this->nameOf($r['actor_id'] ?? null)], $this->store->listRevisions($ext)),
            'reviews' => array_map(fn($r) => $r + ['actor_name' => $this->nameOf($r['actor_id'] ?? null)], $this->store->listReviews($ext)),
            'created_by' => $post['created_by'],
            'created_by_name' => $this->nameOf((string)$post['created_by']),
            'created_at' => $post['created_at'],
            'updated_at' => $post['updated_at'],
            'first_published_at' => $post['first_published_at'],
            'published_at' => $post['published_at'],
            'unpublished_at' => $post['unpublished_at'],
        ];
        if ($withContent) {
            $view['content'] = $content;
        }
        return $view;
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array{status:int,data:array<string,mixed>,warnings:list<array<string,string>>}
     */
    public function create(array $actor, array $body): array
    {
        $v = $this->articles->newValidator();
        if (isset($body['base_revision']) && $body['base_revision'] !== 0) {
            $v->error('$.base_revision', 'Not used when creating a post. Send base_revision with PUT updates.');
        }
        [$content, $meta] = $this->articles->validate($body, $v, $actor);
        $this->failOnErrors($v->errors, $v->warnings);
        $hash = hash('sha256', Util::canonicalJson($content));
        $ext = (string)$content['external_post_id'];

        return $this->store->transaction(function () use ($actor, $content, $meta, $hash, $ext, $v) {
            $existing = $this->store->findPost($ext);
            if ($existing !== null) {
                $latest = $this->store->findRevision($ext, (int)$existing['latest_revision']);
                $first = $this->store->findRevision($ext, 1);
                if (($latest && hash_equals($latest['content_hash'], $hash)) || ($first && hash_equals($first['content_hash'], $hash) && $first['actor_id'] === $actor['actor_id'])) {
                    return ['status' => 200, 'data' => ['idempotent_replay' => true, 'post' => $this->status($existing)], 'warnings' => $v->warnings];
                }
                throw new ApiError(409, 'post_exists', 'A post with this external_post_id already exists. Update it with PUT ' . $this->site->apiPath() . '/posts/{external_post_id} and base_revision.', [
                    'current_revision' => (int)$existing['latest_revision'],
                ]);
            }
            $this->assertSlugFree((string)$content['slug'], null);
            $now = Util::now();
            $this->store->insertPost([
                'external_post_id' => $ext,
                'slug' => (string)$content['slug'],
                'status' => 'draft',
                'latest_revision' => 1,
                'published_revision' => null,
                'published_slug' => null,
                'first_published_at' => null,
                'published_at' => null,
                'unpublished_at' => null,
                'featured' => !empty($meta['featured']),
                'agent_involved' => Policy::agentWritten($actor, $meta),
                'created_by' => $actor['actor_id'],
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            $this->store->insertRevision($ext, $this->revisionRecord(1, null, $content, $hash, $actor, $meta, $now));
            $this->store->audit($actor['actor_id'], 'post.create', $ext, ['revision' => 1]);
            return ['status' => 201, 'data' => ['idempotent_replay' => false, 'post' => $this->status($this->requirePost($ext))], 'warnings' => $v->warnings];
        });
    }

    /**
     * @param array<string,mixed> $content
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $meta
     * @return array<string,mixed>
     */
    private function revisionRecord(int $revision, ?int $base, array $content, string $hash, array $actor, array $meta, string $now): array
    {
        return [
            'revision' => $revision,
            'base_revision' => $base,
            'schema_version' => (string)$content['schema_version'],
            'content' => $content,
            'content_hash' => $hash,
            'actor_id' => $actor['actor_id'],
            'actor_role' => $actor['role'],
            'actor_type' => $actor['type'],
            'submitted_by' => $meta['submitted_by'] ?? null,
            'created_at' => $now,
        ];
    }

    /**
     * @param list<array{path:string,message:string}> $errors
     * @param list<array{path:string,message:string}> $warnings
     */
    private function failOnErrors(array $errors, array $warnings): void
    {
        if ($errors) {
            throw new ApiError(422, 'validation_failed', 'The draft does not match schema ' . implode('/', $this->contract->schemaVersions()) . '. Fix the listed fields and retry.', ['fields' => $errors, 'warnings' => $warnings]);
        }
    }

    /**
     * Replace the draft content. Requires base_revision = the latest revision the client saw.
     * A retry of an update that already succeeded returns the same revision instead of a duplicate.
     *
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array{status:int,data:array<string,mixed>,warnings:list<array<string,string>>}
     */
    public function update(array $actor, string $externalId, array $body): array
    {
        $v = $this->articles->newValidator();
        $base = $body['base_revision'] ?? null;
        if (!is_int($base) || $base < 1) {
            throw new ApiError(422, 'validation_failed', 'base_revision is required: the latest revision number you fetched.', ['fields' => [['path' => '$.base_revision', 'message' => 'Required positive integer.']]]);
        }
        if (($body['external_post_id'] ?? null) !== $externalId) {
            throw new ApiError(422, 'validation_failed', 'external_post_id in the body must match the URL.', ['fields' => [['path' => '$.external_post_id', 'message' => 'Must equal ' . $externalId . '.']]]);
        }
        [$content, $meta] = $this->articles->validate($body, $v, $actor);
        $this->failOnErrors($v->errors, $v->warnings);
        $hash = hash('sha256', Util::canonicalJson($content));

        return $this->store->transaction(function () use ($actor, $externalId, $content, $meta, $hash, $base, $v) {
            $post = $this->requirePost($externalId);
            $latest = (int)$post['latest_revision'];
            $now = Util::now();

            if ($base < $latest) {
                $next = $this->store->findRevision($externalId, $base + 1);
                if ($next && hash_equals($next['content_hash'], $hash) && $next['actor_id'] === $actor['actor_id'] && $next['base_revision'] === $base) {
                    return ['status' => 200, 'data' => ['idempotent_replay' => true, 'unchanged' => false, 'revision' => $base + 1, 'post' => $this->status($post)], 'warnings' => $v->warnings];
                }
                $cur = $this->store->findRevision($externalId, $latest);
                throw new ApiError(409, 'stale_revision', "Revision $base is out of date. The latest is revision $latest. Fetch it, re-apply your changes and retry with base_revision $latest.", [
                    'current_revision' => $latest,
                    'current_revision_by' => $cur['actor_id'] ?? null,
                    'current_revision_by_name' => $this->nameOf($cur['actor_id'] ?? null),
                    'current_revision_at' => $cur['created_at'] ?? null,
                ]);
            }
            if ($base > $latest) {
                throw new ApiError(409, 'stale_revision', "Revision $base does not exist yet. The latest is revision $latest.", ['current_revision' => $latest]);
            }

            $featuredChanged = array_key_exists('featured', $meta) && (bool)$meta['featured'] !== (bool)$post['featured'];
            $cur = $this->store->findRevision($externalId, $latest);
            if ($cur && hash_equals($cur['content_hash'], $hash)) {
                if ($featuredChanged) {
                    $this->store->updatePost($externalId, ['featured' => (bool)$meta['featured'], 'updated_at' => $now]);
                    $this->store->audit($actor['actor_id'], 'post.feature', $externalId, ['featured' => (bool)$meta['featured']]);
                }
                return ['status' => 200, 'data' => ['idempotent_replay' => false, 'unchanged' => true, 'revision' => $latest, 'post' => $this->status($this->requirePost($externalId))], 'warnings' => $v->warnings];
            }

            $this->assertSlugFree((string)$content['slug'], $externalId);
            $rev = $latest + 1;
            $this->store->insertRevision($externalId, $this->revisionRecord($rev, $base, $content, $hash, $actor, $meta, $now));
            $this->store->updatePost($externalId, [
                'latest_revision' => $rev,
                'slug' => (string)$content['slug'],
                'updated_at' => $now,
                'agent_involved' => (bool)$post['agent_involved'] || Policy::agentWritten($actor, $meta),
                'featured' => array_key_exists('featured', $meta) ? (bool)$meta['featured'] : (bool)$post['featured'],
            ]);
            $this->store->audit($actor['actor_id'], 'post.update', $externalId, ['revision' => $rev, 'base_revision' => $base]);
            return ['status' => 200, 'data' => ['idempotent_replay' => false, 'unchanged' => false, 'revision' => $rev, 'post' => $this->status($this->requirePost($externalId))], 'warnings' => $v->warnings];
        });
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array<string,mixed>
     */
    public function review(array $actor, string $externalId, array $body): array
    {
        $this->checkBodySite($body);
        $v = $this->articles->newValidator();
        $o = $v->object($body, '$', ['site_id', 'revision', 'decision', 'reviewer', 'notes'], ['revision', 'decision', 'reviewer']) ?? [];
        $revision = $v->int($o['revision'] ?? null, '$.revision', 1, PHP_INT_MAX);
        $decision = $v->enum($o['decision'] ?? null, '$.decision', ['approved', 'changes_requested'], true);
        $reviewer = $v->object($o['reviewer'] ?? null, '$.reviewer', ['name', 'credentials'], ['name']) ?? [];
        $name = $v->text($reviewer['name'] ?? null, '$.reviewer.name', 80, true, false, false, 2);
        $creds = $v->text($reviewer['credentials'] ?? null, '$.reviewer.credentials', 120, false);
        $notes = $v->text($o['notes'] ?? null, '$.notes', 2000, false, false, true);
        if ($v->errors) {
            throw new ApiError(422, 'validation_failed', 'Review request is invalid.', ['fields' => $v->errors]);
        }
        return $this->store->transaction(function () use ($actor, $externalId, $revision, $decision, $name, $creds, $notes) {
            $post = $this->requirePost($externalId);
            if ($revision !== (int)$post['latest_revision']) {
                throw new ApiError(409, 'stale_revision', "Review the latest revision ({$post['latest_revision']}); revision $revision has been superseded.", ['current_revision' => (int)$post['latest_revision']]);
            }
            $this->store->insertReview($externalId, [
                'revision' => $revision,
                'decision' => $decision,
                'reviewer_name' => $name,
                'reviewer_credentials' => $creds,
                'notes' => $notes,
                'actor_id' => $actor['actor_id'],
                'created_at' => Util::now(),
            ]);
            $this->store->audit($actor['actor_id'], 'post.review', $externalId, ['revision' => $revision, 'decision' => $decision, 'reviewer' => $name]);
            return $this->status($this->requirePost($externalId));
        });
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array<string,mixed>
     */
    public function preview(array $actor, string $externalId, array $body): array
    {
        $this->checkBodySite($body);
        $post = $this->requirePost($externalId);
        $revision = $body['revision'] ?? (int)$post['latest_revision'];
        if (!is_int($revision) || $revision < 1 || $revision > (int)$post['latest_revision']) {
            throw new ApiError(422, 'validation_failed', 'revision must be an existing revision number.');
        }
        $exp = time() + $this->site->previewTtl();
        $token = $this->tokens->issue($externalId, $revision, $exp);
        $this->store->audit($actor['actor_id'], 'post.preview', $externalId, ['revision' => $revision, 'expires_at' => gmdate('c', $exp)]);
        return [
            'url' => $this->site->previewUrl($token),
            'revision' => $revision,
            'expires_at' => gmdate('Y-m-d\TH:i:s\Z', $exp),
            'note' => 'Private link: anyone holding it can view this revision until it expires. It is never indexed.',
        ];
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array<string,mixed>
     */
    public function publish(array $actor, string $externalId, array $body): array
    {
        $this->checkBodySite($body);
        $revision = $body['revision'] ?? null;
        if (!is_int($revision) || $revision < 1) {
            throw new ApiError(422, 'validation_failed', 'revision is required: the revision you previewed and want to make public.');
        }
        return $this->store->transaction(function () use ($actor, $externalId, $revision) {
            $post = $this->requirePost($externalId);
            $latest = (int)$post['latest_revision'];
            if ($revision !== $latest) {
                throw new ApiError(409, 'stale_revision', "Revision $revision has been superseded by revision $latest. Preview the latest revision before publishing it.", ['current_revision' => $latest]);
            }
            if ($post['status'] === 'published' && $post['published_revision'] === $revision) {
                return ['unchanged' => true, 'post' => $this->status($post)];
            }
            $rev = $this->store->findRevision($externalId, $revision);
            $content = $rev['content'] ?? [];
            $req = $this->policy->reviewRequirement($post, $content);
            $decision = $this->store->latestReview($externalId, $revision);
            if ($req['required'] && (!$decision || $decision['decision'] !== 'approved')) {
                throw new ApiError(409, 'review_required', $req['reason'] . " Record an approval for revision $revision with POST " . $this->site->apiPath() . '/posts/{id}/review first.', ['revision' => $revision]);
            }

            $missing = array_values(array_filter(self::localMedia($content), fn($src) => !$this->media->exists($src)));
            if ($missing) {
                throw new ApiError(422, 'media_missing', 'Some images are not on the server yet. Upload them or change the paths, then publish again.', ['missing' => $missing]);
            }

            $slug = (string)$content['slug'];
            $this->assertSlugFree($slug, $externalId);
            $now = Util::now();
            if ($post['published_slug'] && $post['published_slug'] !== $slug) {
                $this->store->putRedirect((string)$post['published_slug'], $externalId);
            }
            $this->store->deleteRedirect($slug);
            $this->store->updatePost($externalId, [
                'status' => 'published',
                'published_revision' => $revision,
                'published_slug' => $slug,
                'published_at' => $now,
                'first_published_at' => $post['first_published_at'] ?? $now,
                'unpublished_at' => null,
                'updated_at' => $now,
            ]);
            $this->store->audit($actor['actor_id'], 'post.publish', $externalId, ['revision' => $revision, 'slug' => $slug]);
            return ['unchanged' => false, 'post' => $this->status($this->requirePost($externalId))];
        });
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $body
     * @return array<string,mixed>
     */
    public function unpublish(array $actor, string $externalId, array $body): array
    {
        $this->checkBodySite($body);
        $reason = isset($body['reason']) && is_string($body['reason']) ? mb_substr(trim($body['reason']), 0, 500) : null;
        return $this->store->transaction(function () use ($actor, $externalId, $reason) {
            $post = $this->requirePost($externalId);
            if ($post['status'] !== 'published') {
                return ['unchanged' => true, 'post' => $this->status($post)];
            }
            $now = Util::now();
            $this->store->updatePost($externalId, ['status' => 'unpublished', 'published_revision' => null, 'unpublished_at' => $now, 'updated_at' => $now]);
            $this->store->audit($actor['actor_id'], 'post.unpublish', $externalId, ['reason' => $reason, 'was_revision' => $post['published_revision']]);
            return ['unchanged' => false, 'post' => $this->status($this->requirePost($externalId))];
        });
    }

    /** @return list<array<string,mixed>> */
    public function list(?string $status): array
    {
        $states = $this->contract->raw()['workflow']['states'];
        if ($status !== null && !in_array($status, $states, true)) {
            throw new ApiError(422, 'validation_failed', 'status must be ' . implode(', ', $states) . '.');
        }
        return array_map(fn($p) => $this->status($p), $this->store->listPosts($status, (int)$this->contract->limit('list_limit')));
    }

    /** @return array<string,mixed> */
    public function revision(string $externalId, int $revision): array
    {
        $this->requirePost($externalId);
        $rev = $this->store->findRevision($externalId, $revision);
        if ($rev === null) {
            throw new ApiError(404, 'not_found', 'No such revision.');
        }
        return [
            'external_post_id' => $externalId,
            'revision' => $rev['revision'],
            'base_revision' => $rev['base_revision'],
            'actor_id' => $rev['actor_id'],
            'actor_role' => $rev['actor_role'],
            'created_at' => $rev['created_at'],
            'content_hash' => $rev['content_hash'],
            'content' => $rev['content'],
        ];
    }

    /**
     * What a client may do and send: the site-bound contract.
     * @param array<string,mixed> $actor
     * @return array<string,mixed>
     */
    public function capabilities(array $actor, array $features = []): array
    {
        $c = $this->contract;
        $site = $this->site;
        $schema = $site->schemaPath();
        return [
            'api_version' => $c->apiVersion(),
            'kit' => ['name' => 'journal-kit', 'version' => $c->version()],
            'site_id' => $site->id(),
            'site_name' => $site->name(),
            'journal_name' => $site->journalName(),
            'site_url' => $site->baseUrl(),
            'journal_url' => $site->baseUrl() . $site->journalPath() . '/',
            'schema_versions' => $c->schemaVersions(),
            'schema_url' => $schema ? $site->absoluteUrl($schema) : null,
            'caller' => ['actor' => $actor['actor_id'], 'name' => $actor['label'] ?? $actor['actor_id'], 'role' => $actor['role'], 'via' => $actor['via'] ?? 'token', 'permissions' => $actor['permissions']],
            'accounts' => !empty($features['accounts']),
            'uploads' => !empty($features['uploads']) ? ['max_bytes' => $c->raw()['uploads']['max_bytes'] ?? null, 'extensions' => $c->raw()['uploads']['extensions'] ?? []] : false,
            'layouts' => array_map(fn($l) => ['id' => $l, 'label' => $site->layoutLabel($l)] + array_intersect_key($c->layout($l), array_flip(['palette', 'hero_with_image', 'hero_without_image', 'always_sensitive', 'requires'])), $c->layouts()),
            'palettes' => $c->palettes(),
            'hero_styles' => $c->heroStyles(),
            'block_types' => $c->blockTypes(),
            'interactive_blocks' => $c->interactiveBlocks(),
            'topics' => $site->topicIds(),
            'health_topics' => $site->sensitiveTopicIds(),
            'topic_details' => $site->topics(),
            'languages' => $site->languages(),
            'reserved_slugs' => $c->reservedSlugs(),
            'inline_formatting' => $c->inlineFormatting(),
            'media' => $this->media->describe() + ['extensions' => $c->mediaExtensions()],
            'review_policy' => $site->reviewPolicy(),
            'limits' => [
                'max_body_bytes' => $c->limit('max_body_bytes'),
                'max_blocks' => $c->limit('max_blocks'),
                'max_topics' => $c->limit('max_topics'),
                'preview_ttl_seconds' => $site->previewTtl(),
            ],
            'roles' => $c->roles(),
        ];
    }
}
