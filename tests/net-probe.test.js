import { describe, it } from 'test-anywhere';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import { decode } from 'lino-objects-codec';
import { gather, probe, toLino } from '../src/index.js';
import { formatReport } from '../src/format.js';
import { parseRoutes, procRoutes, isPublic } from '../src/local.js';
import { cymruName } from '../src/providers.js';
import { parseTrace } from '../src/trace.js';
import { itUnless, sandboxed } from './helpers/skip.js';

const validate = new Ajv().compile(
  JSON.parse(readFileSync('src/report.schema.json', 'utf8'))
);
const check = (report) =>
  assert.ok(validate(report), JSON.stringify(validate.errors));
const ip = '1.1.1.1';
const host = {
  platform: 'linux',
  interfaces: () => ({
    eth0: [{ address: '10.0.0.3', internal: false, cidr: '10.0.0.3/24' }],
  }),
  dns: () => ['10.0.0.1'],
  run: async (tool, args) =>
    tool === 'ip' && args[0] === '-4'
      ? 'default via 10.0.0.1 dev eth0 metric 10'
      : '',
  read: () => {
    throw new Error('no procfs');
  },
  fetch: async (url) => {
    if (url.includes('ipify')) {
      return globalThis.Response.json({ ip });
    }
    if (url.includes('ipwho')) {
      return globalThis.Response.json({
        ip,
        country_code: 'zz',
        city: 'East',
        connection: { asn: 64500 },
        latitude: 0,
      });
    }
    return globalThis.Response.json({
      ip,
      country_code: 'ZZ',
      city: 'West',
      asn: 'AS64501',
      latitude: 1,
    });
  },
  resolveTxt: async () => [['64500 | prefix | ZZ']],
};

describe('net-probe', () => {
  it('gathers a compact, versioned summary with attributable conflicts', async () => {
    const start = Date.now();
    const report = await probe({ host });
    assert.ok(Date.now() - start < 2000);
    check(report);
    assert.equal(report.trace, null);
    assert.equal(report.local.gateway, '10.0.0.1');
    assert.equal(report.local.interfaces[0].scope, 'private');
    assert.deepEqual(report.local.dns, ['10.0.0.1']);
    assert.equal(report.external.primary, 'ipify');
    assert.deepEqual(report.external.confirmedBy, [
      'ipify',
      'ipwho.is',
      'ipapi.co',
    ]);
    assert.equal(report.geo.asn, 'AS64500');
    assert.equal(report.geo.country, 'ZZ');
    assert.equal(report.geo.latitude, 0);
    assert.deepEqual(report.geo.disagreements.asn[0].services, [
      'ipwho.is',
      'cymru',
    ]);
    const output = formatReport(report);
    assert.match(output, /East \(ipwho.is\) vs West \(ipapi.co\)/);
    assert.ok(output.split('\n').length <= 15);
    assert.deepEqual(decode({ notation: await toLino(report) }), report);
    assert.equal(validate({ ...report, schemaVersion: 2 }), false);
  });
  it('keeps observations about a different public address out of the winner', async () => {
    const fetch = (url) =>
      url.includes('ipwho')
        ? globalThis.Response.json({ ip: '8.8.8.8', city: 'Elsewhere' })
        : host.fetch(url);
    const report = await gather({ host: { ...host, fetch } });
    assert.equal(report.external.ip, ip);
    assert.equal(report.external.disagreements.length, 2);
    assert.equal(report.geo.city, 'West');
    assert.match(formatReport(report), /! IP/);
  });
  it('limits custom providers independently and isolates failures and invalid addresses', async () => {
    let aborted = false;
    const messages = [];
    const extraProviders = [
      {
        name: 'slow',
        discover: true,
        timeout: 15,
        query: ({ signal }) =>
          new Promise(() =>
            signal.addEventListener('abort', () => {
              aborted = true;
            })
          ),
      },
      {
        name: 'broken',
        discover: true,
        query: () => {
          throw new Error('broken');
        },
      },
      { name: 'invalid', discover: true, query: () => ({ ip: '127.0.0.1' }) },
    ];
    const result = await gather({
      host,
      verbose: true,
      log: (m) => messages.push(m),
      extraProviders,
      services: ['ipify', 'slow', 'broken', 'invalid'],
    });
    check(result);
    assert.ok(aborted);
    assert.equal(result.external.ip, ip);
    assert.equal(result.observations[2].error, 'broken');
    assert.match(result.observations[3].error, /invalid/);
    assert.match(messages.join('\n'), /slow .*timeout/);
  });
  it('keeps local results through total remote and route failure', async () => {
    const fail = () => {
      throw new Error('unreachable');
    };
    const result = await gather({
      host: { ...host, fetch: fail, run: fail, resolveTxt: fail },
      trace: true,
    });
    check(result);
    assert.equal(result.local.gateway, null);
    assert.equal(result.external.ip, null);
    assert.equal(result.observations.length, 3);
    assert.match(result.trace.error, /traceroute/);
  });
  it('supports offline operation and never sends private or mapped addresses to a remote lookup', async () => {
    let calls = 0;
    const isolated = {
      ...host,
      run: (tool, args) => {
        if (tool !== 'ip') {
          calls++;
        }
        return host.run(tool, args);
      },
      fetch: () => calls++,
      resolveTxt: () => calls++,
    };
    const result = await gather({ host: isolated, offline: true, trace: true });
    check(result);
    assert.equal(result.trace.error, 'offline');
    assert.equal(result.trace.targetResponded, null);
    assert.deepEqual(result.observations, []);
    for (const address of [
      '10.0.0.1',
      '::ffff:10.0.0.1',
      'fc00::1',
      'fe80::1',
      '100.64.0.1',
    ]) {
      assert.equal(isPublic(address), false);
      await gather({ host: isolated, ip: address });
    }
    assert.equal(calls, 0);
  });
});

