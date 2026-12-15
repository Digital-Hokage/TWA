<?php
/**
 * UPI donations — amount-specific QR + mobile "Pay with a UPI app" intent.
 *
 * One server-built `upi://pay` URI per confirmed amount is the single source for both
 * the QR code and the mobile app button, so recipient and amount can never diverge.
 *
 * Direct-to-VPA UPI has no provider callback, so every intent starts "unverified".
 * A donation is only marked verified (and a receipt number issued) when a trusted,
 * server-side event arrives: an HMAC-signed provider/bank event, or a bank-statement
 * line imported by authorised staff, whose amount and recipient match exactly.
 *
 * This module only reads twa_config('site') and twa_config('donations').
 */
declare(strict_types=1);

if (!defined('TWA_API')) { http_response_code(404); exit; }

const UPI_VPA_RE = '/^[A-Za-z0-9][A-Za-z0-9._-]{1,255}@[A-Za-z][A-Za-z0-9.-]{1,63}$/';
const UPI_EXTRA_PARAMS = ['mc', 'mode', 'orgid', 'purpose', 'mid', 'msid', 'mtid'];
const DONATION_REFERENCE_RE = '/^TWA[0-9A-Z]{12}$/';
const DONATION_EVENT_TYPES = ['payment.verified', 'payment.pending', 'payment.failed', 'payment.cancelled'];

/* ───────────────────────────── Settings ───────────────────────────── */

function hex_luminance(string $hex): float
{
    $c = [];
    foreach ([1, 3, 5] as $i) {
        $v = hexdec(substr($hex, $i, 2)) / 255;
        $c[] = $v <= 0.03928 ? $v / 12.92 : (($v + 0.055) / 1.055) ** 2.4;
    }
    return 0.2126 * $c[0] + 0.7152 * $c[1] + 0.0722 * $c[2];
}

/**
 * QR presentation is configurable, but scannability is enforced: dark modules on a
 * light background, contrast of at least 7:1, and a quiet zone of at least 4 modules.
 * @return array<string,mixed>
 */
function donations_qr_presentation(array $q): array
{
    $hex = static fn($v, string $d) => (is_string($v) && preg_match('/^#[0-9A-Fa-f]{6}$/', $v)) ? strtoupper($v) : $d;
    $dark = $hex($q['dark'] ?? null, '#000000');
    $light = $hex($q['light'] ?? null, '#FFFFFF');
    $ld = hex_luminance($dark);
    $ll = hex_luminance($light);
    $ratio = ($ll + 0.05) / ($ld + 0.05);
    $adjusted = false;
    if ($ld >= $ll || $ratio < 7) {
        [$dark, $light, $adjusted] = ['#000000', '#FFFFFF', true];
    }
    $size = is_int($q['size'] ?? null) ? $q['size'] : 280;
    $margin = is_int($q['margin'] ?? null) ? $q['margin'] : 4;
    $caption = is_string($q['caption'] ?? null) ? mb_substr(trim($q['caption']), 0, 120) : 'Scan with any UPI app';
    return [
        'size' => max(200, min($size, 480)),
        'margin' => max(4, min($margin, 10)),
        'ecc' => in_array($q['ecc'] ?? null, ['L', 'M', 'Q', 'H'], true) ? $q['ecc'] : 'M',
        'dark' => $dark,
        'light' => $light,
        'frame' => in_array($q['frame'] ?? null, ['card', 'plain'], true) ? $q['frame'] : 'card',
        'caption' => $caption,
        'show_vpa' => ($q['show_vpa'] ?? true) !== false,
        'contrast_adjusted' => $adjusted,
    ];
}

