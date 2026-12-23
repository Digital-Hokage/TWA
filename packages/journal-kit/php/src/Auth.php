<?php
declare(strict_types=1);

namespace JournalKit;

use JournalKit\Http\Request;

/**
 * Authentication for the connector API. Two kinds of bearer token:
 *   • connector tokens (agents, portals, scripts): resolved by the site's Credentials adapter;
 *   • staff session tokens (jks_…): issued by POST /session when the site has staff accounts.
 * Roles and their permissions always come from contract.json → roles.
 */
final class Auth
{
    private Site $site;
    private Credentials $credentials;
    private Contract $contract;
    private ?Accounts $accounts;
    private ?StaffStore $activity;

    public function __construct(Site $site, Credentials $credentials, Contract $contract, ?Accounts $accounts = null, ?StaffStore $activity = null)
    {
        $this->site = $site;
        $this->credentials = $credentials;
        $this->contract = $contract;
        $this->accounts = $accounts;
        $this->activity = $activity;
    }

    /**
     * @param bool $passwordChange true for the few endpoints a one-time-password session may use
     * @return array{actor_id:string,role:string,type:string,label:string,permissions:list<string>,via:string}&array<string,mixed>
     */
    public function require(Request $request, string $permission, bool $passwordChange = false): array
    {
        if ($this->site->requireHttps() && !$request->isHttps()) {
            throw new ApiError(403, 'https_required', 'Use https:// for connector requests.');
        }
        $token = $request->bearerToken($this->site->tokenHeader());
        if ($token !== null && $this->accounts !== null && Accounts::isSessionToken($token)) {
            $actor = $this->accounts->resolveSession($token);
            if ($actor === null) {
                throw new ApiError(401, 'unauthorized', 'Your session has ended. Sign in again.');
            }
        } else {
            $actor = $token === null ? null : $this->fromCredential($token);
        }
        if ($actor === null) {
            throw new ApiError(401, 'unauthorized', 'Send a valid ' . $this->site->journalName() . ' connector token as "Authorization: Bearer <token>", or sign in with a staff account.');
        }
        if (!empty($actor['must_change_password']) && !$passwordChange) {
            throw new ApiError(403, 'password_change_required', 'Choose a new password before continuing. The password you signed in with was a one-time password.');
        }
        if (!in_array($permission, $actor['permissions'], true)) {
            throw new ApiError(403, 'forbidden', "The {$actor['role']} role cannot perform $permission.", [
                'required_permission' => $permission,
                'role' => $actor['role'],
            ]);
        }
        if ($this->activity !== null) {
            $this->activity->touchActor($actor['actor_id'], Util::now(), $request->method() . ' ' . $request->path());
        }
        return $actor;
    }

    /** @return array<string,mixed>|null */
    private function fromCredential(string $token): ?array
    {
        $cred = $this->credentials->resolve($token);
        if ($cred === null) {
            return null;
        }
        $roles = $this->contract->roles();
        $role = (string)($cred['role'] ?? '');
        if (!isset($roles[$role]) || empty($cred['actor'])) {
            throw new ApiError(401, 'unauthorized', 'This token is not configured with a valid role.');
        }
        if (isset($cred['site_id']) && $cred['site_id'] !== $this->site->id()) {
            throw new ApiError(403, 'site_mismatch', 'This token belongs to a different site.');
        }
        return [
            'actor_id' => (string)$cred['actor'],
            'role' => $role,
            'type' => $role === 'agent' ? 'agent' : 'human',
            'label' => (string)($cred['label'] ?? $cred['actor']),
            'permissions' => array_values($roles[$role]),
            'via' => 'token',
        ];
    }
}
