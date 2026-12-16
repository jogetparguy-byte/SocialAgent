# Optional text channels

These channels publish the approved body as plain text. The title stays local. They reject media and expose no comments or analytics. The YouTube privacy selector has no effect here. Configure secrets only in the server environment. Register the exact callback below, replacing BASE_URL with the app origin. Use HTTPS for hosted deployments. Reconnect if a grant expires or is revoked. Test provider approvals and quotas with dedicated accounts before production.

## X

- Set X_CLIENT_ID and X_CLIENT_SECRET for a confidential web client. Callback is `BASE_URL/oauth/callback/x`.
- [OAuth 2.0 with PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code) requests tweet.read, tweet.write, users.read and offline.access. Rotated refresh tokens replace previous credentials.
- [Posts](https://docs.x.com/x-api/posts/create-post) use the connected account's audience settings. API operations can incur [usage fees](https://docs.x.com/x-api/getting-started/pricing). Check the developer console before connecting or publishing.

## LinkedIn

- Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET. Callback is `BASE_URL/oauth/callback/linkedin`.
- Enable [OpenID Connect](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) and [Share on LinkedIn](https://learn.microsoft.com/linkedin/consumer/integrations/self-serve/share-on-linkedin). Scopes are openid, profile and w_member_social.
- Public personal posts use the [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api). Set LINKEDIN_VERSION to a supported YYYYMM version if the default 202609 is retired. Special markup is escaped to preserve plain text. Refresh is available only when LinkedIn returns a refresh token.

## Facebook Pages

- Set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET. Callback is `BASE_URL/oauth/callback/facebook`. FACEBOOK_GRAPH_VERSION defaults to v27.0.
- Grant pages_show_list, pages_read_engagement and pages_manage_posts. Select exactly one Page. If access covers more than one, the connection fails closed to avoid publishing to the wrong destination.
- The server exchanges the initial token for a [longer-lived token](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/) and retains the selected Page token for [public feed posts](https://developers.facebook.com/docs/graph-api/reference/page/feed/). Reconnect at expiry.

Run `node --test extra.test.mjs` for offline fixtures. This suite sends no traffic to social platforms.
