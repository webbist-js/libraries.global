# Release helpers

`dev` is the integration branch. A PR from `dev` or a release branch into protected `main` releases production. There is no deployed dev environment during beta; pushes to `dev` run CI only.

## Publishing

`production-images.yml` triggers on a push to `main` or a manual retry from `main`. It requires the repository Actions variable `DO_IMAGE_PUBLISH_ENABLED=true`, then waits up to 55 minutes for CI, native analysis checks and the three CodeQL analyses on the exact merged SHA. Failed checks, forks, PR refs, other branches and superseded main commits cannot publish a deployable manifest.

The `production-images` environment must allow **main only**. Its secrets are `DO_CONTAINER_REGISTRY`, `DO_REGISTRY_USERNAME` and `DO_REGISTRY_TOKEN`. Grant only registry read/write access. Automatic publishing requires explicit owner approval to replace the existing per-run environment review with the protected-main merge review. Keep administrator bypass disabled. Use an expiring writer and record its renewal date privately; an expired credential stops publishing.

The four `git-<full SHA>` tags are reused on retries rather than overwritten. Worker builds use a committed context with `apps/ui` excluded, as required by its Dockerfile. Native analysis uses its own bounded build context, excluding datasets and runtime credentials. Registry login diagnostics are suppressed, derived credentials are masked and the temporary Docker configuration is removed after every run.

`image-manifest.mjs` writes a schema-3 artifact with the repository, full source commit and four relative references: `ui@sha256:...`, `strapi@sha256:...`, `worker@sha256:...` and `analysis@sha256:...`. Schema-2 manifests remain readable for recovery of earlier releases. The public artifact omits the private registry prefix. `publish-manifest-check.mjs` publishes the same JSON in the **Production image manifest** check, tied to the exact Actions run and attempt. This lets the server read public metadata without a GitHub token or downloading executable source.

## Server promotion

An operator installs `pull-release.py` on the host and adapts the supplied systemd service, timer and JSON examples. The installed script is reviewed operator code; it does not update itself from the branch it polls. Keep the private configuration and a separate read-only registry login on the host, outside the build context. Start with `enabled=false` and use `--check` to inspect readiness.

The example timer polls every two minutes; operators choose the installed interval to respect API budgets. It verifies the current main head, exact commit checks from GitHub Actions app ID 15368, and the successful `production-images.yml` run on main. It validates service names/digests and checks image architecture, non-root user and revision before changing `release.env`. A newer merge supersedes an older candidate.

Each release preserves the prior image selection and private runtime/configuration files. Compose starts the UI, CMS and two sync workers with a health gate. When `ANALYSIS_IMAGE` is selected, it also enables the `analysis` profile for native analysis and its queue worker, using the native image and shared worker image respectively; the agent verifies their running image IDs/revision and configured HTTPS/HTTP smoke probes. Runtime flags remain unchanged. On failure it restores the prior selection, runs the health gate again and records the failed candidate to prevent repeated promotion. Registry/network failures before switching leave the current release alone and can retry later. Stop the timer before an operator rollback or manual promotion, then update the verified source baseline before restarting it.

Before the first schema-3 promotion, an operator must install the reviewed agent version and prepare the private Compose analysis profile, credentials, health probes and checksummed datasets. Native analysis must remain private, run as the `analysis` user, and have explicit CPU, memory and cache limits. The queue worker runs as `node`. Keep runtime environment files and dataset acceptance evidence outside Git. The agent does not provision these resources or infer readiness from an image build. The Compose file must also parse with an earlier release selection that has no `ANALYSIS_IMAGE`. Keep any disabled-profile image default pinned to an existing release digest. Rollback stops the new analysis services before restoring a release that predates them.

CMS, worker, native analysis, shared package, dependency, auth and billing changes require a host-only `accepted-releases/<full SHA>.json` record. The record must contain `commit`, `previous_commit`, the exact public `images`, a `verified_backup` reference, and `isolated_data`/`rollback` set to `passed`. Renamed paths and truncated/divergent comparisons also require acceptance. Ordinary UI releases preserve the current database and runtime settings and use the existing provider recovery policy. This does not authorize exporting production records to new destinations.

The beta publisher and host agent are active. A new installation must still install the reader, accept the recovery policy and verify a first publish/promotion/rollback. Preserve accepted manifests outside the 14-day Actions retention window. The timer must be disabled when switching production manually. A later dev environment needs its own configuration, credentials and trigger; do not point it at production.

## Verification

```sh
pnpm exec eslint scripts/release/*.mjs
node --test scripts/release/*.test.mjs
python3 -m unittest discover -s scripts/release -p 'test_*.py'
```

`check-public-files.mjs` rejects private operational paths and credentials from the Git index. Host inventories, runtime secrets, recovery records and promotion commands belong in private operator documentation.

## CMS maintenance

When configured CMS cron is off, install the reviewed `cms-maintenance.py` and
adapt its service/timer examples. A protected environment file supplies
`APP_PUBLIC_URL` and `CRON_SECRET`; neither belongs in command arguments or Git.
The timer runs every minute. The CMS records each job's successful completion and
retries failed phases independently. Mobile live stop/prune jobs remain owned by
the existing plugin scheduler; maintenance observes their receipts without
registering a second scheduler.

After deployment, run maintenance and verify `/api/health`, including successful
mobile plugin receipts, before setting `CMS_MAINTENANCE_REQUIRED=true`. With that
flag, stale or failed receipts return HTTP 503. Enable the same flag on the CMS to send a daily-deduplicated missed-run alert
through the existing private operational notification channel. Verify both its
queued event and delivery; also include this endpoint in external health monitoring. An active timer
alone is insufficient acceptance evidence. Do not enable a health gate before
its first successful run.

Expanded account/Staff/checkout analytics additionally require
`ANALYTICS_NOTICE_REVISION=2.0-dashboard` after the matching published notices have
been read back. Public analytics still require the existing environment and
consent gates. Live confirmation requires a dedicated, matching
`MOBILE_LIVE_STEPUP_SECRET` on both servers; it never falls back to the bridge key.
Bridge-key rotation can accept the previous key until an explicit
`STRAPI_BRIDGE_PREVIOUS_VALID_UNTIL`, capped at one day; remove the overlap after
both senders use the new key.

## Production storage limits

On a host provisioned with the release agent configuration, run
`scripts/release/storage/install.sh` as root **before updating the pull agent**.
The installer provisions the Compose override, the volatile 64 MiB journal,
and both systemd timers. The agent includes the override during deployment and
rollback. The UI image disables ISR disk writes for standalone builds and uses
a 50 MiB memory cache. Compose mounts the UI root read-only and gives its cache
directory a 128 MiB tmpfs. Keep the existing startup override when rolling back
to an image built before the ISR setting was included.

The daily 02:15 UTC database backup validates a temporary PostgreSQL archive
before atomically replacing the retained dump. A failed backup preserves the
previous one. The hourly cleanup shares the release lock, preserves images
referenced by containers, and removes completed acceptance dumps after a newer
scheduled backup exists and the acceptance dump is at least a day old.
Verify both timers with `systemctl list-timers 'libraries-global-*'`.
