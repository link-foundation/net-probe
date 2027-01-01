import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { Minimatch } from 'minimatch';

const windows = process.platform === 'win32';
const syntax = {
  nobrace: true,
  nocomment: true,
  noext: true,
  nonegate: true,
  nocase: windows,
  nocaseMagicOnly: true,
  windowsPathsNoEscape: windows,
};

function parse(line) {
  let exclude = false;
  while (line.startsWith('!')) {
    exclude = !exclude;
    line = line.slice(1).trim();
  }
  if (windows) {
    line = line.replaceAll('\\', '/');
  }
  if (!line || line.split('/').some((p, i) => p === '..' || (i && p === '.'))) {
    throw new Error(`Invalid artifact pattern: ${line}`);
  }
  // Keep the working directory and home directory out of pattern syntax.
  const home = line === '~' || line.startsWith('~/');
  const base = home ? homedir() : path.parse(line).root;
  const relative = line
    .slice(home ? 2 : base.length)
    .replace(/^\.\/?$/, '')
    .replace(/^\.\//, '');
  const matcher = new Minimatch(relative || '**', syntax);
  const prefix = [];
  for (const part of matcher.set[0]) {
    if (typeof part !== 'string') {
      break;
    }
    if (part === '..' || part === '.') {
      throw new Error(`Invalid artifact segment: ${part}`);
    }
    prefix.push(part);
  }
  const root = path.resolve(path.join(base || '.', ...prefix));
  const descendants = new Minimatch(path.posix.join(relative, '**'), syntax);
  return { root, base: path.resolve(base), matcher, descendants, exclude };
}

function matches(rule, file, partial = false) {
  const name = path.relative(rule.base, file).split(path.sep).join('/');
  return (
    (!name && partial) ||
    rule.matcher.match(name, partial) ||
    rule.descendants.match(name, partial)
  );
}

async function* walk(file, ancestors, options, rules) {
  if (options.excludeHiddenFiles && path.basename(file).startsWith('.')) {
    return;
  }
  if (!rules.some((rule) => !rule.exclude && matches(rule, file, true))) {
    return;
  }
  let info;
  try {
    info = await (options.followSymbolicLinks ? stat : lstat)(file);
  } catch (error) {
    if (
      options.omitBrokenSymbolicLinks &&
      ['ENOENT', 'ELOOP'].includes(error.code)
    ) {
      return;
    }
    throw error;
  }
  if (!info.isDirectory()) {
    if (info.isFile()) {
      yield file;
    }
    return;
  }
  const directory = await realpath(file);
  if (ancestors.has(directory)) {
    return;
  }
  ancestors.add(directory);
  for (const child of await readdir(file)) {
    yield* walk(path.join(file, child), ancestors, options, rules);
  }
  ancestors.delete(directory);
}

export function discover(input, options) {
  const rules = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map(parse);
  const roots = new Set();
  for (const rule of rules) {
    if (!rule.exclude) {
      roots.add(rule.root);
    }
  }
  // Walking both a parent and child would reset the symlink cycle check.
  for (const root of roots) {
    let ancestor = path.dirname(root);
    while (ancestor !== root) {
      if (roots.has(ancestor)) {
        roots.delete(root);
        break;
      }
      const parent = path.dirname(ancestor);
      if (parent === ancestor) {
        break;
      }
      ancestor = parent;
    }
  }
  return {
    getSearchPaths: () => [...roots],
    async glob() {
      const files = new Set();
      for (const root of roots) {
        for await (const file of walk(root, new Set(), options, rules)) {
          for (const rule of rules) {
            if (matches(rule, file)) {
              if (rule.exclude) {
                files.delete(file);
              } else {
                files.add(file);
              }
            }
          }
        }
      }
      return [...files];
    },
  };
}
