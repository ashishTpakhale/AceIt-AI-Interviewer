# Deploy AceIt

Use Node.js 24 and a MongoDB replica set or sharded cluster that supports multi-document transactions. The API checks database connectivity, topology, and indexes before listening.

## Build and run

1. Run `npm ci` and `npm run build` in `client`. Serve its `dist` directory with SPA fallback to `index.html` for browser routes.
2. Run `npm ci --omit=dev` and `npm start` in `server`. For development, use `npm run dev` in each directory. The development frontend and API default to ports 5173 and 8000.
3. Terminate HTTPS at the edge and forward `/api/*` to Express. Keep the Express port private. Preserve the browser `Origin` and forward the webhook body as received.
4. Use `GET /healthz` for liveness and `GET /readyz` for readiness. Allow 45 seconds for graceful termination after SIGTERM.
5. Configure edge body, connection, and rate limits in addition to the process-local limits. PDF uploads are capped at 5 MB and held briefly in memory. Resume extraction has page and text limits and writes no upload files to disk. Size the process for concurrent PDF processing. Use a shared rate limiter or edge quotas if multiple API replicas run.
6. Configure the static frontend’s security headers at the host. Test any Content Security Policy with Firebase Google sign-in and Razorpay Checkout, including their popup, script, frame, and connection requirements.

## Environment

| Location | Setting | Use |
|---|---|---|
| Client | `VITE_FIREBASE_APIKEY` | Firebase browser API key from the same project as the server. |
| Client | `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN` | Override the existing Firebase project or auth domain for staging or a different project. Register the frontend domain in Firebase Auth and enable Google sign-in. |
| Client | `VITE_RAZORPAY_KEY_ID` | Public checkout key ID. Use its matching server account and mode. |
| Client | `VITE_API_BASE_URL` | Leave empty for production same-origin routing, or set an HTTPS API origin. Build client assets again when a Vite setting changes. |
| Server | `NODE_ENV=production`, `PORT` | Enables Secure cookies. Set the host’s port if it differs from 8000. |
| Server | `CLIENT_ORIGIN` | Exact frontend origin with no trailing slash. Production requires HTTPS. |
| Server | `COOKIE_SAME_SITE` | Defaults to `lax`. Use `none` only for HTTPS deployments on different sites that require it. Test cookie restrictions in each supported browser. |
| Server | `TRUST_PROXY_HOPS` | Defaults to 0. With a private API and a fixed proxy path, set the exact number of trusted hops and strip untrusted forwarding headers at the edge. |
| Server | `MONGODB_URL` | MongoDB URI, with privileges to create the required indexes during deployment. |
| Server | `JWT_SECRET` | Random secret of at least 32 characters. Rotate at cutover. |
| Server | `FIREBASE_PROJECT_ID` | Project used by the frontend. Provide Application Default Credentials through the host identity or `GOOGLE_APPLICATION_CREDENTIALS` pointing to a mounted secret file. The identity needs Firebase Auth user lookup for revocation checks. |
| Server | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay keys and a separate webhook secret. Deliver `payment.captured` or `order.paid`, `refund.processed`, `refund.failed`, and all six dispute events (`payment.dispute.created`, `payment.dispute.action_required`, `payment.dispute.under_review`, `payment.dispute.won`, `payment.dispute.lost`, and `payment.dispute.closed`) to `/api/payment/webhook`. Confirm automatic capture in the Razorpay dashboard. |
| Server | `SARVAM_API_KEY`, `OPENROUTER_API_KEY`, `SARVAM_MODEL` | Configure one provider key. Sarvam wins if both exist. The model override applies only to Sarvam. |

Keep private settings in the deployment secret store. Enable access controls and retention for candidate data and review the AI provider’s retention settings before sending resumes or interview answers.

## Data and checkout cutover

1. Back up MongoDB and take the legacy API and checkout offline before enabling the new API. Test the backup restoration and deployment against a staging copy.
2. Review legacy accounts for email case collisions and conflicting Firebase UID assignments. The new API preserves the original user ID and balance when a verified Google sign-in safely links a legacy account. Ambiguous records and external email addresses without a verified hosted domain require support. For those users, verify current control of the legacy mailbox and the destination Firebase UID separately. Update only the reviewed account with a conditional update on the exact legacy user ID and an unset UID. Never merge balances or change an existing UID automatically.
3. Validate index creation on the copy before switching traffic. Index setup does not drop existing indexes, change credits, or rewrite interviews. New sessions use a server-side session record, so users must sign in again at cutover.
4. Reconcile legacy payment records with orders, captures, amounts, currencies, refunds, and existing credit effects. Legacy records lack the new request ID and cannot be fulfilled by the new webhook. The stored legacy amount and credit award came from the browser and cannot be used as proof of entitlement. Review affected accounts against the intended plan catalog and resolve discrepancies individually.
5. For managed orders, reconcile previously missed reversals against Razorpay refund, dispute, and settlement records. Compare provider refund and dispute IDs and deductions with the order's `refunds`, `disputes`, `revokedCredits`, and any previous manual corrections. Use verified webhook redelivery when available and the reversal has never been applied. If a delivery cannot be replayed or an account was already corrected by hand, review the net credit effect before approving a change. Apply any approved correction with a unique reconciliation marker and balance adjustment in one MongoDB transaction. There is no automatic historical backfill. [Razorpay webhook delivery guidance](https://razorpay.com/docs/webhooks/best-practices)
6. For an interrupted new order, resume the same checkout from Pricing. If it remains unresolved, look up the order in Razorpay using the `aceit_` receipt and the local payment record ID. Keep the order active while capture remains possible. When Razorpay reports refunds that AceIt cannot account for with processed refund events, an initial credit award or a dispute release waits for reconciliation. Check delivery status and compare settlement entries if a refund and a dispute appear to cover the same funds.

Reconciliation rounds the cumulative proportional deduction down to a whole credit and caps it at the original purchase award. Any deduction beyond the spendable balance becomes internal credit debt. A later purchase or dispute release pays down that debt first. Existing interviews and reports remain available.

## Staging verification

Use Firebase staging accounts and Razorpay test mode. Verify sign-in and legacy linking, revoked sessions, two-user interview isolation, resume analysis, text-only interviews, refresh during grading, lost checkout callbacks, duplicate webhook delivery, billing recovery, and proxy and cookie behavior. Confirm that the AI provider honors the configured timeout and output limits.

Run `npm test` in each app, `npm run lint` and `npm run build` in the client, and `npm audit` in both apps. For server transaction tests, set `TEST_MONGODB_URL` to a disposable replica set on `127.0.0.1`. Each run creates and removes its own randomly named test database.

Verify partial and full refunds and a test-mode lost dispute. Replay a reversal and confirm it has one credit effect. Use signed fixtures for live-only events, including a dispute won after an initial deduction. Check the spendable balance when the test account has already used the reversed credits. [Razorpay dispute testing](https://razorpay.com/docs/payments/disputes/test-integration)
