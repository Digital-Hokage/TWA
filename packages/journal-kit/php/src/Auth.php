<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;

/** Connector authentication: the site's Credentials adapter resolves the token; roles come from the contract. */
final class Auth
{
    private Site $site;
    private Credentials $credentials;
    private Contract $contract;

    public function __construct(Site $site, Credentials $credentials, Contract $contract)
    {
        $this->site = $site;
        $this->credentials = $credentials;
        $this->contract = $contract;
    }

    /** @return array{actor_id:string,role:string,type:string,label:string,permissions:list<string>} */
    public function require(Request $request, string $permission): array
    {
        if ($this->site->requireHttps() && !$request->isHttps()) {
            throw new ApiError(403, 'https_required', 'Use https:// for connector requests.');
        }
        $token = $request->bearerToken($this->site->tokenHeader());
        $cred = $token === null ? null : $this->credentials->resolve($token);
        if ($cred === null) {
            throw new ApiError(401, 'unauthorized', 'Send a valid ' . $this->site->journalName() . ' connector token as "Authorization: Bearer <token>".');
        }
        $roles = $this->contract->roles();
        $role = (string)($cred['role'] ?? '');
        if (!isset($roles[$role]) || empty($cred['actor'])) {
            throw new ApiError(401, 'unauthorized', 'This token is not configured with a valid role.');
        }
        if (isset($cred['site_id']) && $cred['site_id'] !== $this->site->id()) {
            throw new ApiError(403, 'site_mismatch', 'This token belongs to a different site.');
        }
        $perms = array_values($roles[$role]);
        if (!in_array($permission, $perms, true)) {
            throw new ApiError(403, 'forbidden', "The $role credential cannot perform $permission.", [
                'required_permission' => $permission,
                'role' => $role,
            ]);
        }
        return [
            'actor_id' => (string)$cred['actor'],
            'role' => $role,
            'type' => $role === 'agent' ? 'agent' : 'human',
            'label' => (string)($cred['label'] ?? $cred['actor']),
            'permissions' => $perms,
        ];
    }
}
