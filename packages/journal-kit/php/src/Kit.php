<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;
use JournalKit\Http\Response;
use JournalKit\Validation\ArticleValidator;

/**
 * Entry point. A site integration builds one Kit per request from its own adapters:
 *
 *   $kit = new JournalKit\Kit(
 *       JournalKit\Site::fromFile(__DIR__ . '/site.json', ['base_url' => …, 'shell_file' => …]),
 *       new MySiteStore(…),        // implements JournalKit\Store
 *       new MySiteMedia(…),        // implements JournalKit\Media (or MediaLibrary, to take uploads)
 *       new MySiteCredentials(…),  // implements JournalKit\Credentials
 *   );
 *   if ($kit->router()->owns($request)) { $kit->handleApi($request)->send(); }
 *
 * handleApi() turns JournalKit\ApiError into JSON error responses. Any other exception (for example
 * from an adapter) propagates to the site's front controller, which should log it and answer 500.
 */
final class Kit
{
    public const VERSION = '1.1.0';

    private Site $site;
    private Contract $contract;
    private Store $store;
    private Media $media;
    private Credentials $credentials;
    private ?Workflow $workflow = null;
    private ?Reader $reader = null;
    private ?Router $router = null;
    private ?Pages $pages = null;

    public function __construct(Site $site, Store $store, Media $media, Credentials $credentials, ?Contract $contract = null)
    {
        $this->site = $site;
        $this->store = $store;
        $this->media = $media;
        $this->credentials = $credentials;
        $this->contract = $contract ?? Contract::load();
        if ($this->contract->version() !== self::VERSION) {
            throw new ApiError(503, 'not_configured', 'journal-kit PHP files and contract.json are from different releases.');
        }
    }

    public function site(): Site
    {
        return $this->site;
    }

    public function contract(): Contract
    {
        return $this->contract;
    }

    private function policy(): Policy
    {
        return new Policy($this->site, $this->contract);
    }

    private function tokens(): PreviewTokens
    {
        return new PreviewTokens($this->credentials, $this->site->id());
    }

    public function workflow(): Workflow
    {
        return $this->workflow ??= new Workflow(
            $this->site,
            $this->contract,
            $this->store,
            $this->media,
            $this->policy(),
            new ArticleValidator($this->site, $this->contract, $this->media, $this->policy()),
            $this->tokens(),
            $this->images()
        );
    }

    private function images(): Images
    {
        return new Images($this->site, $this->contract, $this->store, $this->media);
    }

    public function reader(): Reader
    {
        return $this->reader ??= new Reader($this->site, $this->contract, $this->store, $this->policy(), $this->tokens());
    }

    public function router(): Router
    {
        return $this->router ??= new Router($this->site, $this->contract, new Auth($this->site, $this->credentials, $this->contract), $this->workflow(), $this->reader(), $this->images());
    }

    public function pages(): Pages
    {
        return $this->pages ??= new Pages($this->site, $this->reader());
    }

    public function handleApi(Request $request): Response
    {
        return $this->router()->handle($request);
    }

    /** @param string $view article | preview | sitemap */
    public function handlePage(string $view, Request $request): Response
    {
        return $this->pages()->handle($view, $request);
    }
}
