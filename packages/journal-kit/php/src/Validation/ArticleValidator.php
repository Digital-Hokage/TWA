<?php
declare(strict_types=1);

namespace JournalKit\Validation;

use JournalKit\ApiError;
use JournalKit\Contract;
use JournalKit\Media;
use JournalKit\Policy;
use JournalKit\Site;
use JournalKit\Util;

/**
 * Validates a draft payload (schema 1.0) against the core rules and the site's configuration
 * (site id, topics, languages, media), normalises it, and splits it into
 * [content (stored per revision), meta (post-level: featured, submitted_by)].
 */
final class ArticleValidator
{
    private Site $site;
    private Contract $contract;
    private Media $media;
    private Policy $policy;

    public function __construct(Site $site, Contract $contract, Media $media, Policy $policy)
    {
        $this->site = $site;
        $this->contract = $contract;
        $this->media = $media;
        $this->policy = $policy;
    }

    public function newValidator(): Validator
    {
        return new Validator($this->media, $this->contract->mediaExtensions());
    }

    /**
     * @param array<string,mixed> $in
     * @param array<string,mixed> $actor
     * @return array{0:array<string,mixed>,1:array<string,mixed>}
     */
    public function validate(array $in, Validator $v, array $actor): array
    {
        $c = $this->contract;
        $root = [
            'schema_version', 'site_id', 'external_post_id', 'base_revision', 'slug', 'title', 'dek', 'summary',
            'layout', 'palette', 'hero', 'topics', 'health_content', 'language', 'byline', 'submitted_by',
            'event', 'sources', 'seo', 'featured', 'editor_notes', 'blocks',
        ];
        $v->object($in, '$', $root, ['schema_version', 'site_id', 'external_post_id', 'slug', 'title', 'summary', 'layout', 'byline', 'blocks']);

        $schema = $in['schema_version'] ?? null;
        if ($schema !== null && !in_array($schema, $c->schemaVersions(), true)) {
            $v->error('$.schema_version', 'Unsupported schema version. Supported: ' . implode(', ', $c->schemaVersions()) . '.');
        }
        if (isset($in['site_id']) && $in['site_id'] !== $this->site->id()) {
            throw new ApiError(403, 'site_mismatch', "This connector only accepts content for site '{$this->site->id()}'.");
        }
        $ext = $in['external_post_id'] ?? null;
        if ($ext !== null && (!is_string($ext) || !preg_match($c->regex('external_post_id'), $ext))) {
            $v->error('$.external_post_id', 'Use 3–128 characters: letters, numbers, ".", "_", ":" or "-".');
        }
        $slug = $in['slug'] ?? null;
        $min = (int)$c->identifier('slug_min_length');
        $max = (int)$c->identifier('slug_max_length');
        if ($slug !== null) {
            if (!is_string($slug) || !preg_match($c->regex('slug'), $slug) || strlen($slug) < $min || strlen($slug) > $max) {
                $v->error('$.slug', "Use $min–$max lowercase letters, numbers and single hyphens, e.g. \"spring-open-day-recap\".");
            } elseif (in_array($slug, $c->reservedSlugs(), true)) {
                $v->error('$.slug', 'This slug is reserved. Choose another.');
            }
        }

        $layout = $v->enum($in['layout'] ?? null, '$.layout', $c->layouts(), true);
        $palette = $v->enum($in['palette'] ?? null, '$.palette', $c->palettes());

        $hero = ['style' => null, 'image' => null, 'kicker' => null];
        if (isset($in['hero'])) {
            $h = $v->object($in['hero'], '$.hero', ['style', 'image', 'kicker']);
            if ($h) {
                $hero['style'] = $v->enum($h['style'] ?? null, '$.hero.style', $c->heroStyles());
                $hero['image'] = isset($h['image']) ? $v->media($h['image'], '$.hero.image', false) : null;
                $hero['kicker'] = $v->text($h['kicker'] ?? null, '$.hero.kicker', 40, false);
                if (in_array($hero['style'], $c->imageHeroStyles(), true) && $hero['image'] === null) {
                    $v->warn('$.hero.style', "Hero style \"{$hero['style']}\" needs hero.image; the typographic hero will be used instead.");
                }
            }
        }

        $topics = [];
        foreach ($v->list($in['topics'] ?? [], '$.topics', 0, (int)$c->limit('max_topics')) ?? [] as $i => $t) {
            if ($v->enum($t, "\$.topics[$i]", $this->site->topicIds()) !== null && !in_array($t, $topics, true)) {
                $topics[] = $t;
            }
        }
        if (!$topics) {
            $v->warn('$.topics', 'Add at least one topic so readers can filter to this article.');
        }

        $byline = ['authors' => []];
        if (isset($in['byline'])) {
            $b = $v->object($in['byline'], '$.byline', ['authors'], ['authors']);
            if ($b) {
                foreach ($v->list($b['authors'] ?? null, '$.byline.authors', 1, (int)$c->limit('max_authors')) ?? [] as $i => $a) {
                    $ao = $v->object($a, "\$.byline.authors[$i]", ['name', 'role'], ['name']);
                    if ($ao) {
                        $byline['authors'][] = Util::withoutNulls([
                            'name' => $v->text($ao['name'] ?? null, "\$.byline.authors[$i].name", 80, true, false, false, 2),
                            'role' => $v->text($ao['role'] ?? null, "\$.byline.authors[$i].role", 80, false),
                        ]);
                    }
                }
            }
        }

        $event = null;
        if (isset($in['event'])) {
            $e = $v->object($in['event'], '$.event', ['start_date', 'end_date', 'location']);
            if ($e) {
                $event = Util::withoutNulls([
                    'start_date' => $v->date($e['start_date'] ?? null, '$.event.start_date', true),
                    'end_date' => $v->date($e['end_date'] ?? null, '$.event.end_date', false),
                    'location' => $v->text($e['location'] ?? null, '$.event.location', 120, false),
                ]);
                if (isset($event['start_date'], $event['end_date']) && $event['end_date'] < $event['start_date']) {
                    $v->error('$.event.end_date', 'Must be on or after start_date.');
                }
            }
        }
        if ($layout !== null && in_array('event.start_date', $c->layout($layout)['requires'] ?? [], true) && !isset($event['start_date'])) {
            $v->error('$.event.start_date', 'Event journals need event.start_date.');
        }

        $sources = [];
        foreach ($v->list($in['sources'] ?? [], '$.sources', 0, (int)$c->limit('max_sources')) ?? [] as $i => $s) {
            $so = $v->object($s, "\$.sources[$i]", ['title', 'url', 'publisher', 'accessed'], ['title']);
            if ($so) {
                $sources[] = Util::withoutNulls([
                    'title' => $v->text($so['title'] ?? null, "\$.sources[$i].title", 200),
                    'url' => $v->link($so['url'] ?? null, "\$.sources[$i].url", false),
                    'publisher' => $v->text($so['publisher'] ?? null, "\$.sources[$i].publisher", 120, false),
                    'accessed' => $v->date($so['accessed'] ?? null, "\$.sources[$i].accessed", false),
                ]);
            }
        }

        $seo = [];
        if (isset($in['seo'])) {
            $so = $v->object($in['seo'], '$.seo', ['title', 'description', 'social_image']);
            if ($so) {
                $seo = Util::withoutNulls([
                    'title' => $v->text($so['title'] ?? null, '$.seo.title', 70, false),
                    'description' => $v->text($so['description'] ?? null, '$.seo.description', 160, false),
                    'social_image' => isset($so['social_image']) ? $v->media($so['social_image'], '$.seo.social_image', false) : null,
                ]);
            }
        }

        $usedIds = [];
        $blocks = [];
        foreach ($v->list($in['blocks'] ?? null, '$.blocks', 1, (int)$c->limit('max_blocks')) ?? [] as $i => $b) {
            $nb = $this->block($b, "\$.blocks[$i]", $v, $usedIds);
            if ($nb !== null) {
                $blocks[] = $nb;
            }
        }

        $health = $v->bool($in['health_content'] ?? null, '$.health_content') ?? false;
        if ($layout === 'guide') {
            $sections = count(array_filter($blocks, static fn($b) => $b['type'] === 'heading' && ($b['level'] ?? 2) === 2));
            if ($sections < 2) {
                $v->warn('$.blocks', 'Guides read best with at least two level-2 headings; they build the contents menu.');
            }
        }
        if ($this->policy->isSensitive(['health_content' => $health, 'layout' => $layout, 'topics' => $topics]) && !$sources) {
            $v->warn('$.sources', 'Health and safety content should cite its sources.');
        }

        $meta = [];
        if (array_key_exists('featured', $in)) {
            $f = $v->bool($in['featured'], '$.featured');
            if ($f !== null) {
                if (in_array('posts.feature', $actor['permissions'], true)) {
                    $meta['featured'] = $f;
                } else {
                    $v->warn('$.featured', 'Only editors choose the featured story; this value was ignored.');
                }
            }
        }
        if (isset($in['submitted_by'])) {
            $sb = $v->object($in['submitted_by'], '$.submitted_by', ['agent', 'model', 'run_id', 'portal']);
            if ($sb) {
                $meta['submitted_by'] = Util::withoutNulls([
                    'agent' => $v->text($sb['agent'] ?? null, '$.submitted_by.agent', 60, false),
                    'model' => $v->text($sb['model'] ?? null, '$.submitted_by.model', 80, false),
                    'run_id' => $v->text($sb['run_id'] ?? null, '$.submitted_by.run_id', 120, false),
                    'portal' => $v->text($sb['portal'] ?? null, '$.submitted_by.portal', 80, false),
                ]);
            }
        }

        $content = [
            'schema_version' => is_string($schema) ? $schema : $c->schemaVersions()[0],
            'site_id' => $this->site->id(),
            'external_post_id' => is_string($ext) ? $ext : '',
            'slug' => is_string($slug) ? $slug : '',
            'title' => $v->text($in['title'] ?? null, '$.title', 140, true, false, false, 4),
            'dek' => $v->text($in['dek'] ?? null, '$.dek', 280, false),
            'summary' => $v->text($in['summary'] ?? null, '$.summary', 300, true, false, false, 20),
            'layout' => $layout,
            'palette' => $palette,
            'hero' => $hero,
            'topics' => $topics,
            'health_content' => $health,
            'language' => $v->enum($in['language'] ?? null, '$.language', $this->site->languages()) ?? $this->site->defaultLanguage(),
            'byline' => $byline,
            'event' => $event,
            'sources' => $sources,
            'seo' => $seo ?: null,
            'editor_notes' => $v->text($in['editor_notes'] ?? null, '$.editor_notes', 2000, false, false, true),
            'blocks' => $blocks,
        ];
        return [$content, $meta];
    }

