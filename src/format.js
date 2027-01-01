function disagreements(values) {
  return values
    .map(({ value, services }) => `${value} (${services.join(', ')})`)
    .join(' vs ');
}

function place(geo) {
  return (
    [geo.city, geo.region, geo.country, geo.asn, geo.organization]
      .filter(Boolean)
      .join(' · ') || 'unknown'
  );
}

function localLines(local) {
  const addresses = local.interfaces.filter((i) => !i.internal);
  const lines = addresses
    .slice(0, 4)
    .map((i) => `${i.name}  ${i.cidr || i.address} (${i.scope})`);
  if (!addresses.length) {
    lines.push('No external interfaces');
  }
  if (addresses.length > 4) {
    lines.push(`+ ${addresses.length - 4} more addresses`);
  }
  lines.push(
    `Route  ${local.gateway || '—'} via ${local.defaultRoute?.interface || '—'}`,
    `DNS    ${local.dns.join(', ') || '—'}`
  );
  return lines;
}

function traceLines(trace) {
  const status = trace.targetResponded === false ? 'target not observed' : '';
  const lines = [`Trace  ${trace.target} ${trace.error || status}`.trim()];
  for (const hop of trace.hops) {
    const names = hop.responders.map((r) => `${r.ip} ${place(r)}`).join(' / ');
    const range =
      hop.minMs !== null && hop.maxMs !== null && hop.minMs !== hop.maxMs
        ? ` (${hop.minMs}–${hop.maxMs})`
        : '';
    lines.push(
      `${hop.ttl}  ${names || '*'}  ${hop.averageMs ?? '—'}${range} ms  ${hop.lossPercent}% loss`
    );
  }
  return lines;
}

function observationLines(observations, details) {
  if (details) {
    return observations.map(
      (o) => `${o.service}  ${o.error || JSON.stringify(o.data)}`
    );
  }
  const errors = observations.filter((o) => o.error).map((o) => o.service);
  return errors.length ? [`Unavailable  ${errors.join(', ')}`] : [];
}

export function formatReport({ local, external, geo, observations, trace }) {
  const lines = local ? localLines(local) : [];
  if (external) {
    lines.push(
      `Public ${external.ip || 'unknown'} ${external.confirmedBy.join(', ')}`.trim()
    );
    if (external.disagreements.length) {
      lines.push(`! IP  ${disagreements(external.disagreements)}`);
    }
  }
  if (geo) {
    lines.push(
      `Geo    ${geo.ip && geo.ip !== external?.ip ? `${geo.ip}  ` : ''}${place(geo)}`
    );
    for (const [key, choices] of Object.entries(geo.disagreements)) {
      lines.push(`! ${key}  ${disagreements(choices)}`);
    }
  }
  if (observations) {
    lines.push(...observationLines(observations, !external && !geo));
  }
  if (trace) {
    lines.push(...traceLines(trace));
  }
  return lines.join('\n') || 'No observations';
}

export function formatMeasurement({ timestamp, target, direct, vpn, status }) {
  const path = (p) =>
    `${p.interface} ${p.error ? `${p.stage}/${p.error}` : `${p.connectMs}ms TCP + ${p.tlsMs}ms TLS`} (${p.failures}/${p.attempts} failed)`;
  return `${timestamp} ${target}  direct ${path(direct)}  VPN ${path(vpn)}  ${status}`;
}
