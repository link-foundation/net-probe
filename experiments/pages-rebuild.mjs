// Replay the two uploads from issue 12 against a loopback Pages API.
// node experiments/pages-rebuild.mjs first/index.html rebuilt/index.html
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

const sha = '38a9fa406accc91ede1eb25b1ebe56b46a009d89';
const repo = 'link-foundation/net-probe';
const deployments = `/repos/${repo}/pages/deployments`;
const uploads = new Map([
  [18424461463, readFileSync(process.argv[2])],
  [18432172934, readFileSync(process.argv[3])],
]);
const posted = [];
const verified = [];
let live;
const server = createServer(async (req, res) => {
  if (req.url === '/token') {
    res.end(JSON.stringify({ value: 'fixture' }));
  } else if (req.method === 'POST' && req.url === deployments) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
    }
    const { artifact_id, pages_build_version } = JSON.parse(body);
    posted.push(artifact_id);
    if (pages_build_version !== sha || !uploads.has(artifact_id)) {
      res.writeHead(404).end();
      return;
    }
    live = artifact_id;
    res
      .writeHead(200)
      .end(JSON.stringify({ id: sha, page_url: `${api}/net-probe/` }));
  } else if (req.url === `${deployments}/${sha}`) {
    res.end(JSON.stringify({ status: 'succeed' }));
  } else if (req.url.startsWith('/net-probe/index.html?')) {
    assert.equal(req.headers.authorization, undefined);
    verified.push(live);
    res.end(uploads.get(live));
  } else {
    res.writeHead(404).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const api = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [id, index] of uploads) {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['scripts/deploy-pages.mjs'],
      {
        env: {
          GITHUB_API_URL: api,
          GITHUB_REPOSITORY: repo,
          GITHUB_SHA: sha,
          GITHUB_TOKEN: 'fixture',
          ACTIONS_ID_TOKEN_REQUEST_URL: `${api}/token`,
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture',
          ARTIFACT_ID: String(id),
          INDEX_SHA256: createHash('sha256').update(index).digest('hex'),
        },
      }
    );
    process.stdout.write(stdout);
  }
  assert.deepEqual(posted, [...uploads.keys()]);
  assert.deepEqual(verified, posted);
} finally {
  server.close();
}
