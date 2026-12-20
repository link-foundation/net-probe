import { execFile } from 'node:child_process';
import { getServers } from 'node:dns';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export function canonical(ip) {
  return typeof ip === 'string' && isIP(ip)
    ? ipaddr.process(ip).toString()
    : null;
}

export function isPublic(ip) {
  return (
    Boolean(canonical(ip)) &&
    ipaddr.process(ip).range() === 'unicast' &&
    !ip.includes('%')
  );
}

export function command(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout,
        maxBuffer: 256 * 1024,
        windowsHide: true,
        env: { ...process.env, LC_ALL: 'C' },
      },
      (error, stdout) => {
        if (error) {
          reject(
            Object.assign(
              new Error(
                error.killed ? 'timeout' : error.code || 'command failed'
              ),
              { stdout }
            )
          );
        } else {
          resolve(stdout);
        }
      }
    );
  });
}

function route(gateway, device, metric = 0) {
  return {
    gateway: canonical(gateway),
    interface: device || null,
    metric: Number(metric),
  };
}

export function parseRoutes(output, platform) {
  const routes = [];
  for (const line of output.trim().split('\n')) {
    const [destination, mask, gateway, device, metric] = line
      .trim()
      .split(/\s+/);
    if (
      platform === 'win32' &&
      destination === '0.0.0.0' &&
      mask === '0.0.0.0' &&
      /^\d+$/.test(metric)
    ) {
      routes.push(route(gateway, device, metric));
    } else if (destination === 'default') {
      routes.push(
        route(
          line.match(/\bvia\s+(\S+)/)?.[1],
          line.match(/\bdev\s+(\S+)/)?.[1],
          line.match(/\bmetric\s+(\d+)/)?.[1]
        )
      );
    }
  }
  if (output.includes('interface:')) {
    routes.push(
      route(
        output.match(/gateway:\s+(\S+)/)?.[1],
        output.match(/interface:\s+(\S+)/)?.[1]
      )
    );
  }
  return routes.sort((a, b) => a.metric - b.metric);
}

// Minimal Linux containers often have procfs but no iproute2.
export function procRoutes(text) {
  return text
    .trim()
    .split('\n')
    .flatMap((line) => {
      const [device, network, hex, flags, , , metric, mask] = line
        .trim()
        .split(/\s+/);
      if (
        network !== '00000000' ||
        mask !== '00000000' ||
        !(parseInt(flags, 16) & 1)
      ) {
        return [];
      }
      const gateway =
        hex === '00000000'
          ? null
          : [...Buffer.from(hex, 'hex')].reverse().join('.');
      return [route(gateway, device, metric)];
    })
    .sort((a, b) => a.metric - b.metric);
}

async function defaultRoutes(
  { platform = process.platform, run = command, read = readFile },
  log
) {
  const lookup = async (tool, args) => {
    try {
      return parseRoutes(await run(tool, args, 450), platform);
    } catch (error) {
      log(`${tool} route lookup: ${error.message}`);
      return [];
    }
  };
  if (platform === 'win32') {
    return lookup('route', ['print', '-4']);
  }
  if (platform !== 'linux') {
    return lookup('route', ['-n', 'get', 'default']);
  }
  const [v4, v6] = await Promise.all(
    ['-4', '-6'].map((family) =>
      lookup('ip', [family, 'route', 'show', 'default'])
    )
  );
  if (!v4.length) {
    try {
      v4.push(...procRoutes(await read('/proc/net/route', 'utf8')));
    } catch (error) {
      log(`procfs: ${error.code}`);
    }
  }
  return [...v4, ...v6];
}

export async function localStack(host, log) {
  const interfaces = [];
  let dns = [];
  try {
    for (const [name, entries] of Object.entries(
      (host.interfaces || networkInterfaces)()
    )) {
      for (const { address, cidr, internal } of entries || []) {
        if (isIP(address)) {
          interfaces.push({
            name,
            address,
            cidr: cidr ?? null,
            internal,
            scope: ipaddr.process(address).range(),
          });
        }
      }
    }
  } catch (error) {
    log(`interfaces: ${error.message}`);
  }
  try {
    dns = (host.dns || getServers)();
  } catch (error) {
    log(`resolvers: ${error.message}`);
  }
  const routes = await defaultRoutes(host, log);
  log(
    `local: ${interfaces.length} addresses, ${dns.length} resolvers, ${routes.length} default routes`
  );
  return {
    interfaces,
    dns,
    routes,
    defaultRoute: routes[0] ?? null,
    gateway: routes[0]?.gateway ?? null,
  };
}
