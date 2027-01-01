# net-probe

See which addresses your computer uses, what public services see, and where a path slows down. One command prints a short summary. JSON keeps every observation and conflict for later comparison.

## Quick Start

Use Node.js 24 and npm. From this checkout run `npm ci`, then `node bin/net-probe.js --offline`. To put both the CLI and the Python adapter on your machine, run `npm install --global .` from the checkout.

```sh
net-probe --offline
net-probe
net-probe --fields external,geo --services ipify,ipwho.is
net-probe --json --trace --target 1.1.1.1
net-probe --offline --ip 192.0.2.1 --mmdb City.mmdb --mmdb ASN.mmdb --json
net-probe --lino --verbose
```

**Privacy**. The default command contacts public IP and geolocation services. They see the source address. Team Cymru DNS requests include the address being looked up. Tracing sends probes to the destination and queries providers about public responders. Use `--offline` to prevent all these requests. Reports and verbose logs can identify a network. Review them before sharing.

Example with synthetic data from `node --import ./experiments/net-probe-fixture.mjs bin/net-probe.js`

```text
lan  10.0.0.2/24 (private)
Route  10.0.0.1 via lan
DNS    10.0.0.1
Public 1.1.1.1 ipify, ipwho.is, ipapi.co
Geo    Sample · ZZ · AS64500
```

## Configuration

