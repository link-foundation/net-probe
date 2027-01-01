import { command, canonical } from './local.js';

function timings(line) {
  return [...line.matchAll(/(\*)|<?\s*(\d+(?:[.,]\d+)?)\s*ms\b/gi)].map(
    (match) => (match[1] ? null : Number(match[2].replace(',', '.')))
  );
}

function jitter(samples) {
  if (samples.length < 2) {
    return null;
  }
  const total = samples
    .slice(1)
    .reduce((sum, value, i) => sum + Math.abs(value - samples[i]), 0);
  return Number((total / (samples.length - 1)).toFixed(3));
}

export function parseTrace(output) {
  const hops = [];
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(.+)/);
    if (!match) {
      continue;
    }
    const rttMs = timings(match[2]);
    if (!rttMs.length) {
      continue;
    }
    const addresses = [
      ...new Set(match[2].split(/\s+/).map(canonical).filter(Boolean)),
    ];
    const received = rttMs.filter((value) => value !== null);
    const averageMs = received.length
      ? Number((received.reduce((a, b) => a + b) / received.length).toFixed(3))
      : null;
    hops.push({
      ttl: Number(match[1]),
      addresses: received.length ? addresses : [],
      rttMs,
      sent: rttMs.length,
      received: received.length,
      lastMs: received.at(-1) ?? null,
      minMs: received.length ? Math.min(...received) : null,
      maxMs: received.length ? Math.max(...received) : null,
      averageMs,
      jitterMs: jitter(received),
      lossPercent: Math.round(100 * (1 - received.length / rttMs.length)),
    });
  }
  return hops;
}

function traceCommand(platform, target) {
  if (platform === 'win32') {
    return ['tracert', ['-d', '-h', '30', '-w', '1000', target]];
  }
  const ipv6 = target.includes(':');
  const tool = ipv6 && platform !== 'linux' ? 'traceroute6' : 'traceroute';
  return [
    tool,
    [
      ...(ipv6 && platform === 'linux' ? ['-6'] : []),
      '-n',
      '-m',
      '30',
      '-q',
      '3',
      '-w',
      '1',
      target,
    ],
  ];
}

function parseMtr(output) {
  return JSON.parse(output).report.hubs.map((hub) => {
    const ip = canonical(hub.host);
    const loss = hub['Loss%'];
    if (
      !Number.isInteger(hub.count) ||
      hub.count < 1 ||
      !Number.isFinite(loss) ||
      loss < 0 ||
      loss > 100
    ) {
      throw new Error('invalid mtr hop');
    }
    // MTR can return zero timings for a silent hop. Zero is also a valid
    // rounded measurement, so use the reply count to disambiguate.
    const samples = (value) =>
      Number.isInteger(value) && value >= 0 ? value : null;
    const timing = (value) =>
      ip && hub.Rcv !== 0 && loss < 100 && Number.isFinite(value) && value >= 0
        ? value
        : null;
    return {
      ttl: hub.count,
      addresses: ip && hub.Rcv !== 0 && loss < 100 ? [ip] : [],
      rttMs: [],
      sent: samples(hub.Snt),
      received: samples(hub.Rcv),
      lastMs: timing(hub.Last),
      minMs: timing(hub.Best),
      maxMs: timing(hub.Wrst),
      averageMs: timing(hub.Avg),
      jitterMs: timing(hub.Javg),
      lossPercent: loss,
    };
  });
}

async function measure(host, target, log) {
  const run = host.run || command;
  const [tool, args] = traceCommand(host.platform || process.platform, target);
  log(`trace: ${tool} to ${target}`);
  try {
    return { hops: parseTrace(await run(tool, args, 95000)) };
  } catch (failure) {
    const hops = parseTrace(failure.stdout || '');
    const error = `${tool}: ${failure.message}`;
    if (hops.length || tool === 'tracert') {
      return { hops, error };
    }
    log(error);
    try {
      const data = await run(
        'mtr',
        ['-n', '-j', '-c', '3', '-m', '30', '-o', 'LSRNBAWM', target],
        15000
      );
      return { hops: parseMtr(data) };
    } catch (fallback) {
      return { hops, error: `${error}, mtr: ${fallback.message}` };
    }
  }
}

export async function tracePath({ offline, target, host, log }, annotate) {
  const base = { target, targetResponded: null, hops: [] };
  if (offline) {
    return { ...base, error: 'offline' };
  }
  const { hops, error } = await measure(host, target, log);
  if (!hops.length) {
    return { ...base, error: error || 'no hops returned' };
  }
  // Keep the worker pool small even on paths with multiple responders per TTL.
  const queue = hops.slice();
  async function worker() {
    while (queue.length) {
      const hop = queue.shift();
      hop.responders = [];
      for (const ip of hop.addresses) {
        hop.responders.push(await annotate(ip));
      }
      delete hop.addresses;
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  log(`trace: ${hops.length} hops`);
  const targetResponded = hops.some((hop) =>
    hop.responders.some((responder) => responder.ip === target)
  );
  return { target, targetResponded, hops, error: error ?? null };
}
