# setup-groundfog

GitHub Action that installs [groundfog](https://groundfog.dev), a local emulator for Google Cloud
(GCP), starts it in the background and exports the environment variables that point clients at it.

```yaml
jobs:
  test:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      actions: read # lets the post step read the job's result if the runner gives none
    steps:
      - uses: actions/checkout@v7
      - uses: groundfog-dev/setup-groundfog@v0
        with:
          services: gcs,pubsub,sql
          seed: test/emu-seed.yaml
      - run: go test ./...                # STORAGE_EMULATOR_HOST, PUBSUB_EMULATOR_HOST, … are set
      - run: groundfog tofu-provider --project my-project > infra/emu_provider.tf
```

The action:

1. Downloads `groundfog-<os>-<arch>` of the requested release and checks it against the release's
   `SHA256SUMS`. Before it uses any digest from `SHA256SUMS`, it verifies the release's signature
   (see [Signature verification](#signature-verification)). The binary is cached by its digest,
   and its directory is added to `PATH`.
2. Restores the container images (Cloud SQL's PostgreSQL, GKE's k3s, …) that an earlier
   successful job with the same release, platform and services saved, then `docker load`s them.
3. Runs `groundfog start --detach` with `services`, `seed` and `config`. It waits until every
   service is ready and the seed has been applied. Every listener picks a free port (`--port 0`),
   so parallel jobs on one runner don't collide. `CI=true` also turns on ephemeral state, JSON
   logs and instant long-running operations.
4. Exports `groundfog env` to `$GITHUB_ENV`: `GROUNDFOG_GATEWAY`, `STORAGE_EMULATOR_HOST`,
   `PUBSUB_EMULATOR_HOST`, the `CLOUDSDK_API_ENDPOINT_OVERRIDES_*` gcloud settings,
   `GROUNDFOG_SQL_<INSTANCE>` for seeded Cloud SQL instances, and so on. It also exports
   `GROUNDFOG_INSTANCE` and `GROUNDFOG_DATA_DIR`, so later `groundfog` commands in the job find the
   instance without flags.

The post step always runs. It does three things:

- **Diagnostics.** When the job failed, it uploads a workflow artifact with `groundfog.log`, the
  request log (`requests.json`), the resource dump (`resources.json`), `containers.json` with
  each container's log, `status.txt` and the GKE `kubeconfig`. To tell whether the job failed it
  reads the runner's `job.status` (`failure` and `cancelled` count as failed). Only when the
  runner gives no status does it read the job's steps through the API, which needs
  `actions: read`; the API's job list can lag a running job, so it is not the first source. It
  retries 5xx, 429, network errors and timeouts (3 attempts). When the result stays unknown it
  uploads the artifact anyway, with a notice that says why: the token lacks `actions: read`
  (HTTP 401, 403 or 404), the API kept failing (for example `HTTP 502 after 3 attempts`), or the
  job could not be found among the run's jobs.
- **Image cache.** After a successful job, it saves the images it pulled.
- **Stop.** It stops the instance.

## Inputs

| Input | Default | |
| --- | --- | --- |
| `version` | `latest` | Release tag, e.g. `v1.2.0` |
| `services` | all | Comma-separated services |
| `seed` | | Seed file applied before the instance reports ready |
| `config` | | `groundfog.yaml` config file |
| `instance` | `default` | Instance name; use one per instance when starting several in a job |
| `args` | | Extra `groundfog start` arguments, e.g. `--iam-mode enforce` |
| `wait-timeout` | `120s` | Readiness timeout |
| `binary` | | Use this groundfog binary instead of downloading a release |
| `download-url` | GitHub releases | Base URL of a mirror serving `<tag>/SHA256SUMS`, `<tag>/SHA256SUMS.sigstore.json` and `<tag>/groundfog-<os>-<arch>` |
| `verify-signature` | `true` | Verify the release's Sigstore signature on `SHA256SUMS`; `false` skips it (the binary is still checked against `SHA256SUMS`) |
| `cache` | `true` | Cache the binary and container images |
| `diagnostics` | `failure` | When to upload the diagnostics artifact: `failure`, `always` or `never` |
| `artifact-name` | `groundfog-<job>-<instance>-<os>-<arch>-<random>` | Name of the diagnostics artifact |
| `retention-days` | `7` | Retention of the diagnostics artifact |
| `token` | `github.token` | Used to resolve `latest` and, as a fallback, to read the job's result |
| `job-status` | `job.status` | Leave unset: the runner evaluates it when the post step runs |

Outputs: `version`, `gateway` (host:port), `data-dir`, `bin`.

## Signature verification

groundfog's releases are signed. The release workflow signs `SHA256SUMS` with keyless cosign and
publishes the Sigstore bundle as `SHA256SUMS.sigstore.json`. On every run, cache hits included,
the action fetches that bundle and verifies it against the exact bytes of `SHA256SUMS`, with
Sigstore's trusted root fetched through TUF. The signer must be exactly
`https://github.com/groundfog-dev/groundfog/.github/workflows/release.yml@refs/tags/<tag>` or,
for a release made before the repository moved from `linuxuser586/gcpemu`,
`https://github.com/linuxuser586/gcpemu/.github/workflows/release.yml@refs/tags/<tag>`, for
the tag being installed, issued by `https://token.actions.githubusercontent.com`. Past releases
keep the first signer, and this action accepts both. A bundle signed for another tag, another workflow or another repository is rejected.

- **v0.10.0 and later** are always signed. A missing bundle, a bad signature, a signer mismatch,
  or a failure to reach Sigstore or the release fails the step.
- **Releases before v0.10.0** are unsigned. When their bundle is missing the action logs a
  warning and checks only the `SHA256SUMS` digests, as before. When one is present, it is
  verified like any other.
- **`verify-signature: false`** skips fetching and verifying the bundle, with a warning. Use it
  on runners that can't reach Sigstore (`tuf-repo-cdn.sigstore.dev`), or with a mirror that
  doesn't serve the bundle. The binary is still checked against `SHA256SUMS`.
- **Mirrors.** A non-default `download-url` keeps verification on. The mirror must serve
  `<tag>/SHA256SUMS.sigstore.json` alongside `<tag>/SHA256SUMS`, or set `verify-signature: false`.
- **`binary`** is used as given: nothing is downloaded or verified.

Use `@v0` until v1.0.0: each `vX.Y.Z` release of this action moves its major tag `vX`, so
`@v0` follows the latest 0.x release. Pin a release such as `@v0.1.0`, or a commit SHA, for
reproducible builds. The action's versions are its own; `version` picks the groundfog release
it installs, and `version: latest` installs the newest one. The action installs groundfog
releases (v0.20.0 and later) only: for a gcpemu release, keep using
`linuxuser586/gcpemu/setup-gcpemu@v0`.

Runs on `ubuntu-24.04`, `ubuntu-24.04-arm` and `macos-latest` runners. Hosted macOS runners have
no container runtime, so only the in-process Services run there: GKE, Cloud SQL and Cloud NAT need
Docker on a Linux runner.

## Development

The runner executes `dist/` as it is, so it is committed. After changing `src/`, run `npm ci`,
`npm test` and `npm run build`, and commit `dist/`. CI fails when `dist/` doesn't match the
sources.

The build also writes `dist/THIRD-PARTY-NOTICES.txt`, the licence texts of the npm packages in the
bundles. It fails when a bundled package ships no licence file: add the text to `licences/`, with
its source in `licences/index.json`.

CI (`.github/workflows/ci.yml`) also runs the action end to end: it builds groundfog from the
head of `groundfog-dev/groundfog`, serves it as release `v0.0.0-selftest` (with
`verify-signature: false`, since it has no bundle) and uses the action with the fixtures in
`test/` (`check.sh` asserts the environment, seed and config). It also runs the action against
the latest groundfog release with verification on. The emulator's
own CI runs this action, pinned by SHA, against each of its commits.

Releases come from `.github/workflows/release.yml` on a `vX.Y.Z` tag: it checks `dist/`,
publishes the GitHub release and moves the `vX` tag. Then list it on Marketplace by hand: edit the
release on GitHub and tick **Publish this Action to the GitHub Marketplace**.

Commits need a DCO sign-off (`git commit -s`).
