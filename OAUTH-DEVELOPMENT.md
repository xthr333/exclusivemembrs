# Google and Discord development setup

Task 3A is loopback-only. OAuth uses the existing Supabase-backed EXM profile and session, with a service-only registry for explicit provider links. Supabase Auth's standard social sign-in automatically links by matching email, so this flow keeps the native Google and Discord providers and manual linking disabled. It does not create a Supabase Auth user or an EXM profile. New members still enroll through verified email.

## Provider settings for Task 3B

Use development credentials and a local Supabase database with fixture members. Use one exact loopback origin for the EXM Worker and the provider callback, such as `http://localhost:8788`. Avoid switching between localhost and its IP during a flow.

| Provider | Owner action | Development callback |
|---|---|---|
| Google Cloud / Google Auth Platform | Configure Branding and Audience. Use Testing and add the authorized test member. Create a Web application OAuth client. Add the EXM callback under Authorized redirect URIs. The Worker requests only `openid`. | `http://localhost:8788/api/members/oauth-callback` |
| Discord Developer Portal | Create a development application. Under OAuth2 → Redirects, add the EXM callback. Keep the client secret private. The Worker requests only `identify`. | `http://localhost:8788/api/members/oauth-callback` |

If a provider requires an IP-based loopback URL, use that exact origin for the Worker, the registered redirect, and the binding. The proposed future production callback is `https://exclusivemembrs.com/api/members/oauth-callback`, currently disabled. Neither the Supabase `/auth/v1/callback` nor a Supabase Auth redirect allowlist change is needed for this design.

Set these only in the ignored local Worker configuration or local process environment. Keep credentials out of the repo and browser. `EXM_PREVIEW_CONSOLE=1` and loopback Supabase Auth and REST URLs are required.

- `EXM_OAUTH_DEV_ORIGIN` — exact local Worker origin
- `EXM_GOOGLE_OAUTH_CLIENT_ID`, `EXM_GOOGLE_OAUTH_CLIENT_SECRET`
- `EXM_DISCORD_OAUTH_CLIENT_ID`, `EXM_DISCORD_OAUTH_CLIENT_SECRET`
- `EXM_GOOGLE_OAUTH_TESTED=1`, `EXM_DISCORD_OAUTH_TESTED=1` — per-provider opt-in for the private rehearsal. Keep unset outside an authorized test until that provider passes.

The development migration is `20261130211103_exm_explicit_oauth_links.sql`. Run `node tools/test-member-oauth.mjs` for the mocked provider/Worker contract. On an isolated fixture database, run the migration and `tools/test-member-oauth.sql` between `BEGIN` and `ROLLBACK` to verify the registry. Task 3B should exercise each actual provider with an enrolled fixture: sign in with password, link in Edit profile, sign out, sign in using the provider, and confirm the same profile and rewards. Also test denied consent, an unlinked provider that has the same email, and a provider already linked to a different fixture.

## Ownership and rollout

Each provider and subject belongs to at most one existing profile. A member may connect one identity per provider. A link requires the current member session, a fresh password check, and the provider's authorization. Provider email and profile metadata play no role in identity, eligibility, or permissions. The database denies conflicting links and accounts requiring MFA. OAuth sign-in uses the existing EXM hosted-session policy and issues no new backup codes. The Worker checks account confirmation and bans before opening a session.

A connected provider is another credential. This rehearsal does not expose self-service disconnect or replacement. Before public rollout, establish verified support procedures for disconnecting/replacing provider identities, revoking EXM sessions after a compromise, and handling incident recovery. Keep the stable EXM identity-hash key available for provider lookup during any key rotation. Treat live URLs, exact redirect configuration, real consent behavior, and native Safari as verification steps separate from the mock tests. Public enablement requires a separate code change because Task 3A rejects all hosted OAuth requests and excludes the UI from the hosted build.
