# SelaSend on Vercel

Use the repository root containing vercel.json. The local SQLite beta continues to use npm start. The Vercel runtime requires PostgreSQL and private object storage. It never imports existing SQLite users, credentials, tokens, media or scheduled posts.

## Production configuration

1. Use a Vercel project with the Other preset, Node.js 24, no custom build command and the default public directory. The configured Singapore function uses up to 300 seconds. The default vercel.json only requests daily maintenance around 03:15 Malaysia time. Configure delivery separately before accepting scheduled posts. See [Vercel cron limits](https://vercel.com/changelog/cron-jobs-now-support-100-per-project-on-every-plan).
2. Choose one canonical production URL. Redirect other hosts to it. Set BASE_URL to the exact HTTPS origin without a trailing slash. The server checks Host and Origin. Isolate preview credentials and databases from production.
3. Supabase project wwmbxhmwbawpfgdbxlim already has the migration in supabase/migrations. Apply it once only on a fresh project. Keep the socialagent schema outside the Data API. Do not add public policies to the socialagent-media bucket. Check the project's global storage size limit supports 64 MiB. New projects require corresponding changes to the project reference in vercel.json and scripts/check-production.mjs.
4. Set SOCIALAGENT_DATABASE_URL from Supabase Connect → Transaction pooler, port 6543. Encode password characters in the URL and omit query parameters. Use a server-only login with USAGE on schema socialagent, SELECT/INSERT/UPDATE/DELETE on its tables, sequence access and appropriate RLS access. The schema owner works for setup. Use a restricted runtime role with dedicated policies before scaling. TLS certificate verification stays enabled. SUPABASE_DB_CA can contain the PEM certificate with escaped newlines if needed.
5. Set SUPABASE_URL and a server-only SUPABASE_SECRET_KEY from Supabase API Keys. This is separate from Codex OAuth. Preserve TOKEN_KEY across deployments. It encrypts connected channel credentials. CRON_SECRET authenticates the two scheduler endpoints. Generate separate random values with openssl rand -base64 32 if provisioning a new installation. Keep both in a secret manager.
6. Configure a Google web client with GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Register BASE_URL/auth/google/callback for login and BASE_URL/oauth/callback/youtube for YouTube. Replace BASE_URL with the actual origin. Configure each other channel separately per PROVIDERS.md and EXTRA.md. Configure Stripe only when ready, with the webhook at /stripe/webhook and all price IDs in .env.example.
7. Fill the ignored .env.vercel.local securely for local validation. Run npm ci and npm run check:production. Import these values into Vercel's Production environment settings. The file is deliberately excluded from deployment. Deploy from this folder after selecting the correct Vercel team and project. Use the canonical URL for /mcp. No browser code needs a database secret.

## Acceptance checks

Run npm test. For the optional database test, supply TEST_DATABASE_URL for an empty disposable PostgreSQL cluster at 127.0.0.1 with permission to create fixture roles. Run npm run test:postgres. Never point this test at production.

Before inviting users, verify Google consent and password login with test accounts, refresh, logout, and cross-account isolation. Upload an MP4 larger than 4.5 MB, preview it and remove it. The browser uploads directly using a signed URL. Metadata is accepted after server-side size, type and header checks. Call the cron URLs without authorization and expect 403. Approve a sandbox draft, verify one delivery and check Vercel function logs. If an invocation times out in processing, inspect the remote channel before retrying to avoid duplicate publication.

## Owner analytics

Use [Supabase SQL Editor](https://supabase.com/dashboard/project/wwmbxhmwbawpfgdbxlim/sql/new) with owner access. SelaSend uses its own sessions. Supabase Auth Users does not list these accounts. Signups include the first successful session. Active users here means distinct accounts signing in that day, excluding existing sessions just loading pages. Daily boundaries use Malaysia time.

```sql
select * from socialagent.daily order by day desc limit 30;
select name, email, plan, registered_at, last_signin, successful_sessions
from socialagent.users order by last_signin desc nulls last limit 100;
```

The signins table stores user ID, event, method and timestamp. Authentication failures, Google account linking and demos are excluded. Avoid exporting entries because it contains password hashes, sessions and encrypted credentials. Define retention, data deletion and backup procedures before public launch. Password signup currently lacks email verification and self-service recovery. Complete provider review and live checks before accepting paying customers.

## Enable one delivery scheduler

Run scripts/setup-delivery.sql once for a new production database. Production uses pg_cron and the http extension in schema socialagent_http (deny schema usage to PUBLIC, anon and authenticated). Store CRON_SECRET as socialagent_cron_secret and a dedicated Vercel automation bypass as socialagent_vercel_bypass in Vault. Review the fixed URL in scripts/schedule-supabase.sql before scheduling. Never enable on clones. Budget 1,440 calls per day. Rotate both credentials through Vault when changed.

On a plan allowing minute jobs, you can instead add `{"path":"/api/cron/tick","schedule":"* * * * *"}` to the crons array and deploy. Remove the Supabase job with `select cron.unschedule('socialagent-delivery');` before switching. Verify plan eligibility before commercial use.

Check Settings for a recent completed check and approve one sandbox post. Verify one result in Post history. The job requires HTTP 200. Inspect cron.job_run_details and Vercel function logs if checks stop. Check the actual destination before preparing a recovery draft. The 10-minute interruption cutoff assumes a maximum 300-second Vercel invocation. Older processing records without startedAt require manual reconciliation.

## Founder dashboard

Set SOCIALAGENT_ADMIN_EMAIL to one verified Google address on the server and redeploy. Use a fresh Google sign-in at /#founder. Password sessions, linked accounts using passwords, demos and missing configuration have no access. Rotate the address by changing the variable and redeploying. Keep historical deployments protected, as they retain their previous environment. Remove historical deployments with active admin access when transferring ownership.

For a production rotation, replace the Production value of `SOCIALAGENT_ADMIN_EMAIL` in Vercel and deploy `main`. Verify `/api/founder` returns HTTP 200 after signing in with the new Google account and HTTP 403 for a valid session belonging to the previous account. Vercel deployment authentication and the Google sign-in inside SelaSend use separate sessions.

Settings → Share feedback saves one response per participant. Prices are monthly USD. The dashboard counts registrations excluding the owner and demos. Signed in means an unexpired session. Published includes sandbox deliveries. Registration progress is a target and does not restrict signup.

## Founding 1,000

Set SOCIALAGENT_EARLY_ACCESS=1 alongside SOCIALAGENT_ADMIN_EMAIL. Keep Vercel Authentication enabled for all deployments during private testing. Vercel access is separate from an application invitation. An invitation alone does not grant Vercel access.

1. Sign in through Google as the founder and open /#founder → Early access. Set the seat limit between 1 and 1,000. New applications are accepted by default. Closing the waitlist leaves issued invitations valid.
2. Participants select Join the waitlist on the sign-in screen. Approve individual applicants or a selection. Copy the codes before leaving. Delivery is manual. Only a digest is retained in the waitlist. Replace lost codes or revoke unused invitations.
3. The participant uses the invited address via Google or password signup. A code is valid until redeemed, revoked or replaced. The personal link contains a secret. Share it privately. The trial starts at account creation and runs for 30 × 24 hours. No card or automatic charges. Existing accounts are unchanged. Issued invitations reserve seats and all redeemed seats count toward the lifetime limit.
4. In-app check-ins appear after 0, 6, 14 and 26 elapsed days. A missed check-in appears before later ones. Complete due check-ins before approving new posts. Previously approved deliveries can continue during an active trial. Review responses and monthly USD estimates under Trial check-ins. Settings feedback is reported separately.
5. Extend an active or expired trial by 1–365 days. Cancellation is final. After expiry or cancellation, participants retain read access and controls for disconnecting channels, revoking keys, cancelling posts and deleting eligible media. Agent access and scheduled dispatch stop. Review overdue schedules before extending expired trials, as pending scheduled posts may resume. Three real channels per trial. No automatic invitation or reminder emails.

For local verification use node --test. The PostgreSQL check script requires a disposable database. No new tables are required.

## SelaSend production

The public waitlist lives at https://selasend.vercel.app. Run `node scripts/prepare-landing.mjs`, enter the printed temporary directory, then run `vercel link --project socialagent-landing --yes` and `vercel deploy --prod`. Only deploy the isolated bundle to the public project.

Keep https://socialagent-irsyad1.vercel.app as the protected application origin until OAuth callbacks, scheduled jobs, client configuration and waitlist forwarding migrate together. Existing database schema, storage bucket, service unit and server environment names remain compatible.