describe('net-probe network adapters', () => {
  it('validates captured traceroute and MTR loopback reports against v1', () => {
    const captures = JSON.parse(
      readFileSync('dev/log/issues/9/pulls/10/loopback.json', 'utf8')
    );
    for (const [tool, target] of [
      ['traceroute4', '127.0.0.1'],
      ['traceroute6', '::1'],
      ['mtr4', '127.0.0.1'],
    ]) {
      const report = captures[tool];
      check(report);
      assert.equal(report.trace.target, target);
      assert.equal(report.trace.targetResponded, true);
      const [hop] = report.trace.hops;
      assert.equal(hop.ttl, 1);
      assert.equal(hop.responders[0].ip, target);
      assert.equal(hop.sent, 3);
      assert.equal(hop.received, 3);
      assert.equal(hop.rttMs.length, tool === 'mtr4' ? 0 : 3);
      assert.ok(hop.minMs <= hop.averageMs && hop.averageMs <= hop.maxMs);
    }
  });
  it('parses platform routes, metrics, and Linux fallback', () => {
    assert.equal(
      parseRoutes(
        'default via 10.1.1.1 dev a metric 20\ndefault dev tun0 metric 1',
        'linux'
      )[0].interface,
      'tun0'
    );
    assert.equal(
      parseRoutes('gateway: 10.0.0.1\n interface: en0', 'darwin')[0].interface,
      'en0'
    );
    assert.equal(
      parseRoutes(' 0.0.0.0 0.0.0.0 10.0.0.1 10.0.0.3 25', 'win32')[0].gateway,
      '10.0.0.1'
    );
    assert.equal(
      procRoutes('eth0 00000000 0100000A 0003 0 0 5 00000000')[0].gateway,
      '10.0.0.1'
    );
  });
  it('annotates every responder, preserves timeouts and reuses lookups across hops', async () => {
    const calls = [];
    const trace =
      ' 1  10.0.0.1  0.5 ms * *\n 2 * * *\n 3  1.1.1.1  2 ms  8.8.8.8  3 ms *\n 4  1.1.1.1  4 ms';
    const run = (tool, args) => {
      calls.push([tool, ...args]);
      return trace;
    };
    const fetch = (url) => {
      calls.push(url);
      return globalThis.Response.json({
        ip: url.split('/').pop(),
        city: 'Sample',
        connection: { asn: 64500 },
      });
    };
    const result = await gather({
      host: { ...host, run, fetch },
      fields: ['trace'],
      trace: true,
      services: ['ipwho.is'],
    });
    check(result);
    assert.deepEqual(Object.keys(result), ['schemaVersion', 'trace']);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].at(-1), ip);
    const hops = result.trace.hops;
    assert.equal(hops.length, 4);
    assert.equal(result.trace.targetResponded, true);
    assert.equal(hops[0].responders[0].asn, null);
    assert.equal(hops[1].lossPercent, 100);
    assert.equal(hops[1].received, 0);
    assert.equal(hops[1].minMs, null);
    assert.equal(hops[1].maxMs, null);
    assert.deepEqual(hops[1].responders, []);
    assert.equal(hops[2].responders.length, 2);
    assert.equal(hops[2].sent, 3);
    assert.equal(hops[2].received, 2);
    assert.equal(hops[2].minMs, 2);
    assert.equal(hops[2].maxMs, 3);
    assert.equal(hops[2].lastMs, 3);
    assert.equal(hops[2].averageMs, 2.5);
    assert.equal(hops[2].jitterMs, 1);
    assert.equal(hops[2].responders[1].city, 'Sample');
    assert.equal(hops[3].responders[0].asn, 'AS64500');
    assert.equal(
      validate({ ...result, trace: { ...result.trace, hops: [{ ttl: 1 }] } }),
      false
    );
  });
});

