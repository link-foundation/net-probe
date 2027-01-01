# Requirements and verification plan

Sources are the [original request](issue.json) and [expanded scope](monitor-request.json). The issue has no comments or child issues. The other PR conversation entries are session, setup and CI reports. No inline comments or reviews at the start of this pass. The explicit monitoring request supersedes the initial exclusion of monitoring. The [design study](README.md) records the alternatives considered for the original requirements.

1. One short human summary in about two seconds. Check synthetic success and total provider outage.
2. Collect interfaces, private addresses, DNS, gateway and default routes. Verify platform parsers and fallbacks.
3. Cross-check public IP and attach location, network and disagreements from multiple optional services. Check provenance, tied votes, dual stack, missing fields and conflicts.
4. Isolate provider failures, timeouts, quotas and cache. Check customization and debugging on stderr.
5. Support offline GeoLite2 and graceful degradation. Check local databases, no outbound requests and no private hop lookups.
6. Opt in to annotated traceroute/MTR. Verify raw and aggregate statistics, silent hops, multiple responders, destination and failure handling.
7. Verify flags, projections, stable JSON schema, Links Notation and explicit configuration. Preserve example exports, public domain licensing, changeset and package identity.
8. Exercise JS and Python entry points. Keep the CLI thin and allow new probes. Check associative stack components throughout. No UI, daemon, packet capture or Rust rollout.
9. Collect evidence, search existing components, compare public and commercial alternatives, inspect source and manuals, map core ideas and comparable tests. Distinguish implemented behavior from survey limits.
10. Continuously measure direct and VPN internet access together. Exercise path enforcement, timeout, failure, recovery, interruption, finite runs, invalid configuration and offline isolation.
11. Persist paired measurements in Links Notation. Verify replay, appending across restarts, timestamps, isolation of log errors and diagnosis without unwarranted blame.
12. Audit repository consistency, docs, release metadata, reproducibility and regression tests. Review the diff and check all workflows on the submitted revision. Keep work on PR 10 and leave it unmerged.

## Implementation evidence

Requirements 1–8 map to the [original decision table](README.md) and the S and T cases in [the comparison](comparison.md). Rechecking the initial implementation exposed two regressions. On the original candidate, the IPv6 tie test counted one Cymru query despite selecting only the external address, and the MTR zero-reply fixture reported a destination response. The identity collector now skips additional lookups when neither geography nor evidence was requested. MTR requires evidence of a reply before adding a responder. The interrupted trace test also retains partial samples plus the command error.

Requirement 9 has a [screening register](screening.md), [source matrix](comparison.md), pinned upstream test links and a vendor table. The search tool returned an internal error and browser search returned HTTP 429. We used direct GitHub searches, repository trees, source files and published manuals. The matrix documents coverage and differences. There is no complete registry of private products.

Requirements 10 and 11 use an explicit foreground mode. Two default-route requests could both traverse the same tunnel. Binding only the source IP also leaves routing up to the OS. We chose strict interface binding. [curl's interface option](https://curl.se/libcurl/c/CURLOPT_INTERFACE.html) lacks Windows interface-name support. The small Python socket adapter uses Linux SO_BINDTODEVICE, Darwin bound-interface options and Windows [unicast interface selection](https://learn.microsoft.com/en-us/windows/win32/winsock/ipproto-ip-socket-options). It resolves both names each time, rejects identical indices and performs no connection on binding failure. Python's standard TLS client verifies the numeric destination. JavaScript owns scheduling, per-target state, diagnostics, logging and cancellation. Every completed pair is appended with the associative stack's single-line object codec before it is yielded. The summary example uses the matching decoder.

An absent adapter is an observation about local setup. A TLS failure after TCP success establishes a different failure stage from a missing route. Even simultaneous failures across independent targets can reflect a common firewall or carrier. The tool reports which checks failed and avoids assigning fault to a company. A user choosing two physical interfaces could measure two physical paths. No software identification of the tunnel operator is assumed.

Run from the checkout with dependencies installed. These checks use synthetic hosts, missing interface names or loopback only.

```sh
node --test tests/net-probe.test.js tests/monitor.test.js
bun test tests/net-probe.test.js tests/monitor.test.js
deno test -A --frozen tests/net-probe.test.js tests/monitor.test.js
node examples/monitor-summary.mjs dev/log/issues/9/pulls/10/synthetic.lino
python3 -B experiments/loopback-monitor.py
```

The optional last experiment requires Linux and OpenSSL. It used a temporary certificate, a loopback-only listener on an ephemeral port and the real device binding. TCP connected in 0.089 ms and TLS completed in 11.195 ms on this run. Those are local fixture measurements. No host geolocation, public path or production VPN was queried. The other socket platforms use mocked socket-option assertions. No production keys or third-party records are tracked.

Requirement 12 uses the existing minor changeset and JS runtime matrix. The monitor adds a handwritten Python OS adapter and a Python generator, no native Rust builds or translations. The PR description records the submitted revision, checks and unresolved external limitations.

## Follow-up checks

The route comparison exposed missing IPv6-only gateways on Windows and macOS and in minimal Linux environments without iproute2. All three new fixtures returned null before the fix. The Windows parser now uses the interface index, metric, prefix and next hop from the IPv6 table. The macOS lookup requests the IPv6 family explicitly. The Linux fallback decodes network-order addresses and hexadecimal metrics from the IPv6 route table and excludes reject entries. A fourth regression reproduced a false destination response on an all-timeout text row containing an address. Both traceroute and MTR now require reply evidence before looking up a responder.

On [the first monitoring revision](https://github.com/link-foundation/net-probe/actions/runs/53183726387), the documentation check and runtime tests detected a renamed required README heading. Restoring the heading preserves the existing document contract. The [security run](https://github.com/link-foundation/net-probe/actions/runs/53183726149) flagged js-yaml and tar in the desktop example. The updated locks also address lower-severity advisories across the repository. The [artifact adapter](../../../../../../.github/actions/artifact-transport/README.md) records why we replaced the unpatched file matcher. Fifteen comparisons against the previous client's declared dependencies include the case of nested search roots with a cyclic directory link. That fixture detected duplicate results until the adapter omitted redundant roots. The existing archive job now checks discovery and archive bytes.
