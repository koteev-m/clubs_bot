import { createServer } from 'node:http';
import process from 'node:process';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const port = Number(process.env.CLB_BROWSER_PORT || '5183');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local test port');
const legacy = resolve(root, 'src/main/resources/miniapp');
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1:' + port);
  let file;
  if (url.pathname === '/managed-bot-pilot/app') {
    file = resolve(dist, 'index.html');
  } else if (url.pathname === '/app' || url.pathname === '/app/') {
    const mode = url.searchParams.get('mode');
    const start = url.searchParams.get('tgWebAppStartParam') ?? url.searchParams.get('startapp');
    file = resolve(
      (['client', 'platform-owner', 'cabinet', 'guest-cabinet', 'guest-cabinet-support', 'managed-guest'].includes(mode)
        || /^wn_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(start ?? '')
        || /^(?:gc_catalog|gn_[1-9][0-9]{0,18}|gc_[1-9][0-9]{0,18}(?:_[nbqerm]_[a-z0-9-]{1,36}|_[is]_[0-9a-f]{32})?)$/.test(start ?? ''))
        ? dist
        : legacy,
      'index.html',
    );
  } else if (url.pathname.startsWith('/app/react/assets/')) {
    file = resolve(
      dist,
      'assets',
      url.pathname.slice('/app/react/assets/'.length),
    );
    if (!file.startsWith(dist + '/assets/')) file = undefined;
  } else if (url.pathname.startsWith('/app/assets/')) {
    file = resolve(legacy, 'assets', url.pathname.slice('/app/assets/'.length));
    if (!file.startsWith(legacy + '/assets/')) file = undefined;
  }
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    const bytes = await readFile(file);
    const type = file.endsWith('.html')
      ? 'text/html'
      : file.endsWith('.js')
        ? 'text/javascript'
        : file.endsWith('.css')
          ? 'text/css'
          : 'application/octet-stream';
    response.writeHead(200, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'",
    });
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(port, '127.0.0.1');