/** @return array<string,mixed> validated donation settings */
function donations_config(): array
{
    static $cfg = null;
    if ($cfg !== null) {
        return $cfg;
    }
    $c = twa_config('donations');
    $upi = is_array($c['upi'] ?? null) ? $c['upi'] : [];
    $vpa = (string)($upi['vpa'] ?? '');
    if (!preg_match(UPI_VPA_RE, $vpa)) {
        throw new ApiError(503, 'not_configured', 'The UPI recipient is not configured.');
    }
    $name = trim((string)($upi['payee_name'] ?? ''));
    if ($name === '' || mb_strlen($name) > 60 || !preg_match("/^[\\p{L}\\p{N} .&'()\\/-]+$/u", $name)) {
        throw new ApiError(503, 'not_configured', 'The UPI payee name is missing or invalid.');
    }
    $extra = [];
    foreach ((array)($upi['extra_params'] ?? []) as $k => $val) {
        if (in_array($k, UPI_EXTRA_PARAMS, true) && is_string($val) && preg_match('/^[A-Za-z0-9._-]{1,40}$/', $val)) {
            $extra[$k] = $val;
        }
    }
    $min = is_int($c['min_paise'] ?? null) ? $c['min_paise'] : 10000;
    $max = is_int($c['max_paise'] ?? null) ? $c['max_paise'] : 10000000;
    $min = max(100, $min);
    $max = min(50000000, $max);
    if ($min >= $max) {
        throw new ApiError(503, 'not_configured', 'Donation limits are invalid (min_paise must be below max_paise).');
    }
    $presets = [];
    foreach (array_slice((array)($c['presets'] ?? []), 0, 8) as $p) {
        if (is_array($p) && is_int($p['amount_paise'] ?? null) && $p['amount_paise'] > 0) {
            $presets[] = [
                'amount_paise' => $p['amount_paise'],
                'label' => is_string($p['label'] ?? null) ? mb_substr(trim($p['label']), 0, 80) : '',
                'upi_eligible' => $p['amount_paise'] >= $min && $p['amount_paise'] <= $max,
            ];
        }
    }
    $notePrefix = is_string($upi['note_prefix'] ?? null) ? mb_substr(trim($upi['note_prefix']), 0, 30) : 'TWA Chennai donation';
    $sources = [];
    foreach ((array)($c['event_sources'] ?? []) as $sourceName => $s) {
        if (is_string($sourceName) && preg_match('/^[a-z0-9_-]{2,32}$/', $sourceName) && is_array($s) && strlen((string)($s['secret'] ?? '')) >= 32) {
            $sources[$sourceName] = (string)$s['secret'];
        }
    }
    return $cfg = [
        'upi' => [
            'vpa' => $vpa, // preserved exactly as configured
            'payee_name' => $name,
            'include_reference' => ($upi['include_reference'] ?? true) !== false,
            'note_prefix' => $notePrefix,
            'extra_params' => $extra,
        ],
        'campaign_label' => is_string($c['campaign_label'] ?? null) ? mb_substr(trim($c['campaign_label']), 0, 80) : '',
        'min_paise' => $min,
        'max_paise' => $max,
        'presets' => $presets,
        'qr' => donations_qr_presentation(is_array($c['qr'] ?? null) ? $c['qr'] : []),
        'admin_tokens' => is_array($c['admin_tokens'] ?? null) ? $c['admin_tokens'] : [],
        'event_sources' => $sources,
        'receipt_prefix' => is_string($c['receipt_prefix'] ?? null) && preg_match('#^[A-Z0-9/_-]{1,20}$#', $c['receipt_prefix']) ? $c['receipt_prefix'] : 'TWA/UPI/',
        'intents_per_ip_15min' => max(5, min((int)($c['intents_per_ip_15min'] ?? 30), 500)),
    ];
}

/* ───────────────────────────── UPI URI ───────────────────────────── */

function inr_display(int $paise): string
{
    $rupees = (string)intdiv($paise, 100);
    $last3 = substr($rupees, -3);
    $rest = substr($rupees, 0, -3);
    $grouped = $rest !== '' ? preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', $rest) . ',' . $last3 : $last3;
    $p = $paise % 100;
    return '₹' . $grouped . ($p ? '.' . str_pad((string)$p, 2, '0', STR_PAD_LEFT) : '');
}

function upi_amount(int $paise): string
{
    return intdiv($paise, 100) . '.' . str_pad((string)($paise % 100), 2, '0', STR_PAD_LEFT);
}

/** RFC 3986 encoding, keeping "@" literal so the VPA reads exactly as configured in every UPI app. */
function upi_encode(string $v): string
{
    return str_replace('%40', '@', rawurlencode($v));
}

