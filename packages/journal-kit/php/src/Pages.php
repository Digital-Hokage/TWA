<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;
use JournalKit\Http\Response;

/**
 * Server-rendered entry points for static hosting:
 *
 *   {journal}/{slug}/          view=article  published posts only (301 for moved slugs, 410 when withdrawn)
 *   {journal}/preview/?token=  view=preview  private, signed, expiring; never cached or indexed
 *   {journal}/sitemap.xml      view=sitemap  published posts only
 *
 * Articles reuse the site's exported article shell ({journal}/__shell/index.html), so they keep the
 * site's header, footer and styles. This class adds the per-article <head> tags (title, description,
 * canonical, Open Graph, Twitter, JSON-LD) from the site's branding, and the article as inert JSON in
 * <script id="{data_element_id}" type="application/json">. The shell renders no per-page meta of its own.
 */
final class Pages
{
    private Site $site;
    private Reader $reader;

    public function __construct(Site $site, Reader $reader)
    {
        $this->site = $site;
        $this->reader = $reader;
    }

    private static function h(?string $s): string
    {
        return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    public function handle(string $view, Request $req): Response
    {
        try {
            switch ($view) {
                case 'article':
                    return $this->article($req);
                case 'preview':
                    return $this->preview($req);
                case 'sitemap':
                    return $this->sitemap();
                default:
                    return $this->notFound();
            }
        } catch (\Throwable $e) {
            error_log('[journal-kit:pages] ' . get_class($e) . ': ' . $e->getMessage());
            return $this->unavailable();
        }
    }

    public function unavailable(): Response
    {
        $text = $this->site->copy('unavailable_text', 'The ' . $this->site->journalName() . ' is temporarily unavailable. Please try again shortly.');
        return Response::html(503, '<!doctype html><meta charset="utf-8"><title>Temporarily unavailable</title><p>' . self::h($text) . '</p>', [
            'Cache-Control' => 'no-store',
            'Retry-After' => '120',
        ]);
    }

    public function notFound(): Response
    {
        $file = $this->site->notFoundFile();
        $html = $file && is_file($file) ? (string)file_get_contents($file) : '<!doctype html><meta charset="utf-8"><title>Not found</title><h1>Page not found</h1>';
        return Response::html(404, $html, ['Cache-Control' => 'no-cache', 'X-Robots-Tag' => 'noindex']);
    }

    private function shell(): string
    {
        $file = $this->site->shellFile();
        if (!$file || !is_file($file)) {
            throw new \RuntimeException('The exported article shell (' . $this->site->journalPath() . '/__shell/index.html) is missing from the deployment.');
        }
        return (string)file_get_contents($file);
    }

    /**
     * Insert head tags before </head> and the article JSON right after <body>.
     * Plain string splicing; the JSON is encoded with HEX_TAG/AMP/QUOT/APOS so it can never close the <script>.
     * @param array<string,mixed> $data
     */
    public function inject(string $html, string $head, array $data): string
    {
        $pos = stripos($html, '</head>');
        if ($pos !== false) {
            $headPart = (string)preg_replace([
                '#<title>.*?</title>#is',
                '#<meta\s+(?:name|property)="(?:description|robots|googlebot|og:[^"]*|twitter:[^"]*|article:[^"]*)"[^>]*>#i',
                '#<link\s+rel="canonical"[^>]*>#i',
            ], '', substr($html, 0, $pos));
            $html = $headPart . $head . substr($html, $pos);
        }
        $json = json_encode($data, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $script = '<script id="' . self::h($this->site->dataElementId()) . '" type="application/json">' . $json . '</script>';
        if (preg_match('#<body[^>]*>#i', $html, $m, PREG_OFFSET_CAPTURE)) {
            $html = substr_replace($html, $script, $m[0][1] + strlen($m[0][0]), 0);
        }
        return $html;
    }

    /** @param array<string,mixed> $post */
    public function articleHead(array $post, bool $indexable): string
    {
        $site = $this->site;
        $canonical = (string)$post['url'];
        $desc = (string)$post['seo']['description'];
        $image = $post['seo']['image'] ?? null;
        $default = $site->seo('default_image');
        $imgUrl = $image ? $site->absoluteUrl((string)$image['src']) : ($default ? $site->absoluteUrl((string)$default) : null);
        $imgAlt = $image ? ($image['alt'] ?: $post['title']) : (string)$site->seo('default_image_alt', $site->name());
        $ogLocale = $site->ogLocale((string)$post['language']);
        $h = static fn(?string $s) => self::h($s);

        $t = [];
        $t[] = '<title>' . $h($post['seo']['title'] . $site->titleSuffix()) . '</title>';
        $t[] = '<meta name="description" content="' . $h($desc) . '"/>';
        $t[] = '<link rel="canonical" href="' . $h($canonical) . '"/>';
        $t[] = '<meta name="robots" content="' . ($indexable ? 'index, follow, max-image-preview:large' : 'noindex, nofollow, noarchive') . '"/>';
        $t[] = '<meta property="og:type" content="article"/>';
        $t[] = '<meta property="og:site_name" content="' . $h((string)$site->seo('site_name', $site->name())) . '"/>';
        if ($ogLocale) {
            $t[] = '<meta property="og:locale" content="' . $h($ogLocale) . '"/>';
        }
        $t[] = '<meta property="og:title" content="' . $h($post['seo']['title']) . '"/>';
        $t[] = '<meta property="og:description" content="' . $h($desc) . '"/>';
        $t[] = '<meta property="og:url" content="' . $h($canonical) . '"/>';
        if ($imgUrl) {
            $t[] = '<meta property="og:image" content="' . $h($imgUrl) . '"/>';
            $t[] = '<meta property="og:image:alt" content="' . $h($imgAlt) . '"/>';
        }
        if (!empty($post['published_at'])) {
            $t[] = '<meta property="article:published_time" content="' . $h($post['published_at']) . '"/>';
        }
        if (!empty($post['updated_at'])) {
            $t[] = '<meta property="article:modified_time" content="' . $h($post['updated_at']) . '"/>';
        }
        foreach ($post['topics'] as $topic) {
            $t[] = '<meta property="article:tag" content="' . $h($topic) . '"/>';
        }
        $t[] = '<meta name="twitter:card" content="' . ($imgUrl ? 'summary_large_image' : 'summary') . '"/>';
        $t[] = '<meta name="twitter:title" content="' . $h($post['seo']['title']) . '"/>';
        $t[] = '<meta name="twitter:description" content="' . $h($desc) . '"/>';
        if ($imgUrl) {
            $t[] = '<meta name="twitter:image" content="' . $h($imgUrl) . '"/>';
            $t[] = '<meta name="twitter:image:alt" content="' . $h($imgAlt) . '"/>';
        }

        if ($indexable) {
            $pub = (array)$site->seo('publisher', []);
            $publisher = ['@type' => (string)($pub['type'] ?? 'Organization'), 'name' => (string)($pub['name'] ?? $site->name()), 'url' => $site->baseUrl()];
            if (!empty($pub['logo'])) {
                $publisher['logo'] = ['@type' => 'ImageObject', 'url' => $site->absoluteUrl((string)$pub['logo'])];
            }
            $article = [
                '@type' => 'Article',
                '@id' => $canonical . '#article',
                'headline' => mb_substr((string)$post['title'], 0, 110),
                'description' => $desc,
                'datePublished' => $post['published_at'],
                'dateModified' => $post['updated_at'] ?? $post['published_at'],
                'inLanguage' => $post['language'],
                'mainEntityOfPage' => $canonical,
                'author' => array_map(static fn($a) => ['@type' => 'Person', 'name' => $a['name']], $post['byline']['authors']),
                'publisher' => $publisher,
            ];
            if ($imgUrl) {
                $article['image'] = [$imgUrl];
            }
            $graph = [$article];
            if (!empty($post['review'])) {
                $graph[] = [
                    '@type' => 'WebPage',
                    '@id' => $canonical,
                    'url' => $canonical,
                    'lastReviewed' => substr((string)$post['review']['reviewed_at'], 0, 10),
                    'reviewedBy' => ['@type' => 'Person', 'name' => $post['review']['name']]
                        + (!empty($post['review']['credentials']) ? ['jobTitle' => $post['review']['credentials']] : []),
                ];
            }
            $ld = json_encode(['@context' => 'https://schema.org', '@graph' => $graph], JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $t[] = '<script type="application/ld+json">' . $ld . '</script>';
        }
        return implode('', $t);
    }

    private function simpleHead(string $title, string $robots = 'noindex, nofollow'): string
    {
        return '<title>' . self::h($title . $this->site->titleSuffix()) . '</title><meta name="robots" content="' . self::h($robots) . '"/>';
    }

    private function article(Request $req): Response
    {
        $slug = (string)$req->query('slug');
        if (!preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) || strlen($slug) > 80) {
            return $this->notFound();
        }
        if ((substr($req->path(), -1) === '/') !== (substr($this->site->articlePath($slug), -1) === '/')) {
            return new Response(301, '', ['Location' => $this->site->articlePath($slug)]);
        }
        try {
            $r = $this->reader->lookup($slug);
        } catch (ApiError $e) {
            if ($e->errorCode === 'not_configured') {
                return $this->notFound();
            }
            throw $e;
        }
        if ($r['kind'] === 'missing') {
            return $this->notFound();
        }
        if ($r['kind'] === 'redirect') {
            return new Response(301, '', ['Location' => $this->site->articlePath((string)$r['slug']), 'Cache-Control' => 'public, max-age=300']);
        }
        if ($r['kind'] === 'gone') {
            return Response::html(410, $this->inject($this->shell(), $this->simpleHead('Article no longer available'), ['view' => 'gone']), [
                'Cache-Control' => 'no-cache',
                'X-Robots-Tag' => 'noindex',
            ]);
        }
        return Response::html(200, $this->inject($this->shell(), $this->articleHead($r['post'], true), ['view' => 'article', 'post' => $r['post']]), [
            'Cache-Control' => 'public, max-age=60, must-revalidate',
        ]);
    }

    private function preview(Request $req): Response
    {
        $private = [
            'Cache-Control' => 'private, no-store, max-age=0',
            'X-Robots-Tag' => 'noindex, nofollow, noarchive',
            'Referrer-Policy' => 'no-referrer',
            'X-LiteSpeed-Cache-Control' => 'no-cache',
        ];
        $token = (string)$req->query('token');
        try {
            $post = $token !== '' ? $this->reader->preview($token) : null;
        } catch (ApiError $e) {
            $post = null;
        }
        if ($post === null) {
            return Response::html(403, $this->inject($this->shell(), $this->simpleHead('Preview unavailable', 'noindex, nofollow, noarchive'), ['view' => 'preview_invalid']), $private);
        }
        return Response::html(200, $this->inject($this->shell(), $this->articleHead($post, false), ['view' => 'article', 'post' => $post]), $private);
    }

    private function sitemap(): Response
    {
        $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";
        $xml .= '<url><loc>' . self::h($this->site->journalUrl()) . '</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>' . "\n";
        foreach ($this->reader->list() as $p) {
            $xml .= '<url><loc>' . self::h($p['url']) . '</loc><lastmod>' . self::h(substr((string)($p['updated_at'] ?? $p['published_at']), 0, 10)) . '</lastmod><priority>0.6</priority></url>' . "\n";
        }
        $xml .= '</urlset>' . "\n";
        return new Response(200, $xml, ['Content-Type' => 'application/xml; charset=utf-8', 'Cache-Control' => 'public, max-age=600', 'X-Content-Type-Options' => 'nosniff']);
    }
}