| Option                                              | Behavior                                                                                                                                                                                                                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--fields local,external,geo,observations,trace`    | Select top-level sections. JSON always includes `schemaVersion`. Local-only selection skips providers. Trace requires explicit opt-in.                                                                                                                                            |
| `--services ipify,ipwho.is,ipapi.co,cymru,geolite2` | Select providers. These are the defaults, with GeoLite2 active when files are supplied. The optional free `ip-api.com` provider sends cleartext HTTP and has usage restrictions. Check service terms, especially for commercial use.                                              |
| `--ip IP`                                           | Use a known IPv4 or IPv6 address for lookup. This skips self-discovery and leaves `external.ip` null.                                                                                                                                                                             |
| `--offline`, `--mmdb FILE`                          | Read trusted local GeoLite2 City, Country or ASN files. Repeat the flag for multiple databases. Supply your own licensed databases and a known address behind NAT. The tool can also use a globally routable interface address. A local database cannot discover a NAT egress IP. |
| `--trace`, `--target IP`                            | Trace one literal address, default 1.1.1.1. Requires traceroute, traceroute6, Windows tracert or JSON-capable MTR. Allow up to 95 seconds for traceroute plus annotation time. Offline mode suppresses traces.                                                                    |
| `--timeout MS`                                      | Per-provider deadline from 1 to 60000 ms. Defaults to 1100 ms, with a 350 ms cap for Cymru.                                                                                                                                                                                       |
| `--json`, `--lino`                                  | Choose JSON or lossless Links Notation. Default text shows up to four addresses.                                                                                                                                                                                                  |
| `--verbose`                                         | Print timings and failures to stderr. Partial results exit successfully. Invalid arguments exit with code 1.                                                                                                                                                                      |
| `--configuration FILE`                              | Explicit .lenv settings such as `OFFLINE: true`, one per line. CLI flags take precedence. See [the example](examples/net-probe.lenv).                                                                                                                                             |

For an optional DNS cross-check, use `--fields external,observations --services ipify,google-dns4,google-dns6`. These two discovery providers query Google's authoritative servers directly over IPv4 and IPv6 using unencrypted DNS. This can bypass a configured DNS resolver. Use only where allowed. A network can intercept the query, and DNS and HTTPS can exit through different addresses. Inspect each service's observation. Offline mode and `--ip` skip DNS discovery.

By default the first three services run concurrently. The most frequently reported public address wins, with ties broken in provider registration order. Each field is voted on separately using only observations for that address. An exclamation mark identifies competing values and their sources. IP geolocation is approximate. A plurality can be wrong, and independently selected fields may describe different places. The report retains the original normalized evidence. HTTP 429 responses trigger per-service cooldowns in the current process. Lookups are shared within a report. There is no persistent cache.

The local report lists IPv4 and IPv6 default routes, with IPv4 first and lower metrics first within each family. The compact summary shows the first route available. Windows reports an interface address for IPv4 and an interface index for IPv6. Policy routing may choose a different route for a specific destination.

The [JSON Schema](src/report.schema.json) describes v1 and its projections. A full report contains `local`, `external`, `geo`, `observations` and `trace`. Unavailable facts are null. A trace retains TTLs, RTT samples (null for timeouts), sent and received counts, last successful RTT, minimum, mean, maximum, jitter, loss and all responders with ASN and location fields. The text shows the mean and, when it varies, the range in parentheses. Traceroute jitter is the mean absolute change between successive replies. MTR supplies its own aggregate statistics and an empty sample array. `targetResponded` says whether the destination address appeared among responders. It is null when no hops were measured. Silent hops have no responders. Private addresses stay out of remote lookups. Missing binaries or interrupted traces appear in `trace.error`. Routers can rate-limit replies, so missing responses alone cannot prove forwarding loss.

## Compare direct and VPN internet access

Use this mode when a connection drops and you want to know whether the same destination still works outside the tunnel. It requires Python 3.9+ on PATH (`python3` on Linux/macOS, `python` on Windows) and two distinct interfaces. Use the OS names recognized by Python's `socket.if_nameindex()`. The example assumes `eth0` is the direct link and `tun0` is the VPN. The program cannot verify those roles.

**The direct probe deliberately contacts the destination outside the VPN.** Use it only where your network policy permits that traffic. Both endpoints can observe their respective source addresses. The tool leaves routes and VPN settings alone. A kill switch or policy routing can block a path. There is no fallback to the default interface, DNS lookup, HTTP request, public IP lookup or geolocation request in this mode.

```sh
net-probe --monitor --direct eth0 --vpn tun0 --log-file access.lino
net-probe --monitor --direct eth0 --vpn tun0 --target 1.1.1.1,8.8.8.8 --interval 10000 --count 6 --json
```

For each literal IP, both sockets connect concurrently on TCP port 443 and verify TLS against the IP using the local trust store. Choose endpoints with certificates covering their IPs. Up to four comma-separated targets run in order. The default is 1.1.1.1. Each path has a combined TCP and TLS deadline of 3000 ms (`--timeout`, 1–60000 ms). The next round starts after the last target plus `--interval` milliseconds (default 30000). Use Ctrl-C to finish the current pair and stop, or supply a positive `--count` of rounds. Snapshot flags such as `--offline`, `--fields` and `--trace` cannot be combined with monitoring. See the [example profile](examples/monitor.lenv).

| Outcome               | What to investigate                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `both-up`             | Both verified handshakes worked. Compare times and check other targets if applications still fail.                  |
| `vpn-only-failure`    | The direct handshake worked. Check the tunnel, VPN route, filtering and exit provider.                              |
| `direct-only-failure` | The tunnel worked. Check direct routing, VPN kill switch, ISP path and destination policy.                          |
| `both-failed`         | Check another independent target, the local link, gateway and ISP. A common destination failure can look identical. |
| `inconclusive`        | At least one interface was missing or could not be bound. Check names, permissions and tunnel state.                |

A TCP success followed by a TLS failure means the socket connected. Check certificate trust and endpoint compatibility. Use repeated results across targets to narrow the fault. No outcome proves which provider caused it. A VPN can depend on the same ISP link.

Each [v1 measurement](src/measurement.schema.json) is appended to `net-probe.lino` or `--log-file FILE` before display. The file uses one Links Notation object per line (`decodeLine` from `lino-objects-codec`). `--json` streams newline-delimited JSON to stdout and `--lino` prints the log records. The file always contains Links Notation. Each row has a UTC start time, round number, target, current and previous status, interface names and indices, failure stage, timings and counters. Counters start fresh per process, path and target. Interface setup failures are excluded from attempts. Missing connections remain visible in the log. Use a readable, writable file with one writer and rotate between runs. On restart, the writer checks the last byte and inserts a line break if needed. This preserves complete rows but cannot reconstruct a truncated measurement. Keep these logs private. A log or adapter launch error stops the command.

Try a simulated VPN outage from the checkout without external traffic, then compare the success times and failure counts across the file.

```sh
node --import ./experiments/net-probe-fixture.mjs bin/net-probe.js --configuration examples/monitor.lenv --interval 1 --count 3 --log-file demo.lino
node examples/monitor-summary.mjs demo.lino
```

For each path the summary includes `failingSince` for an ongoing failure and `lastRecovery` for the last observed recovery. Its `elapsedMs` runs from the first failed sample to the next successful sample. The actual disruption can begin or end between checks. A missing interface, skipped sequence number, clock reversal or restart breaks the sequence.

JavaScript exposes an async iterator. Pass an `AbortSignal` to stop during the interval, or break out of the loop. Python exposes a generator with the same records.

```js
import { monitor } from '@link-foundation/net-probe';

