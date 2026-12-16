# SocialAgent on Vercel

Use the SocialAgent folder containing vercel.json as the root. The local SQLite beta continues to use npm start. The Vercel runtime requires PostgreSQL and private object storage. It never imports existing SQLite users, credentials, tokens, media or scheduled posts.

## Production configuration

1. Use a Vercel project with the Other preset, Node.js 24, no custom build command and the default public directory. The configured Singapore function uses up to 300 seconds. The one-minute publishing cron requires Pro or Enterprise. Production cron also runs maintenance daily at 03:15 Malaysia time. See [Vercel cron limits](https://vercel.com/changelog/cron-jobs-now-support-100-per-project-on-every-plan).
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

Use [Supabase SQL Editor](https://supabase.com/dashboard/project/wwmbxhmwbawpfgdbxlim/sql/new) with owner access. SocialAgent uses its own sessions. Supabase Auth Users does not list these accounts. Signups include the first successful session. Active users here means distinct accounts signing in that day, excluding existing sessions just loading pages. Daily boundaries use Malaysia time.

```sql
select * from socialagent.daily order by day desc limit 30;
select name, email, plan, registered_at, last_signin, successful_sessions
from socialagent.users order by last_signin desc nulls last limit 100;
```

The signins table stores user ID, event, method and timestamp. Authentication failures, Google account linking and demos are excluded. Avoid exporting entries because it contains password hashes, sessions and encrypted credentials. Define retention, data deletion and backup procedures before public launch. Password signup currently lacks email verification and self-service recovery. Complete provider review and live checks before accepting paying customers.
