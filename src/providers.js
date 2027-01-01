import { Resolver } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { Reader } from 'mmdb-lib';
import ipaddr from 'ipaddr.js';
import { canonical, isPublic } from './local.js';

const cooldowns = new WeakMap();

function backoff(headers) {
  const value = headers.get('retry-after') ?? headers.get('x-ttl');
  const seconds = value === null ? 60 : Number(value);
  return Math.max(
    1000,
    (Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(value) - Date.now()) || 60000
  );
}

function http(
  name,
  url,
  parse,
  { discover = true, lookup = true, enabled = true } = {}
) {
  return {
    name,
    discover,
    lookup,
    enabled,
    async query({ ip, signal, fetch }) {
      const response = await fetch(url(ip), { signal, redirect: 'error' });
      if (response.status === 429 || response.headers.get('x-rl') === '0') {
        cooldowns.set(this, Date.now() + backoff(response.headers));
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      if (data.error || data.success === false || data.status === 'fail') {
        throw new Error('lookup rejected');
      }
      return parse(data);
    },
  };
}

export function cymruName(ip) {
  const address = ipaddr.process(ip);
  if (address.kind() === 'ipv4') {
    return `${address.toByteArray().reverse().join('.')}.origin.asn.cymru.com`;
  }
  const hex = Buffer.from(address.toByteArray()).toString('hex');
  return `${[...hex].reverse().join('.')}.origin6.asn.cymru.com`;
}

async function txt(name, signal, server) {
  const resolver = new Resolver({ timeout: 300, tries: 1 });
  if (server) {
    resolver.setServers([server]);
  }
  signal.addEventListener('abort', () => resolver.cancel(), { once: true });
  return await resolver.resolveTxt(name);
}

// Query the authoritative server directly. A recursive resolver would report
// its own egress address. Never change the process-wide DNS configuration.
function dnsDiscovery(family, server) {
  return {
    name: `google-dns${family}`,
    discover: true,
    enabled: false,
    async query({ resolveTxt, signal }) {
      const records = await resolveTxt(
        'o-o.myaddr.l.google.com',
        signal,
        server
      );
      const ip = records.length === 1 && canonical(records[0].join('').trim());
      if (!ip || ip.includes(':') !== (family === 6)) {
        throw new Error(`expected one IPv${family} DNS answer`);
      }
      return { ip };
    },
  };
}

export const providers = [
  http(
    'ipify',
    () => 'https://api64.ipify.org?format=json',
    ({ ip }) => ({ ip }),
    { lookup: false }
  ),
  http(
    'ipwho.is',
    (ip) => `https://ipwho.is/${ip || ''}`,
    (d) => ({
      ip: d.ip,
      country: d.country_code,
      region: d.region,
      city: d.city,
      latitude: d.latitude,
      longitude: d.longitude,
      asn: d.connection?.asn,
      organization: d.connection?.org,
    })
  ),
  http(
    'ipapi.co',
    (ip) => `https://ipapi.co/${ip ? `${ip}/` : ''}json/`,
    (d) => ({
      ip: d.ip,
      country: d.country_code,
      region: d.region,
      city: d.city,
      latitude: d.latitude,
      longitude: d.longitude,
      asn: d.asn,
      organization: d.org,
    })
  ),
  // The free endpoint uses cleartext. Require explicit selection.
  http(
    'ip-api.com',
    (ip) => `http://ip-api.com/json/${ip || ''}`,
    (d) => ({
      ip: d.query,
      country: d.countryCode,
      region: d.regionName,
      city: d.city,
      latitude: d.lat,
      longitude: d.lon,
      asn: d.as?.split(' ')[0],
      organization: d.org,
    }),
    { enabled: false }
  ),
  dnsDiscovery(4, '216.239.32.10'),
  dnsDiscovery(6, '2001:4860:4802:32::a'),
  {
    name: 'cymru',
    lookup: true,
    timeout: 350,
    async query({ ip, resolveTxt, signal }) {
      const records = await resolveTxt(cymruName(ip), signal);
      return { ip, asn: records[0]?.join('').trim().split(/\s+/)[0] };
    },
  },
];

export function database(path, index) {
  let reader;
  return {
    name: `geolite2-${index + 1}`,
    offline: true,
    lookup: true,
    async query({ ip }) {
      reader ??= readFile(path).then((bytes) => new Reader(bytes));
      const data = (await reader).get(ip);
      if (!data) {
        throw new Error('no record');
      }
      return {
        ip,
        country: data.country?.iso_code,
        region: data.subdivisions?.[0]?.names?.en,
        city: data.city?.names?.en,
        latitude: data.location?.latitude,
        longitude: data.location?.longitude,
        asn: data.autonomous_system_number,
        organization: data.autonomous_system_organization,
      };
    },
  };
}

function normalize(data, target) {
  const ip = canonical(data.ip);
  if (!ip || (target && ip !== target) || (!target && !isPublic(ip))) {
    throw new Error('invalid or mismatched IP');
  }
  const result = { ip };
  for (const key of ['country', 'region', 'city', 'organization']) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) {
      result[key] = value.trim().replace(/\p{C}/gu, '').slice(0, 200);
    }
  }
  if (result.country) {
    result.country = result.country.toUpperCase();
  }
  if (/^(AS)?\d+$/i.test(data.asn)) {
    result.asn = `AS${String(data.asn).replace(/^AS/i, '')}`;
  }
  for (const [key, max] of [
    ['latitude', 90],
    ['longitude', 180],
  ]) {
    if (Number.isFinite(data[key]) && Math.abs(data[key]) <= max) {
      result[key] = data[key];
    }
  }
  return result;
}