/** Build the NPCI UPI deep link used for BOTH the QR and the mobile app button. */
function upi_uri(array $cfg, int $paise, string $reference): string
{
    $params = ['pa' => $cfg['upi']['vpa'], 'pn' => $cfg['upi']['payee_name']];
    foreach ($cfg['upi']['extra_params'] as $k => $val) {
        $params[$k] = $val;
    }
    if ($cfg['upi']['include_reference']) {
        $params['tr'] = $reference;
    }
    $params['tn'] = trim($cfg['upi']['note_prefix'] . ' ' . $reference);
    $params['am'] = upi_amount($paise);
    $params['cu'] = 'INR';
    $pairs = [];
    foreach ($params as $k => $val) {
        $pairs[] = $k . '=' . upi_encode((string)$val);
    }
    return 'upi://pay?' . implode('&', $pairs);
}

/** @param mixed $v */
function donations_validate_amount($v, array $cfg): int
{
    if (!is_int($v)) {
        throw new ApiError(422, 'invalid_amount', 'amount_paise must be a whole number of paise, e.g. 850000 for ₹8,500.', ['field' => 'amount_paise']);
    }
    if ($v < $cfg['min_paise']) {
        throw new ApiError(422, 'amount_below_minimum', 'The minimum UPI donation is ' . inr_display($cfg['min_paise']) . '.', ['field' => 'amount_paise', 'min_paise' => $cfg['min_paise']]);
    }
    if ($v > $cfg['max_paise']) {
        throw new ApiError(422, 'amount_above_limit', 'UPI donations here are limited to ' . inr_display($cfg['max_paise']) . ' per payment. Please use bank transfer for larger gifts.', ['field' => 'amount_paise', 'max_paise' => $cfg['max_paise']]);
    }
    return $v;
}

/* ───────────────────────────── Intents ───────────────────────────── */

/** @return array<string,mixed> */
function donations_public_config(): array
{
    $cfg = donations_config();
    return [
        'enabled' => true,
        'currency' => 'INR',
        'campaign_label' => $cfg['campaign_label'],
        'presets' => $cfg['presets'],
        'min_paise' => $cfg['min_paise'],
        'max_paise' => $cfg['max_paise'],
        'payee' => ['vpa' => $cfg['upi']['vpa'], 'name' => $cfg['upi']['payee_name']],
        'qr' => $cfg['qr'],
        'verification' => 'Direct UPI payments are confirmed after TWA reconciles them with the bank. Receipts follow verification.',
    ];
}

/** @return array<string,mixed> */
function donation_intent_view(array $row): array
{
    $receipt = null;
    if ($row['verification'] === 'verified') {
        $st = db()->prepare('SELECT receipt_no, issued_at FROM receipts WHERE intent_id = ?');
        $st->execute([$row['id']]);
        $receipt = $st->fetch() ?: null;
    }
    return [
        'intent_id' => $row['public_id'],
        'reference' => $row['reference'],
        'status' => $row['status'],
        'verification' => $row['verification'],
        'amount_paise' => (int)$row['amount_paise'],
        'amount_display' => inr_display((int)$row['amount_paise']),
        'currency' => $row['currency'],
        'payee' => ['vpa' => $row['payee_vpa'], 'name' => $row['payee_name']],
        'campaign_label' => $row['campaign_label'],
        'upi_uri' => $row['upi_uri'],
        'channel' => $row['channel'],
        'created_at' => $row['created_at'],
        'claimed_at' => $row['claimed_at'],
        'verified_at' => $row['verified_at'],
        'receipt' => $receipt,
    ];
}

/** @param array<string,mixed> $body */
function donations_create_intent(array $body): array
{
    $cfg = donations_config();
    foreach (array_keys($body) as $k) {
        if (!in_array($k, ['amount_paise', 'source'], true)) {
            throw new ApiError(422, 'validation_failed', "Unknown field \"$k\". Send amount_paise and optionally source.");
        }
    }
    $paise = donations_validate_amount($body['amount_paise'] ?? null, $cfg);
    $source = in_array($body['source'] ?? null, ['preset', 'custom'], true) ? $body['source'] : 'custom';
    $ipHash = hash('sha256', 'twa-donations|' . client_ip());
    rate_limit('intent:' . $ipHash, $cfg['intents_per_ip_15min'], 900);

    for ($attempt = 0; $attempt < 3; $attempt++) {
        $reference = 'TWA' . random_code(12);
        $publicId = 'di_' . random_id(12);
        $secret = 'cs_' . random_id(24);
        $uri = upi_uri($cfg, $paise, $reference);
        $now = now_iso();
        try {
            db()->prepare('INSERT INTO donation_intents (public_id, client_secret_hash, reference, amount_paise, currency, payee_vpa, payee_name, campaign_label, upi_uri, channel, status, verification, ip_hash, created_at, updated_at) VALUES (?, ?, ?, ?, \'INR\', ?, ?, ?, ?, \'upi_direct\', \'created\', \'unverified\', ?, ?, ?)')
                ->execute([$publicId, hash('sha256', $secret), $reference, $paise, $cfg['upi']['vpa'], $cfg['upi']['payee_name'], $cfg['campaign_label'], $uri, $ipHash, $now, $now]);
        } catch (PDOException $e) {
            if (stripos($e->getMessage(), 'UNIQUE') !== false) {
                continue;
            }
            throw $e;
        }
        $row = donations_find_intent($publicId);
        audit('donations', 'public', 'intent.create', $reference, ['amount_paise' => $paise, 'source' => $source]);
        return donation_intent_view($row) + ['client_secret' => $secret, 'qr' => $cfg['qr']];
    }
    throw new ApiError(500, 'internal_error', 'Could not create a donation reference. Please try again.');
}