describe('net-probe MTR, Windows and provider controls', () => {
  it('uses numeric MTR aggregates if traceroute is unavailable', async () => {
    const run = (tool, args) => {
      if (tool !== 'mtr') {
        throw new Error('ENOENT');
      }
      assert.equal(args[args.indexOf('-o') + 1], 'LSRNBAWM');
      return JSON.stringify({
        report: {
          hubs: [
            {
              count: 1,
              host: ip,
              Snt: 3,
              Rcv: 2,
              Last: 6,
              Best: 4,
              Avg: 5,
              Wrst: 6,
              Javg: 2,
              'Loss%': 33.33,
            },
            {
              count: 2,
              host: '???',
              Snt: 3,
              Rcv: 0,
              Last: 0,
              Best: 0,
              Avg: 0,
              Wrst: 0,
              Javg: 0,
              'Loss%': 100,
            },
          ],
        },
      });
    };
    const result = await gather({
      host: { ...host, run },
      trace: true,
      fields: ['trace'],
      target: '8.8.8.8',
    });
    check(result);
    assert.equal(result.trace.targetResponded, false);
    assert.match(formatReport(result), /target not observed/);
    assert.match(formatReport(result), /5 \(4–6\) ms/);
    const [hop, silent] = result.trace.hops;
    assert.equal(hop.sent, 3);
    assert.equal(hop.received, 2);
    assert.equal(
      validate({
        ...result,
        trace: { ...result.trace, hops: [{ ...hop, received: -1 }] },
      }),
      false
    );
    assert.equal(hop.lastMs, 6);
    assert.equal(hop.minMs, 4);
    assert.equal(hop.maxMs, 6);
    assert.equal(silent.minMs, null);
    assert.equal(silent.lastMs, null);
    assert.equal(silent.maxMs, null);
    assert.equal(hop.jitterMs, 2);
    assert.equal(hop.lossPercent, 33.33);
    assert.equal(hop.responders[0].asn, 'AS64500');
  });
  it('handles IPv6, Windows tracert and DNS origin names', () => {
    const hops = parseTrace(
      ' 1    <1 ms     2 ms     *    2001:db8::1\n 2 * * * Request timed out.'
    );
    assert.deepEqual(hops[0].rttMs, [1, 2, null]);
    assert.deepEqual(hops[0].addresses, ['2001:db8::1']);
    assert.equal(hops.length, 2);
    assert.equal(cymruName('1.2.3.4'), '4.3.2.1.origin.asn.cymru.com');
    assert.equal(cymruName('::1'), `1.${'0.'.repeat(31)}origin6.asn.cymru.com`);
  });
  it('handles cleartext opt-in and rate limits without retrying during cooldown', async () => {
    let count = 0;
    const fetch = () =>
      ++count === 1
        ? globalThis.Response.json({
            query: ip,
            as: 'AS64500 sample',
            countryCode: 'ZZ',
          })
        : new globalThis.Response(null, {
            status: 429,
            headers: { 'retry-after': '60' },
          });
    const options = { host: { ...host, fetch }, ip, services: ['ip-api.com'] };
    assert.equal((await gather(options)).geo.asn, 'AS64500');
    assert.equal((await gather(options)).observations[0].error, 'HTTP 429');
    assert.equal((await gather(options)).observations[0].error, 'rate limited');
    assert.equal(count, 2);
  });
  it('rejects invalid controls before probing', async () => {
    for (const input of [
      { target: '-x' },
      { ip: 'invalid' },
      { services: ['oops'] },
      { fields: ['password'] },
      { timeout: 0 },
    ]) {
      await assert.rejects(gather(input));
    }
  });
});

