<?php
/**
 * TWA private settings — UPI donations (protected deployment configuration).
 *
 * Only authorised TWA staff with server/File Manager access edit this file.
 * The same recipient and validated amount feed BOTH the QR code and the mobile
 * "Pay ₹X with a UPI app" button (one server-built upi://pay link per donation).
 */
return [
    'upi' => [
        // Approved TWA Chennai UPI ID. Keep exactly as issued by the bank.
        'vpa' => 'PPQR01.REORGO@iob',
        // Payee name shown in UPI apps. Match the name on TWA's official IOB QR / account.
        'payee_name' => 'THALASSEMIA WELFARE ASSOCIATION',
        // Adds tr=<TWA reference> so the credit can be matched on the bank statement.
        // Set false only if real-device tests show an app rejecting the reference.
        'include_reference' => true,
        'note_prefix' => 'TWA Chennai donation',
        // Optional merchant parameters copied from TWA's official IOB QR (decode it once):
        // allowed keys: mc, mode, orgid, purpose, mid, msid, mtid. Leave empty if unsure.
        'extra_params' => [],
    ],
    'campaign_label' => 'Lifelong thalassemia care',
    'presets' => [
        ['amount_paise' => 250000,   'label' => 'One month of medicines for one patient'],
        ['amount_paise' => 850000,   'label' => 'Full monthly care for one patient'],
        ['amount_paise' => 2550000,  'label' => 'Full monthly care for three patients'],
        ['amount_paise' => 10200000, 'label' => 'One year of care for one patient'],
    ],
    'min_paise' => 10000,      // ₹100
    'max_paise' => 10000000,   // ₹1,00,000 per UPI payment (typical UPI limit; larger gifts → bank transfer)
    'qr' => [
        'size' => 280,          // px, 200–480
        'margin' => 4,          // quiet zone in modules; never below 4
        'ecc' => 'M',           // L | M | Q | H
        'dark' => '#000000',    // must be darker than 'light' with ≥ 7:1 contrast, else black/white is used
        'light' => '#FFFFFF',
        'frame' => 'card',      // card | plain
        'caption' => 'Scan with any UPI app',
        'show_vpa' => true,
    ],
    // Staff who may import bank-statement credits and list donations.
    //   node scripts/twa-secrets.mjs token staff accounts
    'admin_tokens' => [
        ['actor' => 'staff:accounts', 'sha256' => 'REPLACE_WITH_DIGEST'],
    ],
    // HMAC secrets for signed payment events (bank/provider callbacks or a reconciliation job).
    // Leave empty until a trusted event source exists.
    'event_sources' => [
        // 'iob' => ['secret' => 'REPLACE_WITH_64_HEX_CHARS'],
    ],
    'receipt_prefix' => 'TWA/UPI/',
    'intents_per_ip_15min' => 30,
];
