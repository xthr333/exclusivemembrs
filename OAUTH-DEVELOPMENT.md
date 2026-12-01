# Private Google and Discord OAuth rehearsal

EXM uses its existing Supabase-backed profile and session. A private registry maps provider IDs to profiles after password confirmation. The native Supabase OAuth providers and manual linking stay disabled. Provider email plays no role in linking, permissions, or signup. New members still use verified email.

## Provider settings

| Provider | Owner checks | Callback |
|---|---|---|
| Google Cloud / Google Auth Platform | Keep the EXM web OAuth client in Testing. Confirm the authorized test user and the exact Authorized redirect URI. EXM requests `openid`. | `http://localhost:8788/api/members/oauth-callback` |
| Discord Developer Portal | Keep Public Client off and confirm the exact OAuth2 redirect. EXM requests only `identify`, even if `email` is available in the developer app. | `http://localhost:8788/api/members/oauth-callback` |

Use `localhost` consistently in the browser and the provider settings. The EXM Worker receives both callbacks directly. Supabase Auth redirect and provider settings are unnecessary.

## Local configuration

The supplied client IDs and `EXM_OAUTH_DEV_ORIGIN=http://localhost:8788` are in the development-only `wrangler.member-dev.jsonc`. Put the following in a Git-ignored `.dev.vars.oauth` with permissions `600`. Open it in a local editor to enter the secrets privately. Keep secrets out of chat, terminal commands, CI, and logs.

```dotenv
EXM_PREVIEW_CONSOLE=1
EXM_MEMBER_AUTH_URL=http://127.0.0.1:55531
EXM_MEMBER_DATA_URL=http://127.0.0.1:55532
EXM_MEMBER_SERVICE_ROLE_KEY=
EXM_MEMBER_ANON_KEY=
EXM_MEMBER_PEPPER=
EXM_GOOGLE_OAUTH_CLIENT_SECRET=
EXM_DISCORD_OAUTH_CLIENT_SECRET=
EXM_GOOGLE_OAUTH_TESTED=0
EXM_DISCORD_OAUTH_TESTED=0
```

Use the existing **local fixture** Auth and REST credentials and the same pepper those fixtures were enrolled with. Adjust the loopback URLs if your local fixture uses different ports. For alternate provider clients, the exact variables are `EXM_GOOGLE_OAUTH_CLIENT_ID` and `EXM_DISCORD_OAUTH_CLIENT_ID`. The Worker requires that both data services be on loopback. Change only the provider under active private rehearsal to `TESTED=1`, then return it to `0` when finished.

Apply `20261130211103_exm_explicit_oauth_links.sql` then `20261130220145_exm_oauth_disconnect.sql` to the isolated fixture database. Run:

```sh
npm run build:preview
exm_log_dir=$(mktemp -d)
ln -s /dev/null "$exm_log_dir/wrangler.log"
WRANGLER_LOG_PATH="$exm_log_dir/wrangler.log" WRANGLER_SEND_METRICS=false \
  npx wrangler@4.158.0 dev --local --config wrangler.member-dev.jsonc --env-file .dev.vars.oauth --ip 127.0.0.1 --port 8788 --log-level none --show-interactive-dev-session false
rm -- "$exm_log_dir/wrangler.log"
rmdir -- "$exm_log_dir"
```

These flags suppress console request logs and discard Wrangler’s debug log during consent testing. Open `http://localhost:8788/account.html` from a browser on the Worker machine.

## Real browser consent checklist

1. Start with one configured provider. Use an authorized provider login and an existing synthetic EXM fixture. While signed out of EXM, try the unlinked provider and verify that the app asks you to sign in with your EXM password first.
2. Sign in to the synthetic EXM member with its password. At `/account.html#edit-profile`, open **Manage sign-in providers**. Enter the EXM password, click **Connect Google** or **Connect Discord**, and confirm the callback returns to the editor. Authorize on the provider's own site. Record a pass/fail only. Keep OAuth codes and cookies out of screenshots and notes.
3. Sign out of EXM and sign in with that provider. Verify the same handle, profile privacy, dashboard, XP, balance, inventory, and permissions. Exercise denied consent and confirm the app offers a normal retry. Repeat with the other provider.
4. In a second browser profile, sign in to the same fixture. Disconnect the provider using the password in the first profile. Both EXM sessions must stop working. The remaining provider and password remain valid for fresh sign-in. The removed provider needs an explicit reconnect.
5. Stop the Worker and turn both rehearsal flags off. Remove the development app grant from the test Google or Discord account if you also want to withdraw consent at the provider.

