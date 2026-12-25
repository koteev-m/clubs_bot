import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';

// Observe real multipart bytes on loopback. WebKit's intercepted postDataBuffer can omit file parts.
export async function musicUploadServer(
  base: string,
  handle: (request: IncomingMessage, response: ServerResponse, url: URL, bytes: Buffer) => void,
) {
  const dist = new URL(base);
  if (dist.hostname !== '127.0.0.1') throw new Error('Expected local Mini App');
  let failure: unknown;
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, dist);
      if (url.origin !== dist.origin) return response.writeHead(400).end();
      if (url.pathname.startsWith('/api/')) {
        const parts: Buffer[] = [];
        for await (const data of request) parts.push(data);
        handle(request, response, url, Buffer.concat(parts));
        return;
      }
      const asset = await fetch(url, { redirect: 'error' });
      response.writeHead(asset.status, {
        'content-type': asset.headers.get('content-type') ?? 'application/octet-stream',
        'content-security-policy': asset.headers.get('content-security-policy') ?? "default-src 'self'",
      }).end(Buffer.from(await asset.arrayBuffer()));
    } catch (error) {
      failure ??= error;
      response.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  return {
    origin: 'http://127.0.0.1:' + address.port,
    close() {
      server.close();
      server.closeAllConnections();
      if (failure) throw failure;
    },
  };
}