for await (const row of monitor({
  direct: 'eth0',
  vpn: 'tun0',
  count: 3,
  logFile: 'access.lino',
})) {
  console.log(row.timestamp, row.status);
}
```

```python
from src.net_probe import monitor

for row in monitor(direct="eth0", vpn="tun0", count=3, log_file="access.lino"):
    print(row["timestamp"], row["status"])
```

## Library

```js
import { gather, toLino } from '@link-foundation/net-probe';

const report = await gather({ offline: true });
console.log(report.local.routes);
console.log(await toLino(report));
```

`probe` aliases `gather`. Use arrays for `fields`, `services` and `mmdb`. Add trusted providers via `extraProviders`. Each has a unique `name`, optional `timeout`, and `discover` (self) or `lookup` (specific IP) capabilities. Implement `query({ ip, signal })` returning an IP and available evidence. Honor cancellation. Only mark an adapter `offline: true` if it never contacts the network. See [types](src/index.d.ts) and [the comparison and design study](dev/log/issues/9/pulls/10/README.md).

From the repository root with dependencies installed, Python 3 can call the same library through the packaged Node CLI. From elsewhere add the installed package's `src` directory to `PYTHONPATH` and import `net_probe` directly.

```python
from src.net_probe import gather

print(gather(offline=True, fields=["local"])["local"]["dns"])
```

The remaining sections describe the development pipeline and the independent calculator example retained from the project template.

### Development

```bash
# Install dependencies
bun install

# Run tests
bun test --timeout 30000

# Or with other runtimes:
npm test
deno test -A --parallel

# Lint code
bun run lint

# Format code
bun run format

# Check all (lint + format + file size)
bun run check

# Build the universal React example app
npm install --prefix examples/universal-app
npm run example:web:build
npm run example:desktop:package