/** @return array<string,mixed>|null */
function donations_find_intent(string $publicId): ?array
{
    $st = db()->prepare('SELECT * FROM donation_intents WHERE public_id = ?');
    $st->execute([$publicId]);
    return $st->fetch() ?: null;
}

/** @return array<string,mixed> */
function donations_intent_for_client(string $publicId, ?string $secret): array
{
    $row = preg_match('/^di_[A-Za-z0-9_-]{8,40}$/', $publicId) ? donations_find_intent($publicId) : null;
    if ($row === null || $secret === null || !hash_equals((string)$row['client_secret_hash'], hash('sha256', $secret))) {
        throw new ApiError(404, 'not_found', 'Donation not found.');
    }
    return $row;
}

/**
 * The donor says they paid and shares the UPI transaction reference (UTR).
 * This is a claim only: it never marks the donation paid.
 * @param array<string,mixed> $body
 */
function donations_claim(string $publicId, array $body): array
{
    $secret = header_value('X-Client-Secret') ?? (is_string($body['client_secret'] ?? null) ? $body['client_secret'] : null);
    $row = donations_intent_for_client($publicId, $secret);
    $utr = $body['utr'] ?? null;
    if (!is_string($utr) || !preg_match('/^\d{12}$/', $utr)) {
        throw new ApiError(422, 'invalid_utr', 'Enter the 12-digit UPI transaction reference (UTR) shown in your UPI app.', ['field' => 'utr']);
    }
    rate_limit('claim:' . $publicId, 10, 3600);
    return tx(function (PDO $pdo) use ($row, $utr, $publicId) {
        $fresh = donations_find_intent($publicId);
        if ($fresh['verification'] !== 'verified') {
            $now = now_iso();
            $pdo->prepare("UPDATE donation_intents SET status = 'claimed', claimed_utr = ?, claimed_at = ?, updated_at = ? WHERE id = ?")
                ->execute([$utr, $now, $now, $row['id']]);
            audit('donations', 'donor', 'intent.claim', $row['reference'], ['utr_last4' => substr($utr, -4)]);
        }
        return donation_intent_view(donations_find_intent($publicId)) + [
            'message' => 'Thank you. Your payment is recorded as unverified until TWA matches it with the bank credit. Your receipt follows verification.',
        ];
    });
}

/* ───────────────────────────── Verification ───────────────────────────── */

function india_fy(string $iso): string
{
    $y = (int)substr($iso, 0, 4);
    $m = (int)substr($iso, 5, 2);
    $start = $m >= 4 ? $y : $y - 1;
    return $start . '-' . str_pad((string)(($start + 1) % 100), 2, '0', STR_PAD_LEFT);
}

function donations_issue_receipt(PDO $pdo, array $intent, string $now): string
{
    $st = $pdo->prepare('SELECT receipt_no FROM receipts WHERE intent_id = ?');
    $st->execute([$intent['id']]);
    $existing = $st->fetchColumn();
    if ($existing !== false) {
        return (string)$existing;
    }
    $prefix = donations_config()['receipt_prefix'] . india_fy($now) . '/';
    $st = $pdo->prepare('SELECT COUNT(*) FROM receipts WHERE receipt_no LIKE ?');
    $st->execute([$prefix . '%']);
    $no = $prefix . str_pad((string)((int)$st->fetchColumn() + 1), 6, '0', STR_PAD_LEFT);
    $pdo->prepare('INSERT INTO receipts (receipt_no, intent_id, amount_paise, issued_at) VALUES (?, ?, ?, ?)')
        ->execute([$no, $intent['id'], $intent['amount_paise'], $now]);
    return $no;
}

