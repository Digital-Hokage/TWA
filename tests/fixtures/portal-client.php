<?php
// Drives journal-kit's reference PHP client as the BillBase Blog Portal would, against a
// throwaway TWA API (tests/client.test.mjs). Prints one JSON object of observations.
declare(strict_types=1);

require __DIR__ . '/../../packages/journal-kit/clients/php/JournalClient.php';

use JournalKit\Client\JournalClient;
use JournalKit\Client\JournalClientException;

$base = (string)getenv('JOURNAL_BASE');
$portal = new JournalClient($base, (string)getenv('PORTAL_TOKEN'), 'twa-chennai', 10, 2, static fn() => null);
$other = new JournalClient($base, (string)getenv('PORTAL_TOKEN'), 'karigar-erp', 10, 0);
$bad = new JournalClient($base, 'twa_publisher_not-a-real-token-000000000000', null, 10, 0);
$down = new JournalClient('http://127.0.0.1:9', 'x', null, 2, 0);
$article = json_decode((string)file_get_contents((string)getenv('ARTICLE_FILE')), true);
$out = [];
$catch = static function (callable $fn) {
    try {
        $fn();
        return null;
    } catch (JournalClientException $e) {
        return ['status' => $e->status, 'code' => $e->errorCode, 'details' => $e->details, 'message' => $e->getMessage()];
    }
};

$out['status_ok'] = $portal->connectionStatus();
$out['status_bad_token'] = $bad->connectionStatus();
$out['status_unreachable'] = $down->connectionStatus();
$out['wrong_site'] = $catch(fn() => $other->capabilities());
$caps = $portal->capabilities();
$out['caps'] = ['role' => $caps['caller']['role'], 'site_id' => $caps['site_id'], 'schema_versions' => $caps['schema_versions']];

$id = $article['external_post_id'];
$a = $portal->createDraft($article);
$b = $portal->createDraft($article);
$out['create'] = ['first_replay' => $a['idempotent_replay'], 'retry_replay' => $b['idempotent_replay'], 'revision' => $a['post']['latest_revision']];
$out['conflicting_create'] = $catch(fn() => $portal->createDraft(['title' => $article['title'] . ' (other)'] + $article));

$u = $portal->update($id, ['dek' => 'Revised in the portal.'] + $article, 1);
$out['update'] = ['revision' => $u['revision']];
$out['stale'] = $catch(fn() => $portal->update($id, ['dek' => 'Based on an old copy.'] + $article, 1));
$p = $portal->preview($id);
$out['preview'] = ['revision' => $p['revision'], 'has_token' => str_contains($p['url'], 'token=')];
$pub = $portal->publish($id, 2);
$again = $portal->publish($id, 2);
$out['publish'] = ['status' => $pub['post']['status'], 'repeat_unchanged' => $again['unchanged']];
$out['listed'] = array_values(array_map(fn($x) => $x['status'], array_filter($portal->listPosts(), fn($x) => $x['external_post_id'] === $id)));
$un = $portal->unpublish($id, 'Client test');
$out['unpublish'] = ['status' => $un['post']['status']];
$out['history'] = array_map(fn($r) => $r['actor_name'] ?? $r['actor_id'], $portal->getPost($id)['revisions']);

echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
