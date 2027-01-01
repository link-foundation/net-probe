import { canonical, localStack, isPublic } from './local.js';
import { collector } from './providers.js';
import { tracePath } from './trace.js';

const fields = ['local', 'external', 'geo', 'observations', 'trace'];

function vote(observations, key) {
  const alternatives = new Map();
  for (const { data, service } of observations) {
    const value = data?.[key];
    if (value === undefined) {
      continue;
    }
    if (!alternatives.has(value)) {
      alternatives.set(value, []);
    }
    alternatives.get(value).push(service);
  }
  const ranked = [...alternatives]
    .map(([value, services]) => ({ value, services }))
    .sort((a, b) => b.services.length - a.services.length);
  return {
    value: ranked[0]?.value ?? null,
    services: ranked[0]?.services ?? [],
    disagreements: ranked.length > 1 ? ranked : [],
  };
}

export function consensus(ip, observations) {
  const matching = observations.filter((o) => o.data?.ip === ip);
  const geo = { ip, disagreements: {} };
  for (const key of [
    'country',
    'region',
    'city',
    'asn',
    'organization',
    'latitude',
    'longitude',
  ]) {
    const { value, disagreements } = vote(matching, key);
    geo[key] = value;
    if (disagreements.length) {
      geo.disagreements[key] = disagreements;
    }
  }
  return geo;
}

async function identity(options, collect, local) {
  const observations = options.ip ? [] : await collect();
  const result = vote(observations, 'ip');
  const external = {
    ip: result.value,
    primary: result.services[0] ?? null,
    confirmedBy: result.services,
    disagreements: result.disagreements,
  };
  const ip =
    options.ip ||
    external.ip ||
    (await local)?.interfaces.find((i) => !i.internal && isPublic(i.address))
      ?.address ||
    null;
  if (
    ip &&
    options.fields.some((field) => ['geo', 'observations'].includes(field))
  ) {
    const additional = await collect(
      ip,
      observations.map((o) => o.service)
    );
    observations.push(...additional);
  }
  return { external, geo: consensus(ip, observations), observations };
}

function validate(options) {
  if (
    !Number.isInteger(options.timeout) ||
    options.timeout < 1 ||
    options.timeout > 60000
  ) {
    throw new Error('timeout must be 1..60000 ms');
  }
  if (options.ip !== undefined) {
    options.ip = canonical(options.ip);
    if (!options.ip) {
      throw new Error('invalid lookup IP');
    }
  }
  // Restrict tracing to one literal destination. No shell, flags or DNS expansion.
  options.target = canonical(options.target);
  if (!options.target) {
    throw new Error('target must be an IPv4 or IPv6 address');
  }
  for (const field of options.fields) {
    if (!fields.includes(field)) {
      throw new Error(`unknown field: ${field}`);
    }
  }
}

export async function gather(input = {}) {
  const options = {
    host: {},
    timeout: 1100,
    target: '1.1.1.1',
    fields,
    ...input,
  };
  options.log = input.verbose ? input.log || console.error : () => {};
  validate(options);
  const collect = collector(options);
  const wants = (key) => options.fields.includes(key);
  const needIdentity = ['external', 'geo', 'observations'].some(wants);
  const local =
    wants('local') || (needIdentity && !options.ip)
      ? localStack(options.host, options.log)
      : null;
  const trace =
    options.trace && wants('trace')
      ? tracePath(options, async (ip) => {
          const observations = await collect(ip);
          return { ...consensus(ip, observations), observations };
        })
      : null;
  const summary = needIdentity ? await identity(options, collect, local) : {};
  const report = { local: await local, ...summary, trace: await trace };
  return {
    schemaVersion: 1,
    ...Object.fromEntries(
      options.fields.map((field) => [field, report[field]])
    ),
  };
}
