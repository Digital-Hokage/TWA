<?php
declare(strict_types=1);

namespace JournalKit;

/**
 * Optional storage for staff accounts, sign-in sessions, sign-in throttling and the activity
 * log. A site's Store may implement this as well; when it does, the Blog Admin offers email +
 * password sign-in and the /session, /users, /audit and /connections endpoints work
 * (contract.json → accounts). Without it the site keeps token-only access.
 *
 * Users:    id (the handle, e.g. "asha-admin"), email (lower-case), name, role,
 *           password_hash (password_hash() output), must_change_password (bool), disabled (bool),
 *           created_by, created_at, updated_at, last_login_at (nullable)
 * Sessions: token_hash (sha256 hex), user_id, created_at, expires_at (unix seconds), last_seen_at
 */
interface StaffStore
{
    /** @return array<string,mixed>|null */
    public function findUserByEmail(string $email): ?array;

    /** @return array<string,mixed>|null */
    public function findUser(string $id): ?array;

    /** @return list<array<string,mixed>> every account, oldest first */
    public function listUsers(): array;

    /** @param array<string,mixed> $user */
    public function insertUser(array $user): void;

    /** @param array<string,mixed> $fields */
    public function updateUser(string $id, array $fields): void;

    /** @param array<string,mixed> $session */
    public function insertSession(array $session): void;

    /** @return array<string,mixed>|null the session with this token digest, expired or not */
    public function findSession(string $tokenHash): ?array;

    public function touchSession(string $tokenHash, string $at): void;

    public function deleteSession(string $tokenHash): void;

    /** Sign out every session of $userId except $keepHash (when given). */
    public function deleteUserSessions(string $userId, ?string $keepHash = null): void;

    /** Number of failed sign-ins recorded for $key since unix time $since. */
    public function countFailures(string $key, int $since): int;

    public function recordFailure(string $key, int $at): void;

    public function clearFailures(string $key): void;

    /** Remember that $actorId made an authenticated request (connection status). */
    public function touchActor(string $actorId, string $at, string $route): void;

    /** @return array<string,array{last_seen_at:string,last_route:string,requests:int}> by actor id */
    public function actorActivity(): array;

    /**
     * Newest first. $subject narrows to one post's external id; $actor to one actor id.
     * @return list<array{at:string,actor_id:string,action:string,subject:?string,detail:mixed}>
     */
    public function listAudit(?string $subject, ?string $actor, int $limit): array;
}