async function request(provider, ip, options) {
  const controller = new AbortController();
  const ms = Math.min(options.timeout, provider.timeout ?? options.timeout);
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('timeout'));
        controller.abort();
      }, ms);
    });
    const data = await Promise.race([
      deadline,
      provider.query({
        ip,
        signal: controller.signal,
        fetch: options.host.fetch || globalThis.fetch,
        resolveTxt: options.host.resolveTxt || txt,
      }),
    ]);
    const result = normalize(data, ip);
    if (ip && Object.keys(result).length === 1) {
      throw new Error('empty lookup');
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export function selectProviders({
  services,
  mmdb = [],
  extraProviders = [],
  offline,
}) {
  const all = [...providers, ...mmdb.map(database), ...extraProviders];
  const names = new Set(all.map((p) => p.name));
  if (names.size !== all.length) {
    throw new Error('duplicate provider name');
  }
  for (const name of services || []) {
    if (!names.has(name) && name !== 'geolite2') {
      throw new Error(`unknown service: ${name}`);
    }
  }
  return all.filter((p) => {
    if (offline && !p.offline) {
      return false;
    }
    if (!services) {
      return p.enabled !== false;
    }
    return (
      services.includes(p.name) ||
      (services.includes('geolite2') && p.name.startsWith('geolite2-'))
    );
  });
}

export function collector(options) {
  const selected = selectProviders(options);
  const cache = new Map();
  async function observe(provider, ip) {
    const start = Date.now();
    const service = provider.name;
    let observation;
    try {
      if (cooldowns.get(provider) > start) {
        throw new Error('rate limited');
      }
      observation = { service, data: await request(provider, ip, options) };
    } catch (error) {
      observation = {
        service,
        error: String(error?.message || error).slice(0, 200),
      };
    }
    options.log(
      `${service} (${ip || 'self'}): ${observation.error || 'ok'} in ${Date.now() - start}ms`
    );
    return observation;
  }
  return (ip = null, exclude = []) => {
    const active = selected.filter((p) =>
      ip
        ? p.lookup && !exclude.includes(p.name) && (p.offline || isPublic(ip))
        : p.discover
    );
    return Promise.all(
      active.map((p) => {
        const key = JSON.stringify([p.name, ip]);
        if (!cache.has(key)) {
          cache.set(key, observe(p, ip));
        }
        return cache.get(key);
      })
    );
  };
}
