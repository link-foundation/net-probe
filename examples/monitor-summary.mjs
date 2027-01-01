// Read the append-only history without loading the whole file into memory.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { decodeLine } from 'lino-objects-codec';

function stats() {
  return { attempts: 0, failures: 0, minMs: null, meanMs: null, maxMs: null };
}

function update(summary, path) {
  if (path.stage === 'interface') {
    return;
  }
  summary.attempts++;
  if (path.stage !== 'ok') {
    summary.failures++;
    return;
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
  summary.last = row.timestamp;
  summary.outcomes[row.status] = (summary.outcomes[row.status] ?? 0) + 1;
  update(summary.direct, row.direct);
  update(summary.vpn, row.vpn);
}
console.log(JSON.stringify([...summaries.values()], null, 2));
