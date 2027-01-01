#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { LinoEnv, makeConfig } from 'lino-arguments';
import { encodeLine } from 'lino-objects-codec';
import { gather, monitor, toLino } from '../src/index.js';
import { formatReport, formatMeasurement } from '../src/format.js';

const usage = `Usage: net-probe [options]
  --json | --lino      Machine-readable JSON or Links Notation
  --fields LIST        local,external,geo,observations,trace
  --services LIST      ipify,ipwho.is,ipapi.co,cymru,geolite2
                       Optional: ip-api.com (HTTP), google-dns4, google-dns6 (DNS)
  --trace              Trace to 1.1.1.1 or --target IP
  --offline            Local only, no trace or remote lookups
  --ip IP              Look up a known address, skip discovery
  --mmdb FILE          Local GeoLite2 City/Country/ASN database (repeatable)
  --timeout MS         Per-provider deadline (default 1100)
  --monitor            Compare direct and VPN access continuously (Python 3)
  --direct NAME        Non-tunnel interface for --monitor
  --vpn NAME           Tunnel interface for --monitor
  --log-file FILE      Append paired measurements (default net-probe.lino)
  --interval MS        Delay between rounds (default 30000)
  --count N            Stop after N rounds (default until interrupted)
  Monitor uses TLS on port 443, --target IP[,IP...] and --timeout MS (3000)
  --verbose            Diagnostics on stderr
  --configuration FILE Explicit Links Notation configuration
  --help, --version`;

// lino-env preserves CR on Windows and treats read errors as empty files.
// Load explicit settings once so a missing offline profile cannot go online.
function profile(argv) {
  const { tokens } = parseArgs({
    args: argv.slice(2),
    options: { configuration: { type: 'string', short: 'c' } },
    strict: false,
    tokens: true,
  });
  const files = tokens.filter((t) => t.name === 'configuration');
  if (!files.length) {
    return {};
  }
  const [file] = files;
  if (files.length !== 1 || !file.value) {
    throw new Error('expected one configuration file');
  }
  argv.splice(file.index + 2, file.inlineValue ? 1 : 2);
  const settings = new LinoEnv(file.value).read();
  if (!settings.keys().length) {
    throw new Error('empty or unreadable configuration file');
  }
  return Object.fromEntries(
    settings.keys().map((key) => [key, settings.get(key).replace(/\r$/, '')])
  );
}

function parse() {
  const argv = process.argv.slice();
  const values = profile(argv);
  const config = makeConfig({
    argv,
    env: { values, autoMap: true },
    lenv: { enabled: false },
    yargs: ({ yargs }) =>
      yargs
        .exitProcess(false)
        .help(false)
        .version(false)
        .strict()
        .fail((message, error) => {
          throw error || new Error(message);
        })
        .parserConfiguration({ 'boolean-negation': false })
        .boolean([
          'monitor',
          'json',
          'lino',
          'offline',
          'verbose',
          'trace',
          'version',
          'help',
        ])
        .alias('help', 'h')
        .alias('version', 'v')
        .string([
          'fields',
          'services',
          'ip',
          'target',
          'mmdb',
          'direct',
          'vpn',
          'log-file',
        ])
        .array('mmdb')
        .number(['timeout', 'interval', 'count'])
        .requiresArg([
          'fields',
          'services',
          'ip',
          'target',
          'timeout',
          'mmdb',
          'direct',
          'vpn',
          'log-file',
          'count',
          'interval',
        ])
        .conflicts('json', 'lino'),
  });
  for (const key of ['fields', 'services']) {
    if (config[key] !== undefined) {
      config[key] = config[key].split(',').map((s) => s.trim());
    }
  }
  const monitorKeys = ['direct', 'vpn', 'interval', 'count', 'logFile'];
  if (!config.monitor && monitorKeys.some((key) => config[key] !== undefined)) {
    throw new Error('monitor options require --monitor');
  }
  if (
    config.monitor &&
    ['trace', 'ip', 'mmdb', 'services', 'fields'].some(
      (key) => config[key] !== undefined
    )
  ) {
    throw new Error('monitor cannot be combined with snapshot options');
  }
  return config;
}

async function stream(options) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    for await (const sample of monitor({
      ...options,
      signal: controller.signal,
    })) {
      const output = options.json
        ? JSON.stringify(sample)
        : options.lino
          ? encodeLine({ obj: sample })
          : formatMeasurement(sample);
      console.log(output);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function main() {
  const options = parse();
  if (options.help) {
    return usage;
  }
  if (options.version) {
    return JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    ).version;
  }
  if (options.monitor) {
    return stream(options);
  }
  const report = await gather(options);
  if (options.json) {
    return JSON.stringify(report);
  }
  if (options.lino) {
    return toLino(report);
  }
  return formatReport(report);
}

main()
  .then((output) => {
    if (output !== undefined) {
      console.log(output);
    }
  })
  .catch((error) => {
    console.error(`net-probe: ${error.message}`);
    process.exitCode = 1;
  });