Disconnect removes the selected EXM link and revokes all EXM sessions for that profile in one transaction. An earlier OAuth flow cannot create a session after disconnection, including after a relink. EXM discards provider tokens after reading the stable provider ID. Disconnect has no effect on the provider's own sessions or granted consent. Accounts that require MFA stay blocked on these password-only flows.

Automated verification uses `node tools/test-member-oauth.mjs` and `tools/test-member-oauth.sql` with both migrations on an isolated database. These cover mocked provider responses and real PostgreSQL constraints, including disconnect, session revocation, and stale callbacks. The live provider consent checklist remains separate.

## Controlled production test

Keep this test off until the owner approves the deployment and confirms the secure settings. The only production callback for either provider is `https://exclusivemembrs.com/api/members/oauth-callback`. Register that exact URL in both provider apps. Keep Google in Testing with only the approved test user and keep Discord Public Client off. The Worker uses Google `openid` and Discord `identify`. Leave native Supabase OAuth and manual linking disabled.

On the existing Cloudflare Worker `exm`, set the client IDs as private Worker configuration and enter both client secrets as encrypted Worker secrets. Use `EXM_GOOGLE_OAUTH_CLIENT_ID`, `EXM_GOOGLE_OAUTH_CLIENT_SECRET`, `EXM_DISCORD_OAUTH_CLIENT_ID` and `EXM_DISCORD_OAUTH_CLIENT_SECRET`. Cloud development secrets are separate from these bindings.

Set `EXM_OAUTH_TEST_PROFILE_ID` to the verified founder profile ID from the existing production project. Run this read-only query privately in Supabase and put the single result directly in the Worker setting.

```sql
select f.profile_id
from exm_member.founder_authority f
join exm_member.profiles p on p.id = f.profile_id
join auth.users a on a.id = p.id
where p.username = 'ybdd' and a.email_confirmed_at is not null;
```

Before enabling the test, verify the target project, backup and migration history. Apply `20261130211103_exm_explicit_oauth_links.sql` then `20261130220145_exm_oauth_disconnect.sql` if absent. These additive migrations create the registry and service-only functions without enrolling or changing existing profiles. Check that the new registry is empty, RLS is enabled, and only the service role can access the registry and OAuth functions. Deploy the tested commit through the existing GitHub-to-Cloudflare pipeline with the test off first. The approved test uses `EXM_OAUTH_OWNER_TEST=1` and the individual `EXM_GOOGLE_OAUTH_OWNER_TEST=1` or `EXM_DISCORD_OAUTH_OWNER_TEST=1` switches. Each provider requires its own switch, ID and secret.

Open `https://exclusivemembrs.com/account?oauth-test=1#edit-profile` in Chrome, sign in with the founder's EXM password, and expand **Manage sign-in providers**. Confirm the EXM password and connect Google first. Sign out and use Google to sign back into the same account. Repeat for Discord. The browser pass lasts 30 minutes after the signed-in tester opens the test page. Signed-out browsers without that pass and signed-in accounts other than the designated tester cannot use the APIs. Verify both signed-out and ordinary-account denials, public signup, and normal email/password sign-in during the release.

For quick rollback, unset `EXM_OAUTH_OWNER_TEST` on the existing Worker and check that the production OAuth routes return 404 again. This pauses new OAuth flows and leaves password authentication available. For an orderly test closeout, disconnect both providers from the founder account before disabling the switch. Each disconnect revokes that account's EXM sessions, so sign back in by password between disconnects. During an emergency shutdown, existing EXM sessions may remain until revoked or expired. Keep the additive schema and audit history in place. If necessary, roll the Worker back to `6c4eb6a` through the established Cloudflare rollback process.