    /**
     * Validate one content block and return its normalised form (see contract.json → blocks).
     * @param mixed $b
     * @param array<string,true> $usedIds
     * @return array<string,mixed>|null
     */
    public function block($b, string $p, Validator $v, array &$usedIds): ?array
    {
        if (!is_array($b) || !isset($b['type']) || !is_string($b['type'])) {
            $v->error($p, 'Each block must be an object with a "type".');
            return null;
        }
        $type = $b['type'];
        if (!in_array($type, $this->contract->blockTypes(), true)) {
            $v->error($p . '.type', 'Unknown block type. Allowed: ' . implode(', ', $this->contract->blockTypes()) . '.');
            return null;
        }
        $title = fn(array $o) => $v->text($o['title'] ?? null, $p . '.title', 120, false);
        switch ($type) {
            case 'heading':
                $o = $v->object($b, $p, ['type', 'text', 'level', 'id'], ['text']);
                if (!$o) return null;
                $text = $v->text($o['text'] ?? null, $p . '.text', 120);
                $level = $v->int($o['level'] ?? 2, $p . '.level', 2, 3);
                $id = null;
                if (isset($o['id'])) {
                    if (!is_string($o['id']) || !preg_match($this->contract->regex('slug'), $o['id']) || strlen($o['id']) > 60) {
                        $v->error($p . '.id', 'Anchor ids use lowercase letters, numbers and hyphens (max 60).');
                    } else {
                        $id = $o['id'];
                    }
                }
                $id = $id ?? Util::slugify((string)$text);
                $base = $id;
                for ($n = 2; isset($usedIds[$id]); $n++) {
                    $id = $base . '-' . $n;
                }
                $usedIds[$id] = true;
                return ['type' => 'heading', 'text' => $text, 'level' => $level ?? 2, 'id' => $id];

            case 'paragraph':
                $o = $v->object($b, $p, ['type', 'text', 'lead'], ['text']);
                if (!$o) return null;
                $out = ['type' => 'paragraph', 'text' => $v->text($o['text'] ?? null, $p . '.text', 5000, true, true, true)];
                if ($v->bool($o['lead'] ?? null, $p . '.lead')) {
                    $out['lead'] = true;
                }
                return $out;

            case 'quote':
                $o = $v->object($b, $p, ['type', 'text', 'attribution', 'role', 'style'], ['text']);
                if (!$o) return null;
                return Util::withoutNulls([
                    'type' => 'quote',
                    'text' => $v->text($o['text'] ?? null, $p . '.text', 600, true, false, true),
                    'attribution' => $v->text($o['attribution'] ?? null, $p . '.attribution', 80, false),
                    'role' => $v->text($o['role'] ?? null, $p . '.role', 80, false),
                    'style' => $v->enum($o['style'] ?? null, $p . '.style', ['pull', 'block']) ?? 'pull',
                ]);

            case 'image':
                $o = $v->object($b, $p, ['type', 'image', 'width'], ['image']);
                if (!$o) return null;
                return [
                    'type' => 'image',
                    'image' => $v->media($o['image'] ?? null, $p . '.image'),
                    'width' => $v->enum($o['width'] ?? null, $p . '.width', ['content', 'wide', 'full']) ?? 'content',
                ];

            case 'gallery':
                $o = $v->object($b, $p, ['type', 'title', 'images'], ['images']);
                if (!$o) return null;
                $imgs = [];
                foreach ($v->list($o['images'] ?? null, $p . '.images', 2, 24) ?? [] as $i => $img) {
                    $imgs[] = $v->media($img, "$p.images[$i]");
                }
                return Util::withoutNulls(['type' => 'gallery', 'title' => $title($o), 'images' => $imgs]);

            case 'list':
                $o = $v->object($b, $p, ['type', 'style', 'items'], ['items']);
                if (!$o) return null;
                $items = [];
                foreach ($v->list($o['items'] ?? null, $p . '.items', 1, 30) ?? [] as $i => $it) {
                    $items[] = $v->text($it, "$p.items[$i]", 500, true, true);
                }
                return ['type' => 'list', 'style' => $v->enum($o['style'] ?? null, $p . '.style', ['bullet', 'number']) ?? 'bullet', 'items' => $items];

            case 'checklist':
                $o = $v->object($b, $p, ['type', 'title', 'items'], ['items']);
                if (!$o) return null;
                $items = [];
                foreach ($v->list($o['items'] ?? null, $p . '.items', 1, 40) ?? [] as $i => $it) {
                    $io = $v->object($it, "$p.items[$i]", ['text', 'note'], ['text']);
                    if (!$io) continue;
                    $items[] = Util::withoutNulls([
                        'text' => $v->text($io['text'] ?? null, "$p.items[$i].text", 300, true, true),
                        'note' => $v->text($io['note'] ?? null, "$p.items[$i].note", 300, false, true),
                    ]);
                }
                return Util::withoutNulls(['type' => 'checklist', 'title' => $title($o), 'items' => $items]);

            case 'faq':
                $o = $v->object($b, $p, ['type', 'title', 'items'], ['items']);
                if (!$o) return null;
                $items = [];
                foreach ($v->list($o['items'] ?? null, $p . '.items', 1, 30) ?? [] as $i => $it) {
                    $io = $v->object($it, "$p.items[$i]", ['question', 'answer'], ['question', 'answer']);
                    if (!$io) continue;
                    $items[] = [
                        'question' => $v->text($io['question'] ?? null, "$p.items[$i].question", 200),
                        'answer' => $v->text($io['answer'] ?? null, "$p.items[$i].answer", 2000, true, true, true),
                    ];
                }
                return Util::withoutNulls(['type' => 'faq', 'title' => $title($o), 'items' => $items]);

            case 'quiz':
                $o = $v->object($b, $p, ['type', 'title', 'questions'], ['questions']);
                if (!$o) return null;
                $qs = [];
                foreach ($v->list($o['questions'] ?? null, $p . '.questions', 1, 15) ?? [] as $i => $q) {
                    $qo = $v->object($q, "$p.questions[$i]", ['prompt', 'options', 'answer', 'explanation'], ['prompt', 'options', 'answer', 'explanation']);
                    if (!$qo) continue;
                    $opts = [];
                    foreach ($v->list($qo['options'] ?? null, "$p.questions[$i].options", 2, 6) ?? [] as $j => $opt) {
                        $opts[] = $v->text($opt, "$p.questions[$i].options[$j]", 200);
                    }
                    $qs[] = [
                        'prompt' => $v->text($qo['prompt'] ?? null, "$p.questions[$i].prompt", 300),
                        'options' => $opts,
                        'answer' => $v->int($qo['answer'] ?? null, "$p.questions[$i].answer", 0, max(0, count($opts) - 1)),
                        'explanation' => $v->text($qo['explanation'] ?? null, "$p.questions[$i].explanation", 1000, true, true, true),
                    ];
                }
                return Util::withoutNulls(['type' => 'quiz', 'title' => $title($o), 'questions' => $qs]);

            case 'callout':
                $o = $v->object($b, $p, ['type', 'tone', 'title', 'text'], ['text']);
                if (!$o) return null;
                return Util::withoutNulls([
                    'type' => 'callout',
                    'tone' => $v->enum($o['tone'] ?? null, $p . '.tone', ['info', 'warning', 'success', 'note']) ?? 'info',
                    'title' => $title($o),
                    'text' => $v->text($o['text'] ?? null, $p . '.text', 1500, true, true, true),
                ]);

            case 'timeline':
                $o = $v->object($b, $p, ['type', 'title', 'items'], ['items']);
                if (!$o) return null;
                $items = [];
                foreach ($v->list($o['items'] ?? null, $p . '.items', 1, 40) ?? [] as $i => $it) {
                    $io = $v->object($it, "$p.items[$i]", ['time', 'title', 'text', 'image'], ['time', 'title']);
                    if (!$io) continue;
                    $item = Util::withoutNulls([
                        'time' => $v->text($io['time'] ?? null, "$p.items[$i].time", 40),
                        'title' => $v->text($io['title'] ?? null, "$p.items[$i].title", 120),
                        'text' => $v->text($io['text'] ?? null, "$p.items[$i].text", 1000, false, true, true),
                    ]);
                    if (isset($io['image'])) {
                        $item['image'] = $v->media($io['image'], "$p.items[$i].image");
                    }
                    $items[] = $item;
                }
                return Util::withoutNulls(['type' => 'timeline', 'title' => $title($o), 'items' => $items]);

            case 'highlights':
                $o = $v->object($b, $p, ['type', 'title', 'items'], ['items']);
                if (!$o) return null;
                $items = [];
                foreach ($v->list($o['items'] ?? null, $p . '.items', 1, 8) ?? [] as $i => $it) {
                    $io = $v->object($it, "$p.items[$i]", ['value', 'label'], ['value', 'label']);
                    if (!$io) continue;
                    $items[] = [
                        'value' => $v->text($io['value'] ?? null, "$p.items[$i].value", 24),
                        'label' => $v->text($io['label'] ?? null, "$p.items[$i].label", 80),
                    ];
                }
                return Util::withoutNulls(['type' => 'highlights', 'title' => $title($o), 'items' => $items]);

            case 'cta':
                $o = $v->object($b, $p, ['type', 'title', 'text', 'label', 'href'], ['title', 'label', 'href']);
                if (!$o) return null;
                return Util::withoutNulls([
                    'type' => 'cta',
                    'title' => $v->text($o['title'] ?? null, $p . '.title', 120),
                    'text' => $v->text($o['text'] ?? null, $p . '.text', 300, false, true),
                    'label' => $v->text($o['label'] ?? null, $p . '.label', 40),
                    'href' => $v->link($o['href'] ?? null, $p . '.href'),
                ]);

            case 'divider':
                $v->object($b, $p, ['type']);
                return ['type' => 'divider'];
        }
        // A type listed in contract.json without a validator here is a kit bug: refuse rather than store unchecked data.
        $v->error($p . '.type', 'This block type is not supported by this server version.');
        return null;
    }
}
