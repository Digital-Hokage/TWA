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
 *       new MySiteMedia(…),        // implements JournalKit\Media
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
    private ?Accounts $accounts = null;
    private ?AdminApi $admin = null;
    /** @var array<string,mixed> */
    private array $options;

    /**
     * @param array<string,mixed> $options site settings for optional features:
     *   accounts => [session_ttl_seconds, bootstrap_admins] (staff accounts need a Store that also implements StaffStore)
     */
    public function __construct(Site $site, Store $store, Media $media, Credentials $credentials, ?Contract $contract = null, array $options = [])
    {
        $this->options = $options;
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
            $this->tokens()
        );
    }

    public function reader(): Reader
    {
        return $this->reader ??= new Reader($this->site, $this->contract, $this->store, $this->policy(), $this->tokens());
    }

    /** Staff accounts, when the site's store implements StaffStore. */
    public function accounts(): ?Accounts
    {
        if ($this->accounts === null && $this->store instanceof StaffStore) {
            $this->accounts = new Accounts($this->site, $this->contract, $this->store, $this->store, (array)($this->options['accounts'] ?? []));
        }
        return $this->accounts;
    }

    public function auth(): Auth
    {
        return new Auth($this->site, $this->credentials, $this->contract, $this->accounts(), $this->store instanceof StaffStore ? $this->store : null);
    }

    public function admin(): AdminApi
    {
        return $this->admin ??= new AdminApi($this->site, $this->contract, $this->auth(), $this->store, $this->media, $this->credentials, $this->accounts());
    }

    public function router(): Router
    {
        if ($this->router === null) {
            $admin = $this->admin();
            $this->workflow()->setNames(static fn() => $admin->names());
            $this->router = new Router($this->site, $this->contract, $this->auth(), $this->workflow(), $this->reader(), $admin, [
                'accounts' => $this->accounts() !== null,
                'uploads' => $this->media instanceof MediaLibrary,
            ]);
        }
        return $this->router;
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
