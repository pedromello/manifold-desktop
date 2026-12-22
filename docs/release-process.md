# Release process

1. Update the versions in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` together.
2. Regenerate and commit both lockfiles, then run every validation command documented in the README.
3. Build packages from a clean, reviewed commit with `npm run tauri build` and the production environment.
4. Sign and notarize artifacts using CI-managed secrets; never place signing credentials in the repository.
5. Smoke-test the installed artifact, publish checksums and release notes, and retain a rollback artifact.

## Google sign-in

Deploy the compatible website before distributing Desktop. The website's
production build runs Prisma migrations before compiling. Preview builds skip
this step. Verify that `20261222150000_desktop_login_grants` was applied to
the intended database and both routes are served by the same deployment.

From the Desktop repository, run this check against the approved HTTPS origin.
It has no default target and uses no account or provider credentials.

```sh
node scripts/check-google-login.mjs https://staging.example.test
```

Replace the example origin for each environment. The check verifies the
browser page, then expects 401 with no session cookie and no caching from
both Google endpoints. The first POST omits the provider token. The second
uses a random, never-issued proof so that the API actually consults the
grant table. A missing migration, redirect on the exchange, unexpected
session or unavailable provider configuration must stop distribution.
A passing check cannot verify consent or a successful exchange.

In isolated staging, exercise the packaged app before release.

- Complete first and returning Google sign-in. For an existing email account,
  confirm that linking requires the owner's OTP and preserves the account ID.
- Cancel in the browser and in Desktop. Let a separate attempt time out.
  Check that retry and email OTP remain usable in each case.
- Restart after login and after logout. Switch between two test accounts
  with different libraries and Studio access. Check download entitlements.
- Record only build IDs, aggregate results and status codes. Keep callback
  URLs, session data and account identifiers out of evidence.

Use the reviewed production package for distribution. Verify its signature,
version and checksums separately from the unsigned staging package.
If the deployment regresses, pause distribution, keep email OTP available
and restore the last compatible build. Keep the additive table in place
while deployed clients may still use it.
