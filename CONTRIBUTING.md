# Contributing

## Repository policy

Our Gradle builds pull dependencies from the repositories configured in [`settings.gradle.kts`](./settings.gradle.kts). Do not add `repositories { }` blocks to any module-level `build.gradle` / `build.gradle.kts` files:

- `RepositoriesMode.FAIL_ON_PROJECT_REPOS` is enabled, so Gradle will reject extra repositories even if they compile locally.
- The CI workflow contains a guard step that scans tracked build files and fails fast with a clear error message when `repositories { }` is detected outside `settings.gradle.kts`.

If you need to add another repository (for example, to introduce a vendor-specific artifact), update the centralized lists under `pluginManagement { repositories { ... } }` and `dependencyResolutionManagement { repositories { ... } }` in `settings.gradle.kts`. Apply the same content filters that existing entries use so the Google Maven mirror remains scoped to the expected groups only.

## Local checks before a PR

Before opening or updating a PR, run `scripts/verify.sh pre-pr` in a trusted checkout
with Python 3.11+ after the project identity check. Confirm that the local base ref
is current. The command does not fetch. The optional `--plan` only previews the selection.

```bash
scripts/verify.sh pre-pr --plan
scripts/verify.sh pre-pr
scripts/verify.sh pre-pr --pg-test app-bot:com.example.bot.routes.GuestClubNewsPostgresIT
```

The default comparison uses the merge base of `origin/main` and HEAD. Use
`--base REF` for a different local reference. The candidate includes working
tree changes and visible untracked files. Resolve partial staging and conflicts
first. Check the printed selection before relying on the results. Before pushing,
match the tested files and modes to the final commit. Uncommitted fixes and
untracked helpers can hide failures in HEAD. For a mixed working tree, use
a separate clean checkout of the exact commit and run the project identity check there.

| Input | Additional local checks |
| --- | --- |
| Any diff | `git diff --check` on tracked changes. Both paths of a move participate in selection. |
| Mini App or a shared UI boundary in [lint-scope.py](scripts/lint-scope.py) | Copy Git-visible Mini App files into a temporary directory. Use the pnpm version in [lint.yml](.github/workflows/lint.yml) via Corepack or npx, frozen lockfile, lifecycle scripts disabled. Run typecheck, require a fresh passing Vitest report without skips, build and validate both generated and packaged assets. |
| Kotlin modules classified as backend | Check the Gradle launcher JDK major against [tests.yml](.github/workflows/tests.yml) and compile the affected modules' test classes. The wrapper uses offline resolution and strict verification. Prime the dependency cache with the usual verified build if needed. |
| SQL under `core-data/src/main/resources/db/migration/` | Run both existing Flyway smoke classes on H2 and PostgreSQL in Testcontainers. Docker is required. Require fresh JUnit reports with all expected cases passing exactly once, using the existing CI validator. |
| Explicit `--pg-test MODULE:CLASS` | Run one named PostgreSQL class in `app-bot` or `core-data` with the integration profile and require fresh JUnit results without skips. Have Docker available. External test database overrides are refused. |
| Scripts, workflows, deploy files or Gitleaks configuration | Check existing literal SHA-256 and Git blob pins in those trees, show dependent consumers, and run the relevant exact allowlist and release transport tests. No automatic re-signing. Check new, computed or ambiguous pins against the relevant domain validator. |

Commands for UI and JVM checks use child-only `CI=true`, `TZ=UTC` and
`LANG=LC_ALL=C.UTF-8`. The Node/ICU versions and runtime timezone are printed.
The Mini App job currently inherits Node from the runner. Its local `.nvmrc`
does not establish the runner version. Allow time for a first pnpm download.
For PATCH changes, mocks should preserve omitted fields. For time-sensitive
concurrency tests, set the fixture clock before enqueueing, exercise the actual
lock or barrier and check the state after release. Avoid sleeps as synchronization.

If a selected check fails or is unavailable, resolve it and recheck before pushing.
A green result covers only the selected checks.
The working tree can differ from the GitHub merge tree. Linux permissions,
filesystem case sensitivity, live clock scheduling, the full dependency graph,
both database profiles, coverage, selfcheck and the pinned secret scan retain
their normal gates. Keep the identity guard and Git environment intact.

## Dependency verification

Gradle dependency verification is enabled via [`gradle/verification-metadata.xml`](./gradle/verification-metadata.xml). If a dependency is upgraded or a new module is added, refresh the metadata locally and commit the updated file together with your change:

```bash
./gradlew --write-verification-metadata sha256 --refresh-dependencies help
```

The command re-resolves the dependency graph, recomputes checksums, and ensures CI can validate the artifacts downloaded from Maven Central and the Google mirror.

## Dependency versions

Avoid dynamic versions such as `1.2.+`, `latest.release`, `[1.2, 1.3)`, or `1.0-SNAPSHOT`. CI guard steps scan tracked `build.gradle*`, `settings.gradle*`, and `gradle/libs.versions.toml` files for these patterns (including plugin DSL blocks), so any of the following will fail before Gradle runs:

- dependency coordinates with a `+` suffix (`org.example:foo:+` or `version = "1.2.+"`),
- plugin declarations with `+`, `latest.release` / `latest.integration`, ranges, or `-SNAPSHOT`,
- version-catalog entries that rely on dynamic, snapshot, or ranged coordinates.

Pin explicit releases instead so dependency verification metadata stays deterministic and reviewable.

## Container supply chain

Images published to GHCR are built via [`docker-publish.yml`](.github/workflows/docker-publish.yml), signed with [cosign](https://github.com/sigstore/cosign) in keyless mode, and include SLSA provenance. To validate a released digest locally:

```bash
COSIGN_EXPERIMENTAL=1 cosign verify ghcr.io/nightconcierge/clubs_bot/app-bot@sha256:<digest>
COSIGN_EXPERIMENTAL=1 cosign verify-attestation \
  --type slsaprovenance \
  ghcr.io/nightconcierge/clubs_bot/app-bot@sha256:<digest>
```

Verification succeeds only if the signature matches the GitHub Actions OIDC identity for this repository.
