# UPI donations: QR code and "Pay ₹X with a UPI app"

For TWA staff and the site administrator who configure, verify and reconcile UPI gifts made
on the Donate page.

## How it works for donors

1. The donor picks a preset or types a whole-rupee amount, then taps **Confirm ₹X**.
2. The server checks the amount and builds **one** UPI payment link for this gift:

   ```
   upi://pay?pa=PPQR01.REORGO@iob&pn=THALASSEMIA%20WELFARE%20ASSOCIATION&tr=TWA…&tn=TWA%20Chennai%20donation%20TWA…&am=8500.00&cu=INR
   ```

   That same link becomes both the QR code and the mobile button, so they can never
   show different recipients or amounts. Before showing either, the page re-checks that the
   link pays the configured UPI ID, in INR, exactly the amount the donor confirmed; any other
   link is refused. Changing the amount withdraws the QR and asks for confirmation again.
3. **Phones:** the main action is **Pay ₹X with a UPI app**, which opens the UPI app
   chooser.
   - If no app opens within a few seconds, the page suggests scanning the QR, saving it,
     copying the UPI ID, or using bank transfer.
   - iPhones get specific guidance, because iOS handling of `upi://` links varies by app.
   - The QR stays one tap away.
4. **Computers:** the QR is shown with three short steps, the UPI ID and the amount.
5. Optionally, the donor can enter the 12-digit UTR from their app. This is recorded as
   **unverified**. It never marks the gift paid.
6. The existing pledge form, bank-transfer details and Razorpay link (if configured) are
   unchanged and remain the fallback.

Each gift gets a reference like `TWA4X7K2M9QRTB8` (in `tr` and the note), which staff
use to match bank credits.

## Settings (protected deployment config)

The settings live in `twa-private/donations.php`, **outside the web root**, next to
`public_html`. The live site creates the file on first use (see `DEPLOYMENT.md`). The template is `deploy/twa-private.example/donations.php`. Only people
with server or File Manager access can change them. The Journal connector cannot read
this file, and Journal tokens are rejected by every donation endpoint.

| Setting | Value at launch | Notes |
|---|---|---|
| `upi.vpa` | `PPQR01.REORGO@iob` | Approved TWA Chennai UPI ID, kept exactly as issued. Used for both QR and button. |
| `upi.payee_name` | `THALASSEMIA WELFARE ASSOCIATION` | Must match the name registered with IOB for this UPI ID. Check it against TWA's official IOB QR. |
| `upi.include_reference` | `true` | Adds `tr=` for matching. Set `false` only if a real-device test shows an app rejecting it. |
| `upi.extra_params` | `[]` | If TWA's official IOB QR contains `mc`, `mode`, `orgid`, `purpose`, `mid`, `msid` or `mtid`, copy those values here exactly. |
| `campaign_label` | `Lifelong thalassemia care` | Shown on the payment panel. |
| `presets` | ₹2,500 / ₹8,500 / ₹25,500 / ₹1,02,000 | In paise. Presets above `max_paise` point donors to bank transfer. |
| `min_paise` / `max_paise` | ₹100 / ₹1,00,000 | ₹1,00,000 is the usual UPI per-payment limit. The server caps `max_paise` at ₹5,00,000. |
| `qr.*` | 280 px, margin 4, ECC M, black on white, card frame | The quiet zone (margin) is never below 4 modules. Colours fall back to black on white unless contrast is at least 7:1. |
| `admin_tokens` | one staff token digest | For statement import and the donations list. |
| `event_sources` | empty | Add one only when a trusted signed source exists (see below). |
| `receipt_prefix` | `TWA/UPI/` | Receipt numbers look like `TWA/UPI/2026-27/000001`. |
| `intents_per_ip_15min` | 30 | Rate limit on confirmations. |

Amounts are always whole paise (`850000` = ₹8,500). Anything else returns `422`
(`invalid_amount`, `amount_below_minimum` or `amount_above_limit`).

## When is a gift "paid"?

Direct UPI to a bank UPI ID has no provider callback. **A gift becomes `verified` only
when the server matches a trusted record of the credit**, with the same reference (or a
donor-claimed UTR), the exact amount, the same payee and INR. Only then is a receipt
number issued, once per gift.

| Status | Meaning |
|---|---|
| `created` | QR shown; nothing known about payment. |
| `claimed` | Donor entered a UTR; **unverified**. |
| `pending` | A trusted source reports the payment in progress. |
| `failed` / `cancelled` | A trusted source reports it did not complete. |
| `verified` | Matched to a trusted credit. Receipt number issued. |

