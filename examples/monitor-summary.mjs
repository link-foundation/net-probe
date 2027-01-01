// Read the append-only history without loading the whole file into memory.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { decodeLine } from 'lino-objects-codec';

function stats() {
  return {
    attempts: 0,
    failures: 0,
    minMs: null,
    meanMs: null,
    maxMs: null,
    failingSince: null,
    lastRecovery: null,
  };
}

function update(summary, path, timestamp, consecutive) {
  if (!consecutive || path.stage === 'interface') {
    summary.failingSince = null;
  }
  if (path.stage === 'interface') {
    return;
  }
  summary.attempts++;
  if (path.stage !== 'ok') {
    summary.failures++;
    summary.failingSince ??= timestamp;
    return;
  }
  if (summary.failingSince) {
    summary.lastRecovery = {
      firstFailure: summary.failingSince,
      firstSuccess: timestamp,
      elapsedMs: Date.parse(timestamp) - Date.parse(summary.failingSince),
    };
    summary.failingSince = null;
  }
  const time = path.connectMs + path.tlsMs;
  const mean = summary.meanMs ?? 0;
  summary.meanMs = mean + (time - mean) / (summary.attempts - summary.failures);
  summary.minMs = Math.min(summary.minMs ?? time, time);
  summary.maxMs = Math.max(summary.maxMs ?? time, time);
}

const summaries = new Map();
const input = createReadStream(process.argv[2] || 'net-probe.lino');
for await (const notation of createInterface({ input, crlfDelay: Infinity })) {
  const row = decodeLine({ notation });
  if (row.schemaVersion !== 1) {
    throw new Error('Unsupported measurement schema');
  }
  const key = JSON.stringify([
    row.target,
    row.direct.interface,
    row.vpn.interface,
  ]);
  if (!summaries.has(key)) {
    summaries.set(key, {
      target: row.target,
      first: row.timestamp,
      direct: { interface: row.direct.interface, ...stats() },
      vpn: { interface: row.vpn.interface, ...stats() },
      outcomes: Object.create(null),
    });
  }
  const summary = summaries.get(key);
  const consecutive =
    row.sequence === summary.lastSequence + 1 && row.timestamp >= summary.last;
  summary.lastSequence = row.sequence;
  summary.last = row.timestamp;
  summary.outcomes[row.status] = (summary.outcomes[row.status] ?? 0) + 1;
  update(summary.direct, row.direct, row.timestamp, consecutive);
  update(summary.vpn, row.vpn, row.timestamp, consecutive);
}
console.log(JSON.stringify([...summaries.values()], null, 2));
