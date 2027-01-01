import { describe, it } from 'test-anywhere';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import { decodeLine, encodeLine } from 'lino-objects-codec';
import { monitor } from '../src/index.js';
import { formatMeasurement } from '../src/format.js';
import { itUnless, sandboxed } from './helpers/skip.js';

const validate = new Ajv().compile(
  JSON.parse(readFileSync('src/measurement.schema.json', 'utf8'))
);
const ok = { index: 1, stage: 'ok', connectMs: 2.5, tlsMs: 8, error: null };
const tunnel = { ...ok, index: 2 };
const timeout = {
  index: 2,
  stage: 'connect',
  connectMs: null,
  tlsMs: null,
  error: 'timeout',
};
const missing = {
  ...timeout,
  index: null,
  stage: 'interface',
  error: 'missing-interface',
};
const tls = {
  ...timeout,
  index: 1,
  stage: 'tls',
  connectMs: 2,
  error: 'certificate',
};
const base = {
  direct: 'test lan',
  vpn: 'test-vpn',
  interval: 1,
  timeout: 50,
  count: 1,
  target: '127.0.0.1',
};
const replay = (file) =>
  readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((notation) => decodeLine({ notation }));
async function collect(options) {
  const result = [];
  for await (const sample of monitor(options)) {
    assert.ok(validate(sample), JSON.stringify(validate.errors));
    result.push(sample);
  }
  return result;
}
async function withLog(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'net-monitor-'));
  try {
    await callback(join(dir, 'history.lino'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('paired internet monitor', () => {
  it('records outages, recovery, TLS failures and uncertain results without losing history', () =>
    withLog(async (logFile) => {
      const pairs = [
        [ok, tunnel],
        [ok, timeout],
        [tls, timeout],
        [tls, tunnel],
        [ok, missing],
        [ok, tunnel],
      ];
      const calls = [];
      const host = {
        run(tool, args, budget) {
          assert.match(tool, /^python3?$/);
          assert.deepEqual(args.slice(-4), [
            base.direct,
            base.vpn,
            base.target,
            '50',
          ]);
          assert.ok(budget >= 50);
          const [direct, vpn] = pairs[calls.length];
          calls.push(args);
          return JSON.stringify({ direct, vpn });
        },
      };
      const options = { ...base, host, logFile };
      const samples = await collect({ ...options, count: 5 });
      const restarted = await collect(options);
      assert.deepEqual(replay(logFile), [...samples, ...restarted]);
      assert.deepEqual(
        samples.map((s) => s.status),
        [
          'both-up',
          'vpn-only-failure',
          'both-failed',
          'direct-only-failure',
          'inconclusive',
        ]
      );
      assert.deepEqual(
        samples.map((s) => s.sequence),
        [1, 2, 3, 4, 5]
      );
      assert.equal(samples[0].previousStatus, null);
      assert.equal(samples[2].previousStatus, 'vpn-only-failure');
      assert.equal(samples[4].vpn.attempts, 4);
      assert.equal(samples[4].vpn.failures, 2);
      assert.equal(restarted[0].direct.attempts, 1);
      assert.match(
        formatMeasurement(samples[1]),
        /VPN test-vpn connect\/timeout/
      );
      assert.equal(
        validate({ ...samples[0], vpn: { ...tunnel, error: 'invalid' } }),
        false
      );
    }));
  it('keeps the last measurement separate on restart without a final newline', () =>
    withLog(async (logFile) => {
      const host = { run: () => JSON.stringify({ direct: ok, vpn: tunnel }) };
      const options = { ...base, host, logFile };
      const first = await collect(options);
      writeFileSync(logFile, readFileSync(logFile, 'utf8').trimEnd());
      const second = await collect(options);
      assert.deepEqual(replay(logFile), [...first, ...second]);
    }));
  it('compares the same targets per round with independent histories', () =>
    withLog(async (logFile) => {
      const host = {
        run: (tool, args) =>
          JSON.stringify({
            direct: ok,
            vpn: args.at(-2) === '::1' ? timeout : tunnel,
          }),
      };
      const records = await collect({
        ...base,
        logFile,
        host,
        target: '::1,127.0.0.1',
        count: 2,
      });
      assert.deepEqual(
        records.map((s) => [s.target, s.sequence, s.vpn.failures]),
        [
          ['::1', 1, 1],
          ['127.0.0.1', 1, 0],
          ['::1', 2, 2],
          ['127.0.0.1', 2, 0],
        ]
      );
      assert.equal(records[2].previousStatus, 'vpn-only-failure');
      assert.equal(records[3].previousStatus, 'both-up');
    }));
  it('stops continuous sampling during a wait and closes the file', () =>
    withLog(async (logFile) => {
      const cancel = new AbortController();
      const host = { run: () => JSON.stringify({ direct: ok, vpn: tunnel }) };
      const iter = monitor({
        ...base,
        interval: 30000,
        count: undefined,
        host,
        signal: cancel.signal,
        logFile,
      });
      const first = await iter.next();
      assert.equal(first.value.sequence, 1);
      const next = iter.next();
      cancel.abort();
      assert.equal((await next).done, true);
      assert.deepEqual(replay(logFile), [first.value]);
      assert.deepEqual(
        await collect({ ...base, logFile, signal: cancel.signal }),
        []
      );
    }));
  it('rejects offline, ambiguous paths, bad limits and log errors before connecting', () =>
    withLog(async (logFile) => {
      let calls = 0;
      const host = { run: () => calls++ };
      for (const invalid of [
        { offline: true },
        { vpn: base.direct },
        { direct: '' },
        { vpn: '\n' },
        { vpn: undefined },
        { count: 0 },
        { count: 1.5 },
        { interval: 0 },
        { timeout: 60001 },
        { target: 'host' },
        { target: '::1,0:0:0:0:0:0:0:1' },
        { target: 'fe80::1%lo' },
        { logFile: join(logFile, 'missing') },
      ]) {
        await assert.rejects(collect({ ...base, host, logFile, ...invalid }));
      }
      assert.equal(calls, 0);
    }));
});

const python = process.platform === 'win32' ? 'python' : 'python3';
itUnless(sandboxed)(
  'binds both sockets before connecting and never retries unbound',
  () => {
    const result = spawnSync(python, ['-B', 'experiments/test-path-probe.py'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  }
);

itUnless(sandboxed)(
  'streams CLI and Python records with missing adapters, without external traffic',
  () =>
    withLog(async (logFile) => {
      const args = [
        '--direct',
        'np-missing-1',
        '--vpn',
        'np-missing-2',
        '--target',
        '127.0.0.1',
        '--log-file',
        logFile,
        '--count',
        '1',
      ];
      const cli = (...extra) =>
        spawnSync('node', ['bin/net-probe.js', ...args, ...extra], {
          encoding: 'utf8',
        });
      for (const invalid of [
        [],
        ['--monitor', '--offline'],
        ['--monitor', '--trace'],
      ]) {
        const result = cli(...invalid);
        assert.equal(result.status, 1);
        assert.equal(result.stdout, '');
      }
      const json = cli('--monitor', '--json', '--verbose');
      assert.equal(json.status, 0, json.stderr);
      assert.match(json.stderr, /appended/);
      const record = JSON.parse(json.stdout);
      assert.equal(record.status, 'inconclusive');
      assert.equal(record.vpn.error, 'missing-interface');
      const lino = cli('--configuration', 'examples/monitor.lenv', '--lino');
      assert.equal(lino.status, 0, lino.stderr);
      const py = spawnSync(
        python,
        [
          '-B',
          '-c',
          "import sys,json; from src.net_probe import monitor; print(json.dumps(list(monitor(direct='np-missing-1',vpn='np-missing-2',target='127.0.0.1',count=1,log_file=sys.argv[1]))[0]))",
          logFile,
        ],
        { encoding: 'utf8' }
      );
      assert.equal(py.status, 0, py.stderr);
      assert.deepEqual(replay(logFile), [
        record,
        decodeLine({ notation: lino.stdout.trim() }),
        JSON.parse(py.stdout),
      ]);
    })
);

function summarize(logFile) {
  const summary = spawnSync('node', ['examples/monitor-summary.mjs', logFile], {
    encoding: 'utf8',
  });
  assert.equal(summary.status, 0, summary.stderr);
  return JSON.parse(summary.stdout)[0];
}

itUnless(sandboxed)(
  'does not infer continuous failure across a restart, a gap or a missing device',
  () =>
    withLog(async (logFile) => {
      const events = [
        timeout,
        tunnel,
        timeout,
        missing,
        tunnel,
        timeout,
        tunnel,
        timeout,
      ];
      const host = {
        run: () => JSON.stringify({ direct: ok, vpn: events.shift() }),
      };
      const rows = await collect({
        ...base,
        logFile,
        host,
        count: events.length,
      });
      const sequences = [1, 1, 2, 3, 4, 5, 7, 8];
      const lines = rows.map((row, i) =>
        encodeLine({ obj: { ...row, sequence: sequences[i] } })
      );
      writeFileSync(logFile, lines.join('\n'));
      const { vpn } = summarize(logFile);
      assert.equal(vpn.lastRecovery, null);
      assert.equal(vpn.failingSince, rows.at(-1).timestamp);
    })
);

itUnless(sandboxed)(
  'summarizes a synthetic VPN outage and recovery from the durable log',
  () =>
    withLog(async (logFile) => {
      const result = spawnSync(
        'node',
        [
          '--import',
          './experiments/net-probe-fixture.mjs',
          'bin/net-probe.js',
          '--configuration',
          'examples/monitor.lenv',
          '--count',
          '3',
          '--interval',
          '1',
          '--log-file',
          logFile,
        ],
        { encoding: 'utf8' }
      );
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /both-up\n.*vpn-only-failure\n.*both-up/);
      const data = summarize(logFile);
      assert.deepEqual(data.outcomes, { 'both-up': 2, 'vpn-only-failure': 1 });
      assert.equal(data.direct.meanMs, 20);
      assert.equal(data.vpn.meanMs, 33);
      assert.equal(data.vpn.attempts, 3);
      assert.equal(data.vpn.failures, 1);
      const [, failure, recovery] = replay(logFile);
      assert.deepEqual(data.vpn.lastRecovery, {
        firstFailure: failure.timestamp,
        firstSuccess: recovery.timestamp,
        elapsedMs:
          Date.parse(recovery.timestamp) - Date.parse(failure.timestamp),
      });
      assert.equal(data.direct.lastRecovery, null);
      assert.equal(data.vpn.failingSince, null);
    })
);