# Try the CLI locally
node bin/example-package-name.js add 2 3
```

## Project Structure

```
.
├── .changeset/           # Changeset configuration
├── .github/workflows/    # GitHub Actions CI/CD
├── .husky/               # Git hooks (pre-commit)
├── examples/             # Usage examples
│   └── universal-app/    # React + GitHub Pages + Electron + Capacitor app
├── scripts/              # Build and release scripts
├── src/                  # Source code
│   ├── index.js          # Main entry point
│   └── index.d.ts        # TypeScript definitions
├── tests/                # Test files
├── .eslintrc.js          # ESLint configuration
├── .prettierrc           # Prettier configuration
├── bunfig.toml           # Bun configuration
├── deno.json             # Deno configuration
└── package.json          # Node.js package manifest
```

## Design Choices

### Multi-Runtime Support

This template is designed to work seamlessly with all major JavaScript runtimes:

- **Bun**: Primary runtime with highest performance, uses native test support (`bun test`)
- **Node.js**: Alternative runtime, uses built-in test runner (`node --test`)
- **Deno**: Secure runtime with built-in TypeScript support (`deno test`)

The [test-anywhere](https://github.com/link-foundation/test-anywhere) framework provides a unified testing API that works identically across all runtimes.

### Package Manager Agnostic

While `package.json` is the source of truth for dependencies, the template supports:

- **bun**: Primary choice, uses `bun.lockb`
- **npm**: Uses `package-lock.json`
- **yarn**: Uses `yarn.lock`
- **pnpm**: Uses `pnpm-lock.yaml`
- **deno**: Uses `deno.json` for configuration

CI uses the committed npm and Deno lockfiles.

### Universal App Example

The template includes `examples/universal-app`, a Vite React app that imports
`add` and `multiply` from `src/index.js` and renders a visual calculator UI.
The same static build is used by:

- GitHub Pages (`npm run example:web:build`)
- Electron desktop packaging (`npm run example:desktop:package`)
- Capacitor Android/iOS sync (`npm run example:mobile:sync`)

The example app has its own `package.json` and lockfile so template users can
opt into the frontend stack without adding React, Electron, or Capacitor to the
library package itself.

See [examples/universal-app/README.md](examples/universal-app/README.md) for
local web, desktop, Android, and iOS testing instructions.

### Code Quality

- **ESLint**: Configured with recommended rules + Prettier integration
- **Prettier**: Consistent code formatting
- **Husky + lint-staged**: Pre-commit hooks ensure code quality
- **File size limit**: Files must stay under 1500 lines for maintainability (enforced via ESLint and CI)

### Release Workflow

The release workflow uses [Changesets](https://github.com/changesets/changesets) for version management:

1. **Creating a changeset**: Run `bun run changeset` to document changes
2. **PR validation**: CI checks for valid changeset in each PR
3. **Automated versioning**: Merging to `main` triggers version bump
4. **npm publishing**: Automated via OIDC trusted publishing (no tokens needed)
5. **Optional Docker Hub publishing**: When configured, waits for the exact npm version and tags the Docker image with that version
6. **GitHub releases**: Auto-created with formatted release notes

> **First release of a brand-new package**: OIDC trusted publishing cannot
> create a package that does not exist yet (the first publish fails with
> `E404`, because a trusted publisher can only be configured for an existing
> package). To bootstrap, add a repository secret named `NPM_TOKEN` (a
> granular/automation token with publish access). The release workflow passes
> it as `NODE_AUTH_TOKEN` automatically. Once the package exists and OIDC
> trusted publishing is configured on npmjs.com, the token becomes optional and
> can be removed.

#### Manual Releases

Two manual release modes are available via GitHub Actions:

- **Instant release**: Immediately bump version and publish
- **Changeset PR**: Create a PR with changeset for review

### CI/CD Pipeline

The GitHub Actions workflow (`.github/workflows/release.yml`) implements a fast-fail pipeline:

**Fast checks** (~7-30s each, run first for fastest feedback):

1. **Test compilation**: Syntax-checks all `.mjs` files with `node --check`
2. **Lint, format & secrets scan**: ESLint, Prettier, jscpd, and [secretlint](https://github.com/secretlint/secretlint) for credential leak detection
3. **File line limits**: Enforces the 1500-line limit on JavaScript (`.js`, `.mjs`, `.cjs`) and Markdown (`.md`) files plus `release.yml`
4. **Changeset check**: Checks for an added changeset when required
5. **Version check**: Blocks manual version changes in `package.json`
6. **Documentation validation**: Checks required doc files (doc line limits are enforced by the file line limits check)

**Slow checks** (only run after all fast checks pass):

7. **Test matrix**: 3 runtimes × 3 OS = 9 test combinations
8. **Broken link checks**: Validates all links in Markdown/HTML files (separate workflow)

**Release** (on merge to main):

9. **Changeset merge**: Combines multiple pending changesets at release time
10. **Release**: Automated versioning and npm publishing
11. **Optional Docker publish**: Publishes Docker Hub `latest` and npm-version tags after the npm package is visible

#### Reasonable Timeouts

Every CI job declares an explicit `timeout-minutes` so hung steps fail
in minutes instead of reaching the GitHub Actions default of six hours.
Fast checks use 5-10 minute caps, release jobs use 50 minutes, and the
link checker uses 10 minutes for external network variance.

That cap is a backstop, never the deadline: GitHub reports a job it
kills as **cancelled**, not **failed**. Long steps therefore own an
explicit budget via `scripts/run-with-budget-warning.sh`, which warns at
70% of the budget and fails the step with exit code 124 when it expires.
See [CI-TIMEOUT-BUDGETS.md](docs/CI-TIMEOUT-BUDGETS.md).

Individual tests are also capped inside supported runners:
`npm test` runs `node --test --test-timeout=30000`, and the CI Bun
runner uses `bun test --timeout 30000`. Both bound a _single test_, not
the suite, which is why the suite budget above exists. Deno does not
provide a single global per-test timeout flag, so Deno tests are
protected by their step budget and the matrix job backstop.

See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for detailed explanations of each practice.

#### Hosted Runner Capacity

GitHub sometimes cannot hand out a hosted runner, most often macOS arm64. It
then gives up with "The job was not acquired by Runner of type hosted even
after multiple attempts", and the job ends cancelled or failed with no runner
and no steps. No code ran, so the template treats it as infrastructure:

- Every `Pipeline Status` gate stays red, because nothing was tested, and adds
  a `Hosted runner not acquired` annotation naming those jobs. The gates get
  `actions: read` to list the run's jobs.
- `.github/workflows/rerun-unacquired.yml` (`scripts/rerun-unacquired.mjs`)
  reruns the failed jobs of such a run, and with them the gates and the
  release, at most twice. It never reruns a run in which a job failed after
  running steps, a run someone already reran, or a run a newer run of the same
  branch supersedes. `workflow_run` only fires for this file on the default
  branch.

The macOS legs stay required: a release is only published when every runtime
on every OS passed. If a fork does not need macOS to release, it can mark the
leg `continue-on-error`, at the cost of `needs.test.result` reporting success
when that leg fails.

#### Robust Changeset Handling

The CI/CD pipeline is designed to handle concurrent PRs gracefully:

- **PR Validation**: Only validates changesets **added by the current PR**, not pre-existing ones from other merged PRs. This prevents false failures when multiple PRs merge before a release cycle completes.

- **Release-time Merging**: If multiple changesets exist when releasing, they are automatically merged into a single changeset with:
  - The highest version bump type (major > minor > patch)
  - All descriptions preserved in chronological order

This design decouples PR validation from the need to pull changes from the default branch, reducing conflicts and ensuring that even if CI/CD fails, all unpublished changesets will still get published when the error is resolved.

### Deploying the example app

The `example-app.yml` workflow deploys the universal example app to GitHub
Pages on every push to `main`. Before the first run on `main` in a new
repository created from this template, open **Settings → Pages** and set
**Source = GitHub Actions**. This is a one-time manual step and cannot be
configured from a workflow because the Pages source defaults to
_Deploy from a branch_. Without it, the `pages-deploy` job fails with
`Get Pages site failed` or a permanent `Creating the Pages deployment failed`
error. After flipping the source, the workflow
provisions the Pages site on its first run.

### Auto-regenerated preview screenshots

The same `example-app.yml` workflow contains a `preview-regen` job that boots
the built example app in a headless Chromium via
[`browser-commander`](https://www.npmjs.com/package/browser-commander) +
Playwright and writes fresh screenshots to
`docs/screenshots/example-app/example-app-{locale}-{theme}.png` on every
push to `main` (and on `workflow_dispatch`). Any drift is committed back to
`main` so README/site images never go stale between releases. Screenshot-only
pushes do not match this workflow's path filter, while a protected-branch
fallback PR remains eligible for its required checks. The job runs in the
official Playwright container with the browser already installed, avoiding CI
stalls from live Chromium downloads.

The same script is available locally:

```bash
npm install --prefix examples/universal-app
npm run example:web:preview-images
# Verbose probe of <html data-theme>, <html lang>, and PNG signatures:
PREVIEW_VERBOSE=1 npm run example:web:preview-images
```

The matrix defaults to `{en, ru} × {light, dark}`. The shipped example app
has no localization or theme toggle yet, so every cell currently renders
the same UI — when a fork adds either, the matrix produces real per-cell
variants without script edits.

### Broken Link Checker

The link checker workflow (`.github/workflows/links.yml`) validates all links in Markdown and HTML files:

1. **Detection**: Uses [lychee](https://github.com/lycheeverse/lychee-action) to scan all `*.md` and `*.html` files
2. **Web Archive fallback**: For any broken links found, automatically checks the [Wayback Machine](https://web.archive.org) for archived versions
3. **Actionable suggestions**: Reports one of three outcomes for each broken link:
   - **Archived**: Suggests the Web Archive URL as a replacement
   - **Not archived**: Clearly reports the link is unrecoverable
4. **Scheduled checks**: Runs weekly to catch links that break over time (even if no files changed)
5. **Issue creation**: On scheduled runs, creates a GitHub Issue with the full broken links report

Add regex patterns to `.lycheeignore` to exclude URLs from checks (e.g., local dev URLs, example.com, known rate-limited sites).

### Protected-Branch Release Pull Requests

If `main` requires pull requests and the `Pipeline Status` check, the release
and instant-release jobs can use their built-in `GITHUB_TOKEN` to open a release
PR. Enable **Allow GitHub Actions to create and approve pull requests** in
repository Actions settings. The helper verifies that the version commit is a
direct child of the validated workflow SHA and contains only package metadata
and consumed changesets. It then creates a successful `Pipeline Status` check
on that exact commit, linked to the validating run, waits for every required
check, and merges the PR only after they pass. The release jobs alone receive
`checks: write`. Set `RELEASE_METADATA_PATHS` to a comma-separated list of
additional exact metadata paths for other package layouts.

An optional `RELEASE_PR_TOKEN` secret keeps the existing dedicated-token path
and takes precedence when set. Give that actor Contents and Pull requests write
access and Checks read access. The manual changeset-PR and generated-preview
paths still require the dedicated token. A short-lived GitHub App installation
token can be wired to the same inputs instead of a PAT.

### Optional Docker Hub Publishing

Docker publishing is disabled by default. To enable it for a project that ships
a Docker image, add a `Dockerfile` and configure these GitHub Actions settings:

| Setting              | Type               | Description                                                                           |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `DOCKERHUB_IMAGE`    | Variable           | Docker Hub image name, for example `namespace/image`. This enables Docker publishing. |
| `DOCKERHUB_USERNAME` | Variable           | Docker Hub username used by `docker/login-action`.                                    |
| `DOCKERHUB_TOKEN`    | Secret             | Docker Hub access token used for registry authentication.                             |
| `DOCKER_CONTEXT`     | Variable, optional | Docker build context. Defaults to `.`.                                                |
| `DOCKERFILE`         | Variable, optional | Dockerfile path. Defaults to `./Dockerfile`.                                          |

When enabled, the release workflow waits until the exact published npm version
is visible in the npm registry, then publishes Docker Hub tags for `latest` and
that same version. The Docker build also receives `NPM_PACKAGE_VERSION` as a
build argument so Dockerfiles can install the matching published package.

### ESLint Rules

Customize ESLint in `eslint.config.js`. Current configuration:

- ES Modules support
- Prettier integration
- No console restrictions (common in CLI tools)
- Strict equality enforcement
- Async/await best practices
- **Strict unused variables rule**: No exceptions - all unused variables, arguments, and caught errors must be removed (no `_` prefix exceptions)

### Prettier Options

Configured in `.prettierrc`:

- Single quotes
- Semicolons
- 2-space indentation
- 80-character line width
- ES5 trailing commas
- LF line endings

## Scripts Reference

| Script                               | Description                                           |
| ------------------------------------ | ----------------------------------------------------- |
| `bun test --timeout 30000`           | Run tests with Bun and a 30s per-test cap             |
| `npm test`                           | Run tests with Node.js and a 30s per-test cap         |
| `bun run lint`                       | Check code with ESLint                                |
| `bun run lint:fix`                   | Fix ESLint issues automatically                       |
| `bun run format`                     | Format code with Prettier                             |
| `bun run format:check`               | Check formatting without changing files               |
| `bun run check`                      | Run all checks (lint + format)                        |
| `npm run example:web:dev`            | Start the universal app Vite dev server               |
| `npm run example:web:build`          | Build the universal app static web bundle             |
| `npm run example:web:preview-images` | Regenerate preview screenshots via browser-commander  |
| `npm run example:desktop:package`    | Package the Electron desktop app locally              |
| `npm run example:mobile:sync`        | Build and sync the app bundle into Capacitor projects |
| `bun run changeset`                  | Create a new changeset                                |

## Contributing

See [CONTRIBUTING.md](docs/CONTRIBUTING.md) for detailed contribution guidelines.

Quick steps:

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes
4. Create a changeset: `bun run changeset`
5. Commit your changes (pre-commit hooks will run automatically)
6. Push and create a Pull Request

## Best Practices

This template implements CI/CD best practices for AI-driven development. See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for details on:

- File size limits for AI readability
- Automated formatting and linting
- Multi-runtime and cross-platform testing
- Changeset-based versioning
- Concurrency control for CI/CD pipelines

## License

[Unlicense](LICENSE) - Public Domain