/**
 * Apply one normalised payment event, exactly once.
 *
 * @param array{source:string,event_id:string,type:string,reference:?string,transaction_id:?string,utr:?string,amount_paise:?int,currency:string,payee_vpa:?string} $e
 * @return array<string,mixed>
 */
function donations_apply_event(array $e): array
{
    $payloadHash = hash('sha256', canonical_json($e));
    return tx(function (PDO $pdo) use ($e, $payloadHash) {
        $st = $pdo->prepare('SELECT * FROM payment_events WHERE source = ? AND event_id = ?');
        $st->execute([$e['source'], $e['event_id']]);
        $prev = $st->fetch();
        if ($prev) {
            if (!hash_equals((string)$prev['payload_hash'], $payloadHash)) {
                throw new ApiError(409, 'event_conflict', 'This event_id was already received with different contents.');
            }
            $intent = $prev['intent_id'] ? $pdo->query('SELECT * FROM donation_intents WHERE id = ' . (int)$prev['intent_id'])->fetch() : null;
            return ['duplicate' => true, 'outcome' => $prev['outcome'], 'intent' => $intent ? donation_intent_view($intent) : null];
        }

        $intent = null;
        if ($e['reference'] !== null) {
            $st = $pdo->prepare('SELECT * FROM donation_intents WHERE reference = ?');
            $st->execute([$e['reference']]);
            $intent = $st->fetch() ?: null;
        } elseif ($e['utr'] !== null) {
            $st = $pdo->prepare("SELECT * FROM donation_intents WHERE claimed_utr = ? AND verification = 'unverified'");
            $st->execute([$e['utr']]);
            $rows = $st->fetchAll();
            $intent = count($rows) === 1 ? $rows[0] : null;
        }

        $now = now_iso();
        if ($intent === null) {
            $outcome = 'unmatched';
        } elseif ($e['currency'] !== 'INR') {
            $outcome = 'rejected_currency';
        } elseif ($e['amount_paise'] !== null && $e['amount_paise'] !== (int)$intent['amount_paise']) {
            $outcome = 'rejected_amount_mismatch';
        } elseif ($e['payee_vpa'] !== null && strcasecmp($e['payee_vpa'], (string)$intent['payee_vpa']) !== 0) {
            $outcome = 'rejected_payee_mismatch';
        } elseif ($e['type'] === 'payment.verified') {
            if ($intent['verification'] === 'verified') {
                $outcome = $intent['verified_txn_id'] === $e['transaction_id'] ? 'ignored_already_verified' : 'flagged_second_payment';
            } else {
                $st = $pdo->prepare('SELECT 1 FROM donation_intents WHERE verified_txn_id = ? AND id != ?');
                $st->execute([$e['transaction_id'], $intent['id']]);
                if ($st->fetchColumn() !== false) {
                    $outcome = 'rejected_transaction_reused';
                } else {
                    $pdo->prepare("UPDATE donation_intents SET status = 'verified', verification = 'verified', verified_at = ?, verified_txn_id = ?, verified_utr = ?, verified_source = ?, updated_at = ? WHERE id = ?")
                        ->execute([$now, $e['transaction_id'], $e['utr'], $e['source'], $now, $intent['id']]);
                    donations_issue_receipt($pdo, $intent, $now);
                    $outcome = 'verified';
                }
            }
        } elseif ($intent['verification'] === 'verified') {
            $outcome = 'ignored_after_verification';
        } elseif ($e['type'] === 'payment.pending') {
            if (in_array($intent['status'], ['created', 'claimed'], true)) {
                $pdo->prepare("UPDATE donation_intents SET status = 'pending', updated_at = ? WHERE id = ?")->execute([$now, $intent['id']]);
                $outcome = 'applied_pending';
            } else {
                $outcome = 'ignored_stale';
            }
        } else { // payment.failed | payment.cancelled
            if (in_array($intent['status'], ['created', 'claimed', 'pending'], true)) {
                $newStatus = $e['type'] === 'payment.failed' ? 'failed' : 'cancelled';
                $pdo->prepare('UPDATE donation_intents SET status = ?, updated_at = ? WHERE id = ?')->execute([$newStatus, $now, $intent['id']]);
                $outcome = 'applied_' . $newStatus;
            } else {
                $outcome = 'ignored_stale';
            }
        }

        $pdo->prepare('INSERT INTO payment_events (source, event_id, event_type, intent_id, reference, transaction_id, amount_paise, payload_hash, outcome, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$e['source'], $e['event_id'], $e['type'], $intent['id'] ?? null, $e['reference'], $e['transaction_id'], $e['amount_paise'], $payloadHash, $outcome, $now]);
        audit('donations', 'source:' . $e['source'], 'payment.event', $intent['reference'] ?? $e['reference'], ['type' => $e['type'], 'outcome' => $outcome, 'event_id' => $e['event_id']]);

        $fresh = $intent ? $pdo->query('SELECT * FROM donation_intents WHERE id = ' . (int)$intent['id'])->fetch() : null;
        return ['duplicate' => false, 'outcome' => $outcome, 'intent' => $fresh ? donation_intent_view($fresh) : null];
    });
}

/**
 * @param array<string,mixed> $in
 * @return array{source:string,event_id:string,type:string,reference:?string,transaction_id:?string,utr:?string,amount_paise:?int,currency:string,payee_vpa:?string}
 */
function donations_normalise_event(array $in, string $source): array
{
    $fields = [];
    $str = static function (string $k, string $re, bool $required) use ($in, &$fields): ?string {
        $v = $in[$k] ?? null;
        if ($v === null) {
            if ($required) {
                $fields[] = ['path' => $k, 'message' => 'Required.'];
            }
            return null;
        }
        if (!is_string($v) || !preg_match($re, $v)) {
            $fields[] = ['path' => $k, 'message' => 'Invalid format.'];
            return null;
        }
        return $v;
    };
    $type = $in['type'] ?? null;
    if (!in_array($type, DONATION_EVENT_TYPES, true)) {
        $fields[] = ['path' => 'type', 'message' => 'Must be one of: ' . implode(', ', DONATION_EVENT_TYPES) . '.'];
    }
    $isMoney = in_array($type, ['payment.verified', 'payment.pending'], true);
    $e = [
        'source' => $source,
        'event_id' => (string)$str('event_id', '/^[A-Za-z0-9._:-]{3,128}$/', true),
        'type' => (string)$type,
        'reference' => $str('reference', DONATION_REFERENCE_RE, false),
        'transaction_id' => $str('transaction_id', '/^[A-Za-z0-9._:-]{3,64}$/', $type === 'payment.verified'),
        'utr' => $str('utr', '/^\d{12}$/', false),
        'amount_paise' => null,
        'currency' => 'INR',
        'payee_vpa' => $str('payee_vpa', UPI_VPA_RE, false),
    ];
    if (array_key_exists('amount_paise', $in) || $isMoney) {
        if (!is_int($in['amount_paise'] ?? null) || $in['amount_paise'] <= 0) {
            $fields[] = ['path' => 'amount_paise', 'message' => 'Required positive integer (paise).'];
        } else {
            $e['amount_paise'] = $in['amount_paise'];
        }
    }
    if (isset($in['currency'])) {
        $e['currency'] = is_string($in['currency']) ? strtoupper($in['currency']) : '';
    }
    if ($e['reference'] === null && $e['utr'] === null) {
        $fields[] = ['path' => 'reference', 'message' => 'Send the donation reference (tr) or the UTR.'];
    }
    if ($fields) {
        throw new ApiError(422, 'validation_failed', 'Payment event is invalid.', ['fields' => $fields]);
    }
    return $e;
}

/**
 * HMAC-signed payment events from a configured source (bank/provider callback or a
 * reconciliation job). Signature: hex HMAC-SHA256 of "<timestamp>.<raw body>".
 */
function donations_receive_signed_event(): array
{
    $cfg = donations_config();
    $source = (string)header_value('X-TWA-Event-Source');
    $secret = $cfg['event_sources'][$source] ?? null;
    if ($secret === null) {
        throw new ApiError(401, 'unknown_source', 'Unknown or unconfigured event source.');
    }
    $ts = (string)header_value('X-TWA-Timestamp');
    if (!preg_match('/^\d{10}$/', $ts) || abs(time() - (int)$ts) > 300) {
        throw new ApiError(401, 'stale_signature', 'X-TWA-Timestamp is missing or more than 5 minutes old.');
    }
    $given = (string)header_value('X-TWA-Signature');
    $raw = raw_body(65536);
    $expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $raw, $secret);
    if (!hash_equals($expected, $given)) {
        throw new ApiError(401, 'invalid_signature', 'Signature does not match.');
    }
    $body = json_body(65536);
    return donations_apply_event(donations_normalise_event($body, $source));
}

