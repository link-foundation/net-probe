#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { LinoEnv, makeConfig } from 'lino-arguments';
import { gather, toLino } from '../src/index.js';
import { formatReport } from '../src/format.js';

const usage = `Usage: net-probe [options]
  --json | --lino      Machine-readable JSON or Links Notation
  --fields LIST        local,external,geo,observations,trace
  --services LIST      ipify,ipwho.is,ipapi.co,cymru,geolite2 or ip-api.com (HTTP)
  --trace              Trace to 1.1.1.1 or --target IP
  --offline            Local only, no trace or remote lookups
  --ip IP              Look up a known address, skip discovery
  --mmdb FILE          Local GeoLite2 City/Country/ASN database (repeatable)
  --timeout MS         Per-provider deadline (default 1100)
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
        .string(['fields', 'services', 'ip', 'target', 'mmdb'])
        .array('mmdb')
        .number('timeout')
        .requiresArg(['fields', 'services', 'ip', 'target', 'timeout', 'mmdb'])
        .conflicts('json', 'lino'),
  });
  for (const key of ['fields', 'services']) {
    if (config[key] !== undefined) {
      config[key] = config[key].split(',').map((s) => s.trim());
    }
  }
  return config;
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
  .then((output) => console.log(output))
  .catch((error) => {
    console.error(`net-probe: ${error.message}`);
    process.exitCode = 1;
  });
