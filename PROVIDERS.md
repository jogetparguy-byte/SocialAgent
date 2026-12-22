# Social channel setup

Register one application per provider. Supply the variables below through the **server environment** and restart the process. Never put client secrets in browser code, MCP prompts, git, or screenshots. Blank credentials leave the channel unconfigured. Configuration does not prove that the provider has approved your app.

Use the exact public HTTPS origin of your deployment as `BASE_URL`. Register each full redirect URI in its developer console. For example, replace `https://social.example` in `https://social.example/oauth/callback/youtube` with the origin. Do not append a slash. Public apps also need working policy pages, consent disclosures, deletion instructions and the reviews required by each provider. Use designated test accounts first.

| Channel | Server environment | Redirect path | Grants |
| --- | --- | --- | --- |
| YouTube | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `/oauth/callback/youtube` | `https://www.googleapis.com/auth/youtube.force-ssl` |
| Instagram Login | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | `/oauth/callback/instagram` | `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments` |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | `/oauth/callback/tiktok` | `user.info.basic`, `video.upload`, optional `video.publish` |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` | `/oauth/callback/threads` | `threads_basic`, `threads_content_publish`, `threads_read_replies`, `threads_manage_replies`, `threads_manage_insights` |

## Publishing limits

- **YouTube**. Enable YouTube Data API v3 and create a web OAuth client in [Google Cloud](https://developers.google.com/youtube/data/guides/authentication). Add a test user with a YouTube channel. The adapter sends a titled MP4 video to the [resumable upload endpoint](https://developers.google.com/youtube/data/guides/using_resumable_upload_protocol) in one PUT, with category 28 and the selected visibility. Test private first. Use an unlisted video with comments enabled for reply tests. Creator settings, including audience designation, should be reviewed in YouTube Studio. The adapter reads up to 100 latest top-level comments and video totals. A video ID means upload accepted. Transcoding can still fail.
- **Instagram**. Set up the [Instagram API with Instagram Login](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api) for a Professional account. Use Instagram app credentials. API version defaults to v25.0 and can be changed with `INSTAGRAM_API_VERSION`. A single JPEG is a feed post. A single MP4 becomes a Reel. Counters cover likes and comments where visible.
- **Threads**. Create a [Threads API app](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api). Text posts, one JPEG or one MP4, text replies and insights are supported. Verify granted permissions with the app tester.
- **Both Meta apps**. Posts use the account's normal audience. For media, Meta must fetch an externally accessible HTTPS URL without browser cookies. A localhost server cannot host those uploads. Use a short-lived signed link valid throughout staging. Verify cross-account access is blocked. The adapter polls for up to two minutes and only publishes a finished container. Up to 50 top-level comments or replies are read per sync. Expired long-lived grants require reconnection.
- **TikTok**. Connect grants Inbox access. Enable Direct Post separately for an existing channel and authorize the same creator. Review a single TikTok video to choose Inbox or private Direct Post. Unaudited testing requires a private creator account and SELF_ONLY. Public publishing is disabled. Cloud delivery uses PULL_FROM_URL. Verify BASE_URL/tiktok-media/ with TikTok before enabling delivery on a new host. The URL is a temporary bearer link valid for one hour. Keep its full path out of logs. Check TikTok status in post details before retrying.

Grant checks reject explicit partial permission lists. If the provider omits a list, operation-specific permissions are confirmed only by actual API calls. Reconnect on revocation. When a network error occurs, check the provider before repeating an upload or reply. An uncertain response may mean the remote action succeeded.

## Verification

Run `node --test providers.test.mjs` on Node 24. Tests replace fetch, use example values and send nothing to external services. They verify the request sequence, refresh handling, callback state, upload controls and account checks. They do not establish production API access. For each enabled integration test connection, token refresh, one approved action, ownership and revocation with a dedicated test account before deployment.

## Additional posting adapters

These three adapters only create posts. They do not import comments or analytics. Run `node --test more.test.mjs` for offline transport tests. Live review, credentials, and permission grants remain separate.

| Channel | Server environment | Redirect path | Grants |
| --- | --- | --- | --- |
| Pinterest | `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET` | `/oauth/callback/pinterest` | `user_accounts:read`, `boards:read`, `pins:write` |
| Reddit | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT` | `/oauth/callback/reddit` | `identity`, `submit` |
| Bluesky | `BLUESKY_ENABLED=1`, public HTTPS `BASE_URL` | `/oauth/callback/bluesky` | `atproto repo:app.bsky.feed.post?action=create` |

- **Pinterest**. [Configure Pinterest OAuth](https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/) with a business developer account. Grant the appropriate access tier for external users. Provide a numeric board ID as a string for each Pin and a publicly fetchable HTTPS JPEG. The adapter checks board access first, then [creates an image Pin](https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/). Do not rely on title or caption text to choose a destination.
- **Reddit**. Obtain [explicit API approval](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy) and [commercial permission](https://developers.reddit.com/docs/guides/faq) before enabling access. Register an OAuth web app. Set a descriptive, unique user agent such as `web:yourdomain.example:v1.0 (by /u/yourusername)`. The [submit API](https://www.reddit.com/dev/api#POST_api_submit) receives a text post with a title and explicit subreddit. Follow community rules and disclose automation where required. Communities that mandate flair may reject this flow.
- **Bluesky**. Serve `/bluesky-client.json` as public JSON on the same HTTPS origin. This restricted [AT Protocol public OAuth client](https://atproto.com/specs/oauth) uses pushed authorization requests, PKCE and DPoP. The provider accepts Bluesky-hosted PLC accounts served by `https://bsky.social` with a matching `*.host.bsky.network` data server. No custom PDS or app passwords. Complete sign-in within ten minutes on the same running process. Keep DPoP private keys inside the encrypted token store. Refresh tokens rotate and public-client sessions can require reauthorization. Explicitly approved [text posts](https://docs.bsky.app/docs/tutorials/creating-a-post) are public, up to 300 graphemes and 3,000 UTF-8 bytes. No rich-text facets.
