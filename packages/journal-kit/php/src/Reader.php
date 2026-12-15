<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * The public read model: published articles with layout defaults resolved, and private previews.
 * Editor/agent-only fields (editor_notes, external ids, provenance) are never included.
 */
final class Reader
{
    private Site $site;
    private Contract $contract;
    private Store $store;
    private Policy $policy;
    private PreviewTokens $tokens;

    public function __construct(Site $site, Contract $contract, Store $store, Policy $policy, PreviewTokens $tokens)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->store = $store;
        $this->policy = $policy;
        $this->tokens = $tokens;
    }

    /** @param array<string,mixed> $content */
    public function readingMinutes(array $content): int
    {
        $words = 0;
        $walk = static function ($x) use (&$walk, &$words) {
            if (is_string($x)) {
                $words += count(preg_split('/\s+/u', trim($x), -1, PREG_SPLIT_NO_EMPTY) ?: []);
            } elseif (is_array($x)) {
                foreach ($x as $k => $y) {
                    if (!in_array($k, ['src', 'href', 'url', 'type', 'id', 'style', 'tone', 'width', 'level'], true)) {
                        $walk($y);
                    }
                }
            }
        };
        $walk($content['blocks'] ?? []);
        return max(1, (int)ceil($words / (int)$this->contract->limit('words_per_minute')));
    }

    /**
     * @param array<string,mixed> $post
     * @param array<string,mixed> $content
     * @param array<string,mixed>|null $review
     * @return array<string,mixed>
     */
    public function view(array $post, array $content, ?array $review, bool $preview = false): array
    {
        $layout = (string)$content['layout'];
        $defaults = $this->contract->layout($layout);
        $heroImage = $content['hero']['image'] ?? null;
        $heroStyle = $content['hero']['style'] ?? null;
        if ($heroStyle === null || ($heroStyle !== 'typographic' && $heroImage === null)) {
            $heroStyle = $heroImage ? $defaults['hero_with_image'] : $defaults['hero_without_image'];
        }
        $slug = $preview ? (string)$content['slug'] : (string)$post['published_slug'];
        $first = $post['first_published_at'] ?? null;
        $updated = $post['published_at'] ?? null;
        return [
            'slug' => $slug,
            'url' => $this->site->publicUrl($slug),
            'title' => $content['title'],
            'dek' => $content['dek'] ?? null,
            'summary' => $content['summary'],
            'layout' => $layout,
            'palette' => $content['palette'] ?? $defaults['palette'],
            'hero' => ['style' => $heroStyle, 'image' => $heroImage, 'kicker' => $content['hero']['kicker'] ?? null],
            'topics' => $content['topics'] ?? [],
            'health_content' => $this->policy->isSensitive($content),
            'language' => $content['language'] ?? $this->site->defaultLanguage(),
            'byline' => ['authors' => $content['byline']['authors'] ?? []],
            'event' => $content['event'] ?? null,
            'sources' => $content['sources'] ?? [],
            'blocks' => $content['blocks'],
            'seo' => [
                'title' => $content['seo']['title'] ?? $content['title'],
                'description' => $content['seo']['description'] ?? $content['summary'],
                'image' => $content['seo']['social_image'] ?? $heroImage,
            ],
            'published_at' => $first,
            'updated_at' => ($first && $updated && $updated > $first) ? $updated : null,
            'review' => ($review && $review['decision'] === 'approved') ? [
                'name' => $review['reviewer_name'],
                'credentials' => $review['reviewer_credentials'],
                'reviewed_at' => $review['created_at'],
            ] : null,
            'ai_assisted' => (bool)$post['agent_involved'],
            'reading_minutes' => $this->readingMinutes($content),
            'featured' => (bool)$post['featured'],
        ];
    }

    /** @return list<array<string,mixed>> published articles without their bodies, newest first */
    public function list(): array
    {
        $out = [];
        foreach ($this->store->listPublished((int)$this->contract->limit('list_limit')) as $post) {
            $ext = (string)$post['external_post_id'];
            $rev = $this->store->findRevision($ext, (int)$post['published_revision']);
            if ($rev === null) {
                continue;
            }
            $full = $this->view($post, $rev['content'], $this->store->latestReview($ext, (int)$post['published_revision']));
            unset($full['blocks'], $full['sources']);
            $out[] = $full;
        }
        return $out;
    }

    /**
     * @return array{kind:string,post?:array<string,mixed>,slug?:string}
     *   kind = found | gone | redirect | missing
     */
    public function lookup(string $slug): array
    {
        $post = $this->store->findPostByPublishedSlug($slug);
        if ($post && $post['status'] === 'published') {
            $ext = (string)$post['external_post_id'];
            $rev = $this->store->findRevision($ext, (int)$post['published_revision']);
            if ($rev !== null) {
                return ['kind' => 'found', 'post' => $this->view($post, $rev['content'], $this->store->latestReview($ext, (int)$post['published_revision']))];
            }
        }
        if ($post && $post['status'] === 'unpublished') {
            return ['kind' => 'gone'];
        }
        $target = $this->store->findRedirect($slug);
        if ($target !== null) {
            $to = $this->store->findPost($target);
            if ($to && $to['status'] === 'published' && $to['published_slug']) {
                return ['kind' => 'redirect', 'slug' => (string)$to['published_slug']];
            }
            return ['kind' => 'gone'];
        }
        return ['kind' => 'missing'];
    }

    /** @return array<string,mixed>|null the previewed revision, or null for an invalid/expired link */
    public function preview(string $token): ?array
    {
        $t = $this->tokens->verify($token);
        if ($t === null) {
            return null;
        }
        $post = $this->store->findPost($t['external_post_id']);
        $rev = $post ? $this->store->findRevision($t['external_post_id'], $t['revision']) : null;
        if ($post === null || $rev === null) {
            return null;
        }
        $view = $this->view($post, $rev['content'], $this->store->latestReview($t['external_post_id'], $t['revision']), true);
        $view['preview'] = [
            'revision' => $t['revision'],
            'latest_revision' => (int)$post['latest_revision'],
            'status' => $post['status'],
            'submitted_by' => $rev['actor_id'],
            'submitted_at' => $rev['created_at'],
        ];
        if ($view['published_at'] === null) {
            $view['published_at'] = $rev['created_at'];
        }
        return $view;
    }
}