/** @return array{actor_id:string} */
function donations_auth_admin(): array
{
    if (site_config()['require_https'] && !is_https()) {
        throw new ApiError(403, 'https_required', 'Use https:// for staff requests.');
    }
    $cred = match_token(bearer_token(), donations_config()['admin_tokens']);
    if ($cred === null || empty($cred['actor'])) {
        throw new ApiError(401, 'unauthorized', 'Send a valid donations staff token as "Authorization: Bearer <token>".');
    }
    return ['actor_id' => (string)$cred['actor']];
}

/**
 * Staff import of bank-statement credits (e.g. the IOB merchant statement for the UPI ID).
 * Each credit is matched by the TWA reference (from tr or the remark) or by a donor-claimed UTR,
 * and verified only if the amount matches exactly. Re-importing the same lines is a no-op.
 * @param array<string,mixed> $body
 */
function donations_reconcile(array $actor, array $body): array
{
    $entries = $body['entries'] ?? null;
    if (!is_array($entries) || !is_list($entries) || count($entries) < 1 || count($entries) > 500) {
        throw new ApiError(422, 'validation_failed', 'entries must be an array of 1–500 statement lines.');
    }
    $label = is_string($body['statement_ref'] ?? null) ? mb_substr($body['statement_ref'], 0, 80) : null;
    $results = [];
    foreach ($entries as $i => $line) {
        try {
            if (!is_array($line)) {
                throw new ApiError(422, 'validation_failed', 'Each entry must be an object.');
            }
            $reference = $line['reference'] ?? null;
            if ($reference === null && is_string($line['remark'] ?? null) && preg_match('/TWA[0-9A-Z]{12}/', strtoupper($line['remark']), $m)) {
                $reference = $m[0];
            }
            $utr = $line['utr'] ?? null;
            $event = donations_normalise_event([
                'event_id' => is_string($utr) ? 'utr:' . $utr : null,
                'type' => 'payment.verified',
                'reference' => $reference,
                'transaction_id' => $utr,
                'utr' => $utr,
                'amount_paise' => $line['amount_paise'] ?? null,
                'currency' => $line['currency'] ?? 'INR',
                'payee_vpa' => $line['payee_vpa'] ?? null,
            ], 'statement');
            if ($event['utr'] === null) {
                throw new ApiError(422, 'validation_failed', 'utr is required for statement lines.');
            }
            $r = donations_apply_event($event);
            $results[] = ['index' => $i, 'utr' => $event['utr'], 'outcome' => $r['outcome'], 'duplicate' => $r['duplicate'], 'reference' => $r['intent']['reference'] ?? null];
        } catch (ApiError $e) {
            $results[] = ['index' => $i, 'outcome' => 'invalid', 'error' => $e->getMessage()] + ($e->details ? ['details' => $e->details] : []);
        }
    }
    audit('donations', $actor['actor_id'], 'payments.reconcile', $label, ['lines' => count($entries)]);
    return ['statement_ref' => $label, 'results' => $results];
}

/** @return list<array<string,mixed>> */
function donations_admin_list(?string $status): array
{
    $sql = 'SELECT * FROM donation_intents';
    $args = [];
    if ($status !== null) {
        if (!in_array($status, ['created', 'claimed', 'pending', 'verified', 'failed', 'cancelled'], true)) {
            throw new ApiError(422, 'validation_failed', 'Unknown status filter.');
        }
        $sql .= ' WHERE status = ?';
        $args[] = $status;
    }
    $st = db()->prepare($sql . ' ORDER BY id DESC LIMIT 500');
    $st->execute($args);
    return array_map(static fn($r) => donation_intent_view($r) + ['claimed_utr' => $r['claimed_utr'], 'verified_utr' => $r['verified_utr'], 'verified_source' => $r['verified_source']], $st->fetchAll());
}
