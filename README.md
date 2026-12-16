# SocialAgent

For Vercel and Supabase, follow [DEPLOY.md](DEPLOY.md). The instructions below describe local development.

Local beta for developers. Node.js 24, SQLite, one application process, static browser UI and a stateless HTTP MCP endpoint. The original mockup is archived separately. Start the live app at http://127.0.0.1:4187/ with Node.js 24.

```sh
npm ci
npm test
npm start
```

If the transient socialagent-local service already owns the port, use the running dashboard. To reload edited credentials, stop that service with `systemctl --user stop socialagent-local` and start the app with `npm start` in this directory. Keep it running for scheduled delivery. The transient service does not start after reboot. Overdue scheduled jobs run when the server resumes.

## First run

Choose **Try sandbox** for an isolated local demo, or create an account with a password of at least 10 characters. Demo users cannot connect external services or pay. In a normal project, choose Channels and connect Sandbox to test before supplying credentials. Use New post, review the destinations in Approvals and approve or reject. Check the delivery history. Select a post in Inbox, review comments and prepare a reply or a local issue draft. Settings pauses future deliveries. A remote request already in flight may finish.

- [Connect Codex or Claude Code](MCP.md) using a unique scoped key for each client. The optional skills in skills/ are portable and are not installed automatically. Agent keys allow drafting and reads only according to their permissions. A human approves in the dashboard. Key revocation stops new requests. Cancel existing schedules separately.
- [YouTube, Instagram, Threads, TikTok, Pinterest, Reddit and Bluesky](PROVIDERS.md) and [X, Facebook Pages and LinkedIn](EXTRA.md) require separate developer setup. Copy .env.example to .env only if no .env exists. Replace the needed values and restart. Never paste credentials into chats. Set each redirect to BASE_URL/oauth/callback/provider using the lowercase provider ID. Live accounts, approval and quotas depend on each platform. Check provider charges before enabling them.
- Uploads are MP4 or JPEG up to 64 MiB each, with a 256 MiB project limit. Keep your own originals. Remove unused files in Settings. Instagram, Pinterest and Threads media need public HTTPS. A random media link expires in one hour. TikTok delivers the video to an inbox for manual completion. Only YouTube accepts the visibility selector.
- Delivery is per destination. Inspect individual results after partial failure. The worker avoids automatic retries after an interrupted publication. Check the remote post before manually recreating it. Disconnection removes local credentials and associated agent keys. Revoke the app grant with the provider separately.

## Optional Stripe testing

Billing stays off until all Stripe variables are supplied. Start with a test secret, three recurring test Price IDs and a webhook secret. Configure the customer portal and send customer.subscription.created, customer.subscription.updated and customer.subscription.deleted to /stripe/webhook. Preserve the raw body and Stripe-Signature header. The server checks the signature and retrieves current subscriptions. Plans limit new external connections across all projects to 2, 10, 30 or 100 respectively. Downgrade does not disconnect existing channels. Pricing comes from Stripe Checkout. Tests mock Stripe, no live charge has been made.

## Local deployment limits

Use one process only. The local HTTP listener binds to loopback. A remote installation requires a TLS proxy preserving Host, a public HTTPS BASE_URL and an independent 32-byte base64 TOKEN_KEY. Back up the original local data/key securely before moving any existing database. Use the same key for existing encrypted records. Changing the key requires reconnection. SQLite, media, sessions and the generated local key are under data/. Only social tokens receive application-level encryption. Use encrypted disks, keep backups private and exclude this directory from web hosting and source control.

This is a local beta. Before public registration, implement email verification, account recovery and deletion, tenant-level abuse controls, monitored backups, privacy and retention flows, provider-specific review and live tests. The app stores uploaded media, comments and activity until removed or the private store is retired. Demo information also persists locally. Inspect provider-specific OAuth renewal and audience policies before launch. Never expose the project directory with a static file server.

## Google sign-in

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure Branding and Audience. Create an OAuth client of type **Web application**.
2. Add `http://127.0.0.1:4187/auth/google/callback` under Authorized redirect URIs. Use the exact origin of BASE_URL for other deployments.
3. For local sign-in, download the client JSON to `data/google-client.json` and restrict permissions to the owner (chmod 600). The server reads this file on each sign-in. Keep it private. Alternatively set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env and restart. Those environment variables also configure YouTube. YouTube authorization is separate and requires its own redirect URI.
4. Choose **Continue with Google**. Existing password users first sign in and select **Settings → Link Google account** with the same email. New users get a Free workspace.

Only openid, email and profile are requested. Sign-in uses the Google subject identifier. No Google access or refresh token is retained for sign-in.