// Single search node with both branches pointing to the same synthetic record.
function mmdb(record) {
  const string = (s) => [0x40 + s.length, ...Buffer.from(s)];
  const metadata = [
    0xe3,
    ...string('node_count'),
    0xc1,
    1,
    ...string('record_size'),
    0xa1,
    24,
    ...string('ip_version'),
    0xa1,
    4,
  ];
  return Buffer.from([
    0,
    0,
    17,
    0,
    0,
    17,
    ...Buffer.alloc(16),
    0xe1,
    ...record(string),
    0xab,
    0xcd,
    0xef,
    ...Buffer.from('MaxMind.com'),
    ...metadata,
  ]);
}

itUnless(sandboxed)(
  'reads multiple real MMDB files through the offline JSON CLI, keeping diagnostics on stderr',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'net-probe-'));
    try {
      const city = join(dir, 'city.mmdb');
      const asn = join(dir, 'asn.mmdb');
      writeFileSync(
        city,
        mmdb((s) => [...s('country'), 0xe1, ...s('iso_code'), ...s('ZZ')])
      );
      writeFileSync(
        asn,
        mmdb((s) => [...s('autonomous_system_number'), 0xc2, 0xfb, 0xf4])
      );
      const result = spawnSync(
        'node',
        [
          'bin/net-probe.js',
          '--offline',
          '--ip',
          ip,
          '--mmdb',
          city,
          '--mmdb',
          asn,
          '--verbose',
          '--fields',
          'geo',
          '--json',
        ],
        { encoding: 'utf8' }
      );
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      check(report);
      assert.deepEqual(Object.keys(report), ['schemaVersion', 'geo']);
      assert.equal(report.geo.country, 'ZZ');
      assert.equal(report.geo.asn, 'AS64500');
      assert.match(result.stderr, /geolite2-2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

itUnless(sandboxed)(
  'uses the Python adapter for a local-only projected report',
  () => {
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const result = spawnSync(
      python,
      [
        '-B',
        '-c',
        "from src.net_probe import gather; print(gather(offline=True, trace=True, fields=['trace'])['trace']['error'])",
      ],
      { encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'offline');
  }
);

itUnless(sandboxed)(
  'runs the default CLI and JSON trace against a synthetic host',
  () => {
    const cli = (...args) =>
      spawnSync(
        'node',
        [
          '--import',
          './experiments/net-probe-fixture.mjs',
          'bin/net-probe.js',
          ...args,
        ],
        { encoding: 'utf8' }
      );
    const summary = cli();
    assert.equal(summary.status, 0, summary.stderr);
    assert.match(summary.stdout, /lan.*10\.0\.0\.2/);
    assert.match(summary.stdout, /Public 1\.1\.1\.1/);
    assert.match(summary.stdout, /Sample/);
    assert.equal(summary.stderr, '');
    const trace = cli('--json', '--trace');
    assert.equal(trace.status, 0, trace.stderr);
    const report = JSON.parse(trace.stdout);
    check(report);
    assert.equal(report.trace.hops[1].responders[0].asn, 'AS64500');
    assert.equal(report.trace.hops[1].responders[0].country, 'ZZ');
    const dns = cli('--json', '--services', 'google-dns4,google-dns6');
    assert.equal(dns.status, 0, dns.stderr);
    assert.deepEqual(
      JSON.parse(dns.stdout).observations.map((o) => o.data.ip),
      [ip, '2606:4700:4700::1111']
    );
    const configured = cli(
      '--configuration',
      'examples/net-probe.lenv',
      '--trace'
    );
    assert.equal(configured.status, 0, configured.stderr);
    assert.equal(JSON.parse(configured.stdout).trace.error, 'offline');
    const dir = mkdtempSync(join(tmpdir(), 'probe-config-'));
    try {
      const path = join(dir, 'windows.lenv');
      const missing = cli('--configuration', path);
      assert.equal(missing.status, 1);
      assert.equal(missing.stdout, '');
      assert.match(missing.stderr, /configuration/);
      writeFileSync(path, 'OFFLINE: true\r\nJSON: true\r\nFIELDS: local\r\n');
      const windows = cli(
        `--configuration=${path}`,
        '--fields',
        'trace',
        '--trace'
      );
      assert.equal(windows.status, 0, windows.stderr);
      assert.equal(JSON.parse(windows.stdout).trace.error, 'offline');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const invalid = cli('--fields', 'missing');
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /unknown field/);
  }
);

describe('net-probe independent path and address evidence', () => {
  it('checks both DNS egress families only on explicit selection', async () => {
    const calls = [];
    const resolver = async (name, signal, server) => {
      calls.push([name, signal.aborted, server]);
      return server === '216.239.32.10'
        ? [['1.1.', '1.1']]
        : [['2606:4700:4700::1111']];
    };
    const options = {
      host: { ...host, resolveTxt: resolver },
      fields: ['external', 'observations'],
    };
    const services = ['google-dns4', 'google-dns6'];
    await gather({ ...options, fields: ['external'] });
    await gather({ ...options, services, offline: true });
    await gather({ ...options, services, ip });
    assert.deepEqual(calls, []);
    const report = await gather({
      ...options,
      services: ['ipify', ...services],
    });
    check(report);
    assert.deepEqual(calls, [
      ['o-o.myaddr.l.google.com', false, '216.239.32.10'],
      ['o-o.myaddr.l.google.com', false, '2001:4860:4802:32::a'],
    ]);
    assert.deepEqual(report.external.confirmedBy, ['ipify', 'google-dns4']);
    assert.equal(
      report.external.disagreements[1].value,
      '2606:4700:4700::1111'
    );
  });

  it('isolates private, ambiguous and wrong-family DNS answers', async () => {
    for (const answer of [
      [['10.0.0.1']],
      [[ip], ['8.8.8.8']],
      [['2606:4700:4700::1111']],
      [],
    ]) {
      const report = await gather({
        host: { ...host, resolveTxt: async () => answer },
        services: ['google-dns4', 'ipify'],
      });
      check(report);
      assert.deepEqual(report.external.confirmedBy, ['ipify']);
      assert.ok(
        report.observations.find((o) => o.service === 'google-dns4').error
      );
    }
  });

  it('keeps canonical IPv6 ties separate and skips enrichment for external-only queries', async () => {
    let lookups = 0;
    const result = await gather({
      host: {
        ...host,
        fetch: (url) =>
          globalThis.Response.json({
            ip: url.includes('ipify') ? '2606:4700:4700:0:0:0:0:1111' : ip,
          }),
        resolveTxt: () => {
          lookups++;
          return [];
        },
      },
      fields: ['external'],
      services: ['ipify', 'ipwho.is', 'cymru'],
    });
    check(result);
    assert.equal(result.external.ip, '2606:4700:4700::1111');
    assert.deepEqual(result.external.confirmedBy, ['ipify']);
    assert.equal(result.external.disagreements.length, 2);
    assert.equal(lookups, 0);
  });

  it('does not count an MTR destination label with zero replies as a response', async () => {
    const result = await gather({
      host: {
        ...host,
        run(tool) {
          if (tool !== 'mtr') {
            throw new Error('ENOENT');
          }
          return JSON.stringify({
            report: {
              hubs: [{ count: 1, host: ip, Snt: 3, Rcv: 0, 'Loss%': 100 }],
            },
          });
        },
      },
      fields: ['trace'],
      trace: true,
      services: [],
    });
    check(result);
    assert.equal(result.trace.targetResponded, false);
    assert.deepEqual(result.trace.hops[0].responders, []);
  });

  it('preserves measured hops and error when a trace stops early', async () => {
    const result = await gather({
      host: {
        ...host,
        run() {
          throw Object.assign(new Error('timeout'), {
            stdout:
              ' 1  10.0.0.1  10 ms 101 ms\n 2  * *\n 3  10.0.0.3  11 ms  10.0.0.4  111 ms\n',
          });
        },
      },
      fields: ['trace'],
      trace: true,
      services: [],
    });
    check(result);
    assert.match(result.trace.error, /timeout/);
    const [first, silent, last] = result.trace.hops;
    assert.equal(first.averageMs, 55.5);
    assert.equal(first.jitterMs, 91);
    assert.equal(silent.lossPercent, 100);
    assert.equal(last.averageMs, 61);
    assert.equal(last.responders.length, 2);
    assert.equal(result.trace.targetResponded, false);
  });
});

describe('dual-stack defaults and silent trace labels', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    it(`retains an IPv6-only default route on ${platform}`, async () => {
      const zero = '0'.repeat(32);
      const gateway = 'fe800000000000000000000000000001';
      const report = await gather({
        host: {
          ...host,
          platform,
          run(tool, args) {
            if (platform === 'win32' && args.includes('-6')) {
              return '  5  200 ::/0 fe80::2\n  7  15 ::/0 fe80::1\n  1  1 ::1/128 On-link';
            }
            if (platform === 'darwin' && args.includes('-inet6')) {
              return 'gateway: fe80::1%en0\ninterface: en0';
            }
            return '';
          },
          read(file) {
            return file === '/proc/net/ipv6_route'
              ? [
                  `${zero} 00 ${zero} 00 ${zero} ffffffff 0 0 00200200 lo`,
                  `${zero} 00 ${zero} 00 ${gateway} 0000000f 0 0 00000003 eth0`,
                ].join('\n')
              : '';
          },
        },
        offline: true,
        fields: ['local'],
      });
      check(report);
      const { gateway: via, defaultRoute, routes } = report.local;
      assert.equal(via, platform === 'darwin' ? 'fe80::1%en0' : 'fe80::1');
      assert.equal(
        defaultRoute.interface,
        { win32: '7', darwin: 'en0', linux: 'eth0' }[platform]
      );
      assert.equal(defaultRoute.metric, platform === 'darwin' ? 0 : 15);
      assert.equal(routes.length, platform === 'win32' ? 2 : 1);
    });
  }

  it('avoids lookups and destination success for a labeled all-timeout hop', async () => {
    let calls = 0;
    const report = await gather({
      host: {
        ...host,
        run: () => ' 1  * * *  1.1.1.1',
        resolveTxt: () => {
          calls++;
          return [];
        },
      },
      services: ['cymru'],
      fields: ['trace'],
      trace: true,
    });
    check(report);
    assert.equal(report.trace.targetResponded, false);
    assert.deepEqual(report.trace.hops[0].responders, []);
    assert.equal(calls, 0);
  });
});
