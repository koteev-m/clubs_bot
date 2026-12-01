import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import process from 'node:process';

const [keyPath, certPath] = process.argv.slice(2);
if (!keyPath || !certPath) throw new Error('Usage: node serve-onboarding-https.mjs <local key> <local certificate>');

const credentials = { key: readFileSync(keyPath), cert: readFileSync(certPath) };
createServer(credentials, (input, output) => {
  const upstream = request({
    hostname: '127.0.0.1',
    port: 54863,
    method: input.method,
    path: input.url,
    headers: input.headers,
  }, (response) => {
    output.writeHead(response.statusCode, response.headers);
    response.pipe(output);
  });
  upstream.on('error', () => {
    if (!output.headersSent) output.writeHead(502);
    output.end();
  });
  output.on('close', () => upstream.destroy());
  input.pipe(upstream);
}).listen(54864, '127.0.0.1');
