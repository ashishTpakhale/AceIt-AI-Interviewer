# Deploy AceIt on Render Free

One Render Node web service serves the Vite build from `client/dist` and Express routes under `/api`. The production browser uses relative API URLs. Express serves SPA deep links such as `/interview` and `/report/<id>`, keeps API misses as JSON 404s, and caches Vite's hashed assets separately from the HTML.

## Web service settings

Use the repository-root `render.yaml` as a Blueprint, or create one **Web Service** manually with these settings. The Blueprint disables commit-triggered deploys for the service. Applying the Blueprint starts the first deploy. [Render Blueprint reference](https://render.com/docs/blueprint-spec)

| Setting | Value |
|---|---|
| Repository and branch | `ashishTpakhale/AceIt-AI-Interviewer`, `release/render-free` |
| Root directory | Repository root, leave the field blank |
| Runtime | Node. Set `NODE_VERSION` to `>=24.16.0 <25`. |
| Region and instance | Singapore, Free, one instance |
| Build command | `npm ci --prefix client --include=dev && npm --prefix client run build && npm ci --prefix server --omit=dev` |
| Start command | `cd server && exec node index.js` |
| HTTP health check | `/readyz` |
| Shutdown window | Render's default 30 seconds. AceIt caps HTTP draining and MongoDB cleanup at 25 seconds on Render. |
| Auto-deploy | Off |
| Persistent disk | None. The build ships with the service and resume uploads use memory. |

Leave `PORT` unset to use Render's assigned value, normally `10000`. The process binds to `0.0.0.0` and checks the client build, database connectivity, MongoDB topology, and indexes before listening. `/healthz` checks process liveness. `/readyz` returns 200 when the server is accepting traffic and MongoDB is connected, and 503 during disconnect or drain. [Render web services](https://render.com/docs/web-services) · [Render health checks](https://render.com/docs/health-checks)

Render Free rejects `maxShutdownDelaySeconds` in the Blueprint. The start command uses `exec` so Node receives `SIGTERM` directly. On shutdown AceIt stops accepting new connections, lets active requests finish, and disconnects from MongoDB. Requests still open at the 25-second cutoff are closed. [Render graceful shutdown](https://render.com/docs/deploys#graceful-shutdown)

## Deploy from the release branch

1. Create a staging Firebase project or Web app, an isolated Atlas database and database user, Razorpay Test Mode keys and a webhook secret, and a staging AI key. Create the Render environment group and upload the Firebase Admin secret file as described below.
2. In the Render Dashboard, choose **New → Blueprint**, connect `ashishTpakhale/AceIt-AI-Interviewer`, select `release/render-free`, and use `render.yaml` as the path. Confirm the preview lists one Free web service in Singapore and the intended Firebase environment group. Enter the prompted values from the environment table and apply the Blueprint when ready. For a manual setup, choose **New → Web Service**, use the same branch and commands, link the group, and set the environment variables before deploying. [Render Blueprint setup](https://render.com/docs/infrastructure-as-code)
3. Open the web service's **Connect → Outbound** list and add those CIDRs to the Atlas project IP access list. If the first deploy failed while Atlas was still blocking it, manually redeploy the same release after the allowlist takes effect. Keep `MONGODB_URL` pointed at the staging database through verification. [Render outbound IPs](https://render.com/docs/outbound-ip-addresses)
4. Use the final HTTPS hostname for the Firebase authorized domain and the Razorpay Test Mode webhook. Follow the subscriptions and smoke checks below.

## Free instance limits

The Free instance has 512 MB of RAM and 0.1 CPU. Check Render's memory and CPU metrics with concurrent staging interviews and representative PDF uploads before relying on it for regular traffic. Resume parsing uses memory, and larger uploads or simultaneous parsing can raise memory usage. [Render compute plans](https://render.com/docs/compute-plans)

Render spins down a Free service after 15 minutes without inbound traffic. Waking the service takes about a minute. Expect the first page or API call after idle to be slower. Verify that Razorpay retries a delivery that times out during wake-up and that the credited balance reconciles once. Use the Razorpay delivery logs and settlement records to investigate missed events. [Render Free limits](https://render.com/docs/free) · [Razorpay delivery guidance](https://razorpay.com/docs/webhooks/best-practices)

The local filesystem is ephemeral and Free services cannot attach persistent disks. Files written at runtime disappear on restart, redeploy, or spin-down. The Vite assets come from the build, resumes are processed in memory, Firebase credentials come from the mounted secret file, and MongoDB holds accounts, sessions, interviews, and payment records. Monitor the workspace's Free instance hours, build minutes, and outbound bandwidth. [Render Free limits](https://render.com/docs/free)

Free web services run as a single instance and lack SSH, one-off jobs, pre-deploy commands, maintenance mode, and Render edge caching. Use the Dashboard's logs, metrics, and health checks for verification. Express sets cache headers for the Vite assets it serves. [Render Free limits](https://render.com/docs/free#other-limitations) · [Blueprint reference](https://render.com/docs/blueprint-spec)

## Environment and secret files

Before applying the Blueprint, create a Render environment group named `aceit-firebase-admin` in the same workspace. Upload the Firebase service-account JSON to that group as a **Secret File** named `firebase-service-account.json`. The Blueprint links the group so the file is mounted for the first deploy. For manual setup, link that group or attach the file directly to the service. The app validates the credential file and its project at startup. Render makes it available at `/etc/secrets/firebase-service-account.json`. [Render environment variables and secret files](https://render.com/docs/configure-environment-variables)

Set the following values in the service's **Environment**. For an existing service, choose **Save only** until you're ready to deploy manually. Rebuild when a browser-facing value changes.

| Setting | Value or purpose |
|---|---|
| `NODE_ENV` | `production`. Enables Secure, HttpOnly session cookies. |
| `PORT` | Supplied by Render. |
| `CLIENT_ORIGIN` | Optional on Render. Defaults to `RENDER_EXTERNAL_URL`. For a custom domain, set the exact canonical HTTPS origin, with no path or trailing slash. Use that same domain in Firebase and Razorpay, and redirect secondary hosts to it. |
| `COOKIE_SAME_SITE` | `lax` for this same-origin service. |
| `TRUST_PROXY_HOPS` | `1` in the Blueprint. This trusts the final proxy hop. Verify per-IP limits through the actual Render ingress before launch, especially if another proxy is added. |
| `MONGODB_URL` | Secret Atlas SRV URI with an explicit application database. |
| `JWT_SECRET` | Generated by the Blueprint. For manual setup, supply a random secret of at least 32 characters and keep it stable across deploys. Rotation invalidates sessions. |
| `FIREBASE_PROJECT_ID` | Firebase project ID for the server and production browser build. |
| `GOOGLE_APPLICATION_CREDENTIALS` | `/etc/secrets/firebase-service-account.json`. |
| `VITE_FIREBASE_APIKEY` | Public Firebase Web API key from that project. Required for the build. |
| `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN` | Optional. A project override must match `FIREBASE_PROJECT_ID`. Leave the auth domain unset to use `<project>.firebaseapp.com` with the existing Google popup flow. Use a custom auth hostname only if it actually serves Firebase's auth handler. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Matching Razorpay **Test Mode** credentials for the initial deployment. The build uses the key ID for Checkout. |
| `VITE_RAZORPAY_KEY_ID` | Optional while building on Render. It must match `RAZORPAY_KEY_ID` if supplied. |
| `RAZORPAY_WEBHOOK_SECRET` | Separate Test Mode webhook signing secret. |
| `RAZORPAY_TEST_MODE_ONLY` | Set to `true`, as in the Blueprint. Both the build and server require an `rzp_test_` key ID. |
| `OPENROUTER_API_KEY` or `SARVAM_API_KEY` | Configure one AI provider key. The Blueprint prompts for OpenRouter. In a manual setup, Sarvam can be used instead. Sarvam takes precedence if both are set. |
| `SARVAM_MODEL` | Optional override for Sarvam. |
| `VITE_API_BASE_URL` | Optional for the Vite development server. Production uses same-origin URLs. |

The browser API key, Firebase project ID and Razorpay key ID are public configuration. Store the database URI, JWT secret, Firebase Admin JSON, Razorpay secrets and AI keys in Render's environment or Secret Files. Keep those secrets out of `VITE_` variables and use credentials and databases dedicated to staging. [Render default variables](https://render.com/docs/environment-variables) · [Firebase API key guidance](https://firebase.google.com/docs/projects/api-keys)

The proxy setting follows Render's Express example for the public service. Validate client IP resolution before changing the hop count or adding another ingress. [Render Express proxy guidance](https://render.com/articles/how-to-implement-authentication-and-authorization)

## External services

1. **MongoDB Atlas.** Choose a transaction-capable Atlas replica set or sharded cluster, preferably near Singapore. Give a dedicated database user read/write access to the application database, including index creation. Use a TLS SRV URI with an explicit database name such as `aceit_staging`, and percent-encode special characters in the username and password. In Atlas Network Access, allowlist the service's outbound CIDRs. Verify that the service reaches the intended database, creates indexes, and completes an interview debit and payment reconciliation transaction on staging. [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/) · [MongoDB connection string options](https://www.mongodb.com/docs/manual/reference/connection-string-options/) · [MongoDB transaction requirements](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)
2. **Firebase Authentication.** Create or select the Web app and enable the Google provider. Add the final Render or custom hostname under **Authentication → Settings → Authorized domains**. Use the same Firebase project for the Web key and the Admin credential. Grant the service account Firebase Authentication Viewer (`roles/firebaseauth.viewer`) for the server's user lookup and revocation check. Verify that API key restrictions permit the app's deployed origin and Firebase Auth APIs. [Firebase authorized domains](https://firebase.google.com/docs/auth/faq-and-troubleshooting) · [Firebase Admin credentials](https://firebase.google.com/docs/admin/setup) · [Firebase Auth IAM roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaseauth)
3. **Razorpay.** In **Test Mode**, create the API keys, verify automatic capture, and register `https://<canonical-host>/api/payment/webhook`. Subscribe to `payment.captured` or `order.paid`, both `refund.processed` and `refund.failed`, and all six dispute events (`payment.dispute.created`, `payment.dispute.action_required`, `payment.dispute.under_review`, `payment.dispute.won`, `payment.dispute.lost`, and `payment.dispute.closed`). Give Razorpay the same webhook secret as the service. Preserve the raw request body and signature header through any proxy. Treat live-mode activation as a separate cutover. [Razorpay integration steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps) · [Refund events](https://razorpay.com/docs/webhooks/refunds) · [Dispute events](https://razorpay.com/docs/webhooks/disputes)
4. **AI and resume uploads.** Configure provider quotas and retention for candidate data. The app limits AI requests to 12 concurrent per process and two per signed-in user, with route-specific rates and a 20-second provider timeout. PDFs are held in memory with a 5 MiB upload cap, a 12-page parse cap, and a bounded extraction budget. Monitor memory and provider latency in staging. Use shared rate limits before scaling to multiple instances.

## Local development

Copy each app's `.env.example` and fill in the local settings. Run `npm ci` and `npm run dev` in `server`, then in `client`. The API defaults to port 8000 and Vite to 5173. Use the same hostname in the browser and in `CLIENT_ORIGIN` for the session cookie and origin check. A local production-mode run uses the build and start commands above, a disposable replica set, and an HTTPS canonical origin. Browser sign-in with Secure cookies requires an HTTPS test origin.

## Data and checkout cutover

1. Back up MongoDB and take the legacy API and checkout offline before enabling the new API. Test the backup restoration and deployment against a staging copy.
2. Review legacy accounts for email case collisions and conflicting Firebase UID assignments. The new API preserves the original user ID and balance when a verified Google sign-in safely links a legacy account. Ambiguous records and external email addresses without a verified hosted domain require support. For those users, verify current control of the legacy mailbox and the destination Firebase UID separately. Update only the reviewed account with a conditional update on the exact legacy user ID and an unset UID. Never merge balances or change an existing UID automatically.
3. Validate index creation on the copy before switching traffic. Index setup does not drop existing indexes, change credits, or rewrite interviews. New sessions use a server-side session record, so users must sign in again at cutover.
4. Reconcile legacy payment records with orders, captures, amounts, currencies, refunds, and existing credit effects. Legacy records lack the new request ID and cannot be fulfilled by the new webhook. The stored legacy amount and credit award came from the browser and cannot be used as proof of entitlement. Review affected accounts against the intended plan catalog and resolve discrepancies individually.
5. For managed orders, reconcile previously missed reversals against Razorpay refund, dispute, and settlement records. Compare provider refund and dispute IDs and deductions with the order's `refunds`, `disputes`, `revokedCredits`, and any previous manual corrections. Use verified webhook redelivery when available and the reversal has never been applied. If a delivery cannot be replayed or an account was already corrected by hand, review the net credit effect before approving a change. Apply any approved correction with a unique reconciliation marker and balance adjustment in one MongoDB transaction. There is no automatic historical backfill. [Razorpay webhook delivery guidance](https://razorpay.com/docs/webhooks/best-practices)
6. For an interrupted new order, resume the same checkout from Pricing. If it remains unresolved, look up the order in Razorpay using the `aceit_` receipt and the local payment record ID. Keep the order active while capture remains possible. When Razorpay reports refunds that AceIt cannot account for with processed refund events, an initial credit award or a dispute release waits for reconciliation. Check delivery status and compare settlement entries if a refund and a dispute appear to cover the same funds.

Reconciliation rounds the cumulative proportional deduction down to a whole credit and caps it at the original purchase award. Any deduction beyond the spendable balance becomes internal credit debt. A later purchase or dispute release pays down that debt first. Existing interviews and reports remain available.

## Staging verification

If a Blueprint sync shows a created web service followed by a failed deploy, open the failed deploy's logs. A successful build followed by a MongoDB startup error means the failure occurred during application startup. Match the startup message to the next check:

| Startup message | Check |
|---|---|
| Connection failed | Confirm the Atlas cluster is active. Copy all ranges from Render **Connect → Outbound** into the Atlas project's **Security → Database & Network Access → IP Access List**. |
| Invalid connection URI, DNS lookup failed, or authentication failed | In Atlas use **Cluster → Connect → Drivers**. Check the database user and percent-encoded password in Render **Environment → MONGODB_URL**. Use the Atlas SRV hostname and an explicit application database. |
| Topology check failed or transactions are unsupported | Confirm the URI points to the intended Atlas replica set or sharded cluster. |
| Index setup denied or duplicate values found | Confirm the Atlas database user has `readWrite` on the application database. For duplicate values, review the affected staging records before retrying. |

After the manual staging deploy, open `/readyz`, reload `/history` or `/report/<id>` directly, and check that `/api/payment/plans` returns JSON. Sign in with a staging Google account and confirm a Secure, HttpOnly, SameSite=Lax cookie, a working popup, and an authenticated session after reload. Verify per-client rate limits from separate connections through the chosen hostname. Use sample PDFs and check successful analysis, rejection of oversized or non-PDF uploads, and memory usage under contention. Complete a test checkout and replay the captured webhook, then verify the balance changes once. Check the browser console for blocked Firebase or Razorpay requests under the production content security policy. Use a staging AI key to verify follow-up quality and provider limits.

Run `render blueprints validate render.yaml`, `npm test` in each app, `npm run lint` and `npm run build` in the client, and `npm audit` in both apps. For server transaction tests, set `TEST_MONGODB_URL` to a disposable replica set on `127.0.0.1`. Each run creates and removes its own randomly named test database.

Verify partial and full refunds and a test-mode lost dispute. Replay a reversal and confirm it has one credit effect. Use signed fixtures for live-only events, including a dispute won after an initial deduction. Check the spendable balance when the test account has already used the reversed credits. [Razorpay dispute testing](https://razorpay.com/docs/payments/disputes/test-integration)