There are two ways to verify.

### A. Bank statement import (available now)

Download the IOB statement for the UPI ID, then post the credit lines with a staff token:

```bash
curl -s -X POST https://twachennai.org/api/v1/payments/reconcile \
  -H "Authorization: Bearer $TWA_STAFF_TOKEN" -H 'Content-Type: application/json' \
  --data '{"statement_ref":"IOB 2026-12-14","entries":[
    {"utr":"412345678901","amount_paise":850000,"remark":"UPI/TWA4X7K2M9QRTB8/..."},
    {"utr":"498765432101","amount_paise":300000}
  ]}'
```

Each line is matched by a `TWA…` reference found in `reference` or `remark`, or else by
a single gift whose donor claimed that UTR. Re-importing the same lines changes nothing
(`duplicate: true`). The response gives an outcome per line (see the table below).

To list gifts and their receipts:

```bash
curl -s "https://twachennai.org/api/v1/donations/admin/intents?status=verified" \
  -H "Authorization: Bearer $TWA_STAFF_TOKEN"
```

### B. Signed payment events (when a trusted source exists)

A bank or provider webhook relay, or TWA's own reconciliation job, can post events to
`POST /api/v1/payments/events`. Add the source with a random secret of 32+ characters
(`node scripts/twa-secrets.mjs secret`) under `event_sources`, then sign each request:

```
X-TWA-Event-Source: iob
X-TWA-Timestamp: 1765700000                     (unix seconds; rejected if more than 5 minutes off)
X-TWA-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
Content-Type: application/json

{"event_id":"iob-7781","type":"payment.verified","reference":"TWA4X7K2M9QRTB8",
 "transaction_id":"412345678901","utr":"412345678901","amount_paise":850000,
 "currency":"INR","payee_vpa":"PPQR01.REORGO@iob"}
```

The event types are `payment.verified`, `payment.pending`, `payment.failed` and
`payment.cancelled`. `transaction_id` is required for `verified`. `amount_paise` is
required for `verified` and `pending`.

### Outcomes (both paths)

| Outcome | Effect |
|---|---|
| `verified` | Marked paid, receipt issued. |
| `rejected_amount_mismatch`, `rejected_payee_mismatch`, `rejected_currency` | No change. Investigate. |
| `rejected_transaction_reused` | That transaction already verified another gift. No change. |
| `flagged_second_payment` | A second, different credit for an already-verified gift. No second receipt; refund or reassign it manually. |
| `ignored_already_verified`, `ignored_after_verification` | Later events cannot undo a verification. |
| `applied_pending`, `applied_failed`, `applied_cancelled` | Status updated. Nothing marked paid. |
| `ignored_stale` | The event arrived out of order and was ignored. |
| `unmatched` | No gift found. Recorded for follow-up. |

Each `(source, event_id)` is processed once. Repeats return the original outcome with
`duplicate: true`. The same `event_id` with different contents returns
`409 event_conflict`.

## Not automated (yet)

- **80G receipts.** The system issues the receipt *number* on verification. The receipt
  document and email still follow TWA's current process, using the pledge-form details.
- **Refunds and corrections** for flagged payments are handled manually.
- **The Razorpay hosted page**, if configured, keeps its own Razorpay confirmation flow.

## Testing

- `npm run test:api` covers presets and custom amounts, QR decoding, invalid amounts,
  claims, signed events (pending, cancelled, mismatches, verified, duplicate, conflict,
  bad and stale signatures), transaction reuse, second payments and statement import.
  It runs against a throwaway database with mock secrets only.
- `npm run test:ui` covers the Donate page in a real browser on desktop, Android and
  iPhone viewports. It decodes the QR from a screenshot and checks the app button's link
  and the fallbacks, and that a link naming another recipient, amount or currency is refused.
- `npm run test:e2e` does the same against the real PHP API. It checks that the decoded
  QR and the Android button link equal the intent stored on the server, then verifies the
  gift through a mock statement import.

**Before launch, on real phones:** scan the QR and tap **Pay ₹X with a UPI app** on at
least one Android and one iPhone with two different UPI apps. Confirm that each shows
**PPQR01.REORGO@iob**, the expected payee name and the selected amount, prefilled. Stop at
the PIN screen, or make one small real payment and reconcile it through path A.
