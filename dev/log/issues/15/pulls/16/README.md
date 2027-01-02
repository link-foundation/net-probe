# Dependency review for issue 15 and PR 16

Snapshot on 2027-01-02 against main 5393c54. The [issue](https://github.com/link-foundation/net-probe/issues/15) has one follow-up asking for a fresh check of main and no sub-issues. The initial PR had no review findings. No merge, release or deployment is part of this change.

## Requirements, decisions and verification

| Requirement | Plan and implementation | Evidence or remaining gate |
| --- | --- | --- |
| Retain Dependabot merges 1, 2, 5, 6, 7, 8, 14 | Resolve from the merged base and update every affected consumer. Keep the status and release gates. | Run workflow policy, Changesets schema, Deno synchronization, offline helpers, release lock and fresh merge tests. |
| Supersede conflicting PR 4 | Resolve ESLint 10.17.0 with current dependencies. Drop redundant root glob and minimatch overrides. Preserve seven-day cooldown for future updates. | Root lock, ESLint and [Dependabot report](https://github.com/dependabot/dependabot-core/issues/15937#issuecomment-8302969166). |
| Inventory direct, development, optional and transitive packages | Query npm latest per unique package, refresh direct ranges across majors, regenerate npm locks and resolve Deno from a clean graph. | [Root](root.md), [artifact action](artifact.md), [app and local adapter](example.md), [Deno](deno.md). Each row groups all installed versions. Removed entries have no candidate. |
| Resolve version differences | Keep the newest releases allowed by each upstream consumer when a major changes its API. The tables identify parent requirements. Do not globally force incompatible exports. | ESLint consumes cross-spawn 7 while command-stream imports the named spawnSync export from 8. The offline command tests exercise both successful and failed commands. |
| Review migration guides, remove obsolete workarounds and raise floors | Adopt semver comparison including numeric prereleases. Use Node 26 in CI and npm 12 for publication. The major changeset raises the package floor to 24.15. | setup-npm tests, package size, release dry run and runtime matrix. |
| Inspect Python and shell | Python application and experiment imports are standard library only. The shell tools use isolated Python installs. No application requirements file or Python lock is missing. | Compile Python, run experiments/test-path-probe.py, ShellCheck all tracked scripts and hooks, and run both workflow audits. Replace grep -q pipelines under pipefail with here strings. |
| Update actions, containers and periodic checks | Check workflow and composite references, verify download checksums, update both preview jobs together and cover all npm directories, pip, Docker and Actions weekly. | Action version tests, preview checksum negative test, status coverage, zizmor and example workflows. FROM scratch has no packages or version. |
| Build, test, lint, audit and preserve behavior | Run all three npm audits, fatal-deprecation archive and desktop probes, Vite build, native project generation, sync and runtime suites. Keep all assertions and existing manual platform gates. | PR checks are revision-specific. Native mobile compilation needs Android SDK and Xcode 27. Post-merge main validation requires an authorized merge. |
| Report reusable fixes upstream | Search for existing reports and contribute reproduction evidence. Keep scoped overrides pending upstream releases. | See upstream links below and in PR 16. |

## Failure evidence

Line numbers refer to the complete gh run view --log download for each run.

- [Main checks and release](https://github.com/link-foundation/net-probe/actions/runs/53229612551) ended in failure after the issue comment. Line 3698 reports a stale frozen Deno lock. Line 5460 reports missing spawnSync. Line 5935 reports stale zizmor expectations. Line 5953 compares config schema 4.0.1 against installed 4.1.0. The root audit also flagged GHSA-rfgr-cjwv-66j6 through command-stream. The new graph resolves semver 7.8.6.
- [Workflows](https://github.com/link-foundation/net-probe/actions/runs/53229451566) line 146 rejects action 0.9.2 with analyzer 1.30.1. Update the explicit pair, the reproduction command and mismatch tests together.
- [ESLint recreation](https://github.com/link-foundation/net-probe/actions/runs/53229479551) line 318 reports ETARGET for minimatch ^11.0.33 before December 26. The age cutoff applied even to dependencies already required by main.
- [Earlier security run](https://github.com/link-foundation/net-probe/actions/runs/50511877195) line 2916 flagged Vite GHSA-p4f5-76q4-ffq7. The graph prerequisite could not confirm repository settings. [Main security](https://github.com/link-foundation/net-probe/actions/runs/53229612371) subsequently passed. Keep graph checks enabled.

## Tool and container inventory

Versions come from GitHub release tags, npm dist-tags, Node distribution metadata, PyPI and Microsoft Container Registry. Full action SHAs remain where required. CodeQL uses the action tag rather than the separate bundle tag.

| Dependency | Before | Release selected |
| --- | --- | --- |
| Node | 24.x | 26.15.1 stable, excluding 27 alpha |
| npm publication | 11 | 12.2.3 minimum on 12 |
| Bun | 1.x | 1.5.0 |
| Deno | 2.x | 2.9.10 |
| Temurin | 21 | 25 LTS for Android Gradle |
| [Python](https://www.python.org/downloads/release/python-3153/) for ShellCheck and pipx environments | runner default | 3.15.3 |
| [Rust compiler](https://static.rust-lang.org/dist/channel-rust-stable.toml) for the gated example | runner default | 1.101.0 minimal profile |
| [actions/setup-python](https://github.com/actions/setup-python/releases/tag/v7.1.0) | absent | 7.1.0 |
| shellcheck-py | 0.11.0.1 | 0.12.0.1 |
| zizmor | 1.30.1 | 1.34.0 |
| Secretlint | 14.0.0 | 15.5.0 |
| browser-commander | 0.8.1 | 0.38.0 |
| Playwright npm and noble image | 1.59.1 | 1.66.1 |
| GitHub CLI | 2.103.3 | 2.108.0 |
| lychee | 0.24.2 | 0.25.0 |
| rhysd/actionlint image | 1.7.12 | 1.7.12 |
| JavaScript-first image | scratch | scratch |
| actions/cache save and restore | 6.1.0 | 6.1.0 |
| actions/checkout | v7 | 7.0.1 |
| actions/configure-pages | v6 | 6.0.0 |
| actions/dependency-review-action | v5 | 5.0.1 |
| actions/setup-java | v6 | 6.3.0 |
| actions/setup-node | v7 | 7.2.0 |
| android-actions/setup-android | 4.0.4 | 4.0.4 |
| denoland/setup-deno | 2.0.5 | 2.0.5 |
| docker/build-push-action | v7 | 7.4.0 |
| docker/login-action | v4 | 4.8.0 |
| docker/metadata-action | v6 | 6.2.0 |
| docker/setup-buildx-action | v4 | 4.4.1 |
| github/codeql-action init, autobuild and analyze | v4 | 4.39.7 |
| oven-sh/setup-bun | 2.2.0 | 2.2.0 |
| peter-evans/create-pull-request | 8.1.5 | 8.1.6 |
| zizmorcore/zizmor-action | 0.9.2 | 0.10.0 |

## Migration and component research

- [Vite 7](https://v7.vite.dev/guide/migration) and [8](https://vite.dev/guide/migration) change browser defaults and use Rolldown and Oxc. [React plugin 6](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/CHANGELOG.md) needs no Babel configuration here. Remove esbuild install approval. The example already uses createRoot as required by [React 19](https://react.dev/blog/2024/04/25/react-19-upgrade-guide).
- [Capacitor 8](https://capacitorjs.com/docs/updating/8-0) and [9](https://capacitorjs.com/docs/updating/9-0) regenerate platform projects from the web build. There are no tracked native templates or Cordova plugins to migrate. The [Electron 44 and 45 changes](https://www.electronjs.org/docs/latest/breaking-changes) affect preload shims and sandbox behavior. The example uses no removed renderer shims.
- [npm 12](https://github.com/npm/cli/releases/tag/v12.0.0) changes lifecycle approvals and JSON output. Validate the actual pack report and every install script. [Secretlint 15](https://github.com/secretlint/secretlint/blob/HEAD/docs/migrations/v14-to-v15.md) adds preset rules and changes glob processing. Run the tracked-file scanner with the new CLI.
- [Dependabot cooldown](https://github.com/dependabot/dependabot-core/issues/15937#issuecomment-8302969166) and [ASAR glob](https://github.com/electron/asar/issues/396#issuecomment-8302969870) received updated evidence. Existing reports cover [artifact extraction](https://github.com/actions/toolkit/issues/2003), [archive glob](https://github.com/archiverjs/archiver-utils/issues/208), [temp cleanup](https://github.com/bruce/node-temp/issues/100), [Windows installer](https://github.com/electron/windows-installer/issues/611) and [builder dependencies](https://github.com/electron-userland/electron-builder/issues/10683). Keep zip.js for CRC and safe extraction, and the narrow fs.rm adapter for temp callbacks. [Template PR 427](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/pull/427) provides related migration evidence. Renovate could group updates, but weekly Dependabot already covers the requested directories.
