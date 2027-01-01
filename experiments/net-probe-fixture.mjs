// Preload with node --import to exercise the real CLI against a synthetic host.
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import dns from 'node:dns';
import promises from 'node:dns/promises';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';

os.networkInterfaces = () => ({
  lan: [{ address: '10.0.0.2', internal: false, cidr: '10.0.0.2/24' }],
});
dns.getServers = () => ['10.0.0.1'];
promises.Resolver = class {
  setServers([server]) {
    this.server = server;
  }
  resolveTxt(name) {
    if (name === 'o-o.myaddr.l.google.com') {
      const answer = {
        '216.239.32.10': '1.1.1.1',
        '2001:4860:4802:32::a': '2606:4700:4700::1111',
      }[this.server];
      return Promise.resolve([[answer]]);
    }
    return Promise.resolve([['64500 | prefix | ZZ']]);
  }
};
let round = 0;
childProcess.execFile = (file, args, options, done) => {
  if (file.startsWith('python')) {
    const direct = {
      index: 1,
      stage: 'ok',
      connectMs: 8,
      tlsMs: 12,
      error: null,
    };
    const vpn =
      ++round === 2
        ? {
            index: 2,
            stage: 'connect',
            connectMs: null,
            tlsMs: null,
            error: 'timeout',
          }
        : { ...direct, index: 2, connectMs: 21 };
    done(null, JSON.stringify({ direct, vpn }));
  } else if (file.startsWith('trace')) {
    done(null, ' 1  10.0.0.1  1 ms * *\n 2  1.1.1.1  4 ms 5 ms 6 ms\n');
  } else if (
    file === 'route' &&
    !args.includes('-6') &&
    !args.includes('-inet6')
  ) {
    done(
      null,
      process.platform === 'win32'
        ? '0.0.0.0 0.0.0.0 10.0.0.1 10.0.0.2 1'
        : 'gateway: 10.0.0.1\ninterface: lan'
    );
  } else {
    done(null, args[0] === '-4' ? 'default via 10.0.0.1 dev lan' : '');
  }
};
const readFile = fs.readFile;
fs.readFile = (file, ...args) =>
  ['/proc/net/route', '/proc/net/ipv6_route'].includes(file)
    ? Promise.resolve('')
    : readFile(file, ...args);
syncBuiltinESMExports();
globalThis.fetch = () =>
  Promise.resolve(
    globalThis.Response.json({
      ip: '1.1.1.1',
      country_code: 'ZZ',
      city: 'Sample',
      asn: 'AS64500',
      connection: { asn: 64500 },
    })
  );
