<?php
/**
 * TWA Blog Admin — account tool for the server's command line (never reachable over HTTP:
 * api/lib/ is denied by .htaccess, and this file refuses to run outside the PHP CLI).
 *
 *   TWA_PRIVATE_DIR=/path/to/twa-private php api/lib/journal/accounts-cli.php add <email> "<Full Name>" [admin|publisher|editor]
 *   … reset <email>      issue a new one-time password (signs the account out everywhere)
 *   … list               show accounts (no passwords)
 *
 * One-time passwords are printed once and must be changed at first sign-in.
 * Hosts without shell access can seed the first admin from twa-private/journal.php →
 * accounts.bootstrap_admins instead (see scripts/twa-secrets.mjs admin).
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

define('TWA_API', 1);
$api = dirname(__DIR__, 2);
require $api . '/lib/core.php';
require_once __DIR__ . '/bootstrap.php';

$kit = twa_journal_kit();
$accounts = $kit->accounts();
if ($accounts === null) {
    fwrite(STDERR, "Staff accounts are not available (the store does not implement StaffStore).\n");
    exit(1);
}
$cli = ['actor_id' => 'cli:' . (get_current_user() ?: 'server'), 'role' => 'admin', 'via' => 'cli'];
[$cmd, $a, $b, $c] = array_pad(array_slice($argv, 1), 4, null);

try {
    switch ($cmd) {
        case 'add':
            $r = $accounts->createUser($cli, ['email' => (string)$a, 'name' => (string)$b, 'role' => $c ?? 'admin']);
            echo "Created {$r['user']['role']} account {$r['user']['email']} ({$r['user']['actor_id']}).\n";
            echo "One-time password (shown once; must be changed at first sign-in):\n  {$r['one_time_password']}\n";
            break;
        case 'reset':
            $found = (new TwaSqliteStore($kit->site()->id()))->findUserByEmail(\JournalKit\Accounts::normaliseEmail((string)$a));
            if ($found === null) {
                throw new \JournalKit\ApiError(404, 'not_found', 'No account with that email.');
            }
            $r = $accounts->resetPassword($cli, (string)$found['id']);
            echo "New one-time password for {$r['user']['email']} (shown once):\n  {$r['one_time_password']}\n";
            break;
        case 'list':
            foreach ($accounts->listUsers() as $u) {
                printf("%-28s %-34s %-10s %s%s\n", $u['actor_id'], $u['email'], $u['role'], $u['disabled'] ? 'disabled' : 'active', $u['must_change_password'] ? ' · must change password' : '');
            }
            break;
        default:
            fwrite(STDERR, "usage: accounts-cli.php add <email> \"<Full Name>\" [admin|publisher|editor] | reset <email> | list\n");
            exit(2);
    }
} catch (\JournalKit\ApiError | ApiError $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    foreach (($e->details['fields'] ?? []) as $f) {
        fwrite(STDERR, "  {$f['path']}: {$f['message']}\n");
    }
    exit(1);
}
