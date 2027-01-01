import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { encodeLine } from 'lino-objects-codec';
import { canonical, command } from './local.js';

function checkInteger(name, value, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be an integer from 1 to ${max}`);
  }
}

function validate({
  offline,
  direct,
  vpn,
  target,
  interval,
  count,
  timeout,
  logFile,
}) {
  if (offline) {
    throw new Error('monitor cannot run offline');
  }
  for (const name of [direct, vpn]) {
    if (typeof name !== 'string' || !name.trim() || /\p{C}/u.test(name)) {
      throw new Error('monitor requires direct and vpn interface names');
    }
  }
  if (direct === vpn) {
    throw new Error('direct and vpn interfaces must differ');
  }
  if (typeof logFile !== 'string' || !logFile.trim()) {
    throw new Error('monitor requires a log file');
  }
  checkInteger('timeout', timeout, 60000);
  checkInteger('interval', interval, 2147483647);
  if (count !== undefined) {
    checkInteger('count', count, Number.MAX_SAFE_INTEGER);
  }
  const targets =
    typeof target === 'string'
      ? target.split(',').map((ip) => canonical(ip.trim()))
      : [];
  if (
    !targets.length ||
    targets.length > 4 ||
    targets.some((ip) => !ip || ip.includes('%')) ||
    new Set(targets).size !== targets.length
  ) {
    throw new Error(
      'monitor target must be 1 to 4 distinct IPv4 or IPv6 addresses'
    );
  }
  return targets;
}

async function measure({ direct, vpn, timeout, host }, target) {
  const run = host?.run || command;
  const adapter = fileURLToPath(
    new globalThis.URL('./path_probe.py', import.meta.url)
  );
  const python = process.platform === 'win32' ? 'python' : 'python3';
  try {
    const result = JSON.parse(
      await run(
        python,
        ['-I', '-B', adapter, direct, vpn, target, String(timeout)],
        timeout + 3000
      )
    );
    if (result.error) {
      throw new Error(result.error);
    }
    return result;
  } catch (error) {
    throw new Error(`monitor socket adapter (${python}): ${error.message}`, {
      cause: error,
    });
  }
}

function diagnosis({ direct, vpn }) {
  if (direct.stage === 'interface' || vpn.stage === 'interface') {
    return 'inconclusive';
  }
  if (direct.stage === 'ok') {
    return vpn.stage === 'ok' ? 'both-up' : 'vpn-only-failure';
  }
  return vpn.stage === 'ok' ? 'direct-only-failure' : 'both-failed';
}

function summarize(state, sample) {
  if (sample.stage !== 'interface') {
    state.attempts++;
    if (sample.stage !== 'ok') {
      state.failures++;
    }
  }
  return { ...sample, ...state };
}

function counters() {
  return { attempts: 0, failures: 0 };
}

async function record(options, target, sequence, state) {
  const timestamp = new Date().toISOString();
  const pair = await measure(options, target);
  const status = diagnosis(pair);
  const observation = {
    schemaVersion: 1,
    sequence,
    timestamp,
    target,
    timeoutMs: options.timeout,
    direct: {
      interface: options.direct,
      ...summarize(state.direct, pair.direct),
    },
    vpn: { interface: options.vpn, ...summarize(state.vpn, pair.vpn) },
    status,
    previousStatus: state.status,
  };
  state.status = status;
  return observation;
}

async function waitForRound(interval, signal) {
  try {
    await sleep(interval, undefined, { signal });
  } catch (error) {
    if (!signal?.aborted) {
      throw error;
    }
  }
}

async function needsSeparator(file) {
  const { size } = await file.stat();
  if (!size) {
    return false;
  }
  const last = new Uint8Array(1);
  await file.read(last, 0, 1, size - 1);
  return last[0] !== 10;
}

export async function* monitor(input) {
  const options = {
    interval: 30000,
    timeout: 3000,
    target: '1.1.1.1',
    logFile: 'net-probe.lino',
    ...input,
  };
  const targets = validate(options);
  const { logFile, count, signal, interval } = options;
  const states = targets.map(() => ({
    direct: counters(),
    vpn: counters(),
    status: null,
  }));
  if (signal?.aborted) {
    return;
  }
  const file = await open(logFile, 'a+', 0o600);
  try {
    // A copied log may have no final line break. Preserve all existing bytes.
    let separator = (await needsSeparator(file)) ? '\n' : '';
    for (let sequence = 1; !signal?.aborted; sequence++) {
      for (const [index, target] of targets.entries()) {
        if (signal?.aborted) {
          return;
        }
        const result = await record(options, target, sequence, states[index]);
        const line = encodeLine({ obj: result });
        await file.appendFile(`${separator}${line}\n`);
        separator = '';
        if (options.verbose) {
          (options.log || console.error)(
            `monitor ${sequence} ${target}: ${result.status} appended to ${logFile}`
          );
        }
        yield result;
      }
      if (sequence === count || signal?.aborted) {
        return;
      }
      await waitForRound(interval, signal);
    }
  } finally {
    await file.close();
  }
}
