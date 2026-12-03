import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadShowcaseImage } from './guest-api';

const access = { clubId: '12', scopeId: '42', credential: 'synthetic-init-data' };
const asset = '657e9d1a-a8a9-4234-8465-000000000001';
const path = `/api/guest-cabinet/clubs/12/showcase/42/${asset}/full`;

describe('published guest assets', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('fetches the exact relative route and keeps credentials in headers', async () => {
    const signal = new AbortController().signal;
    const response = new Response('fixture', { headers: { 'Content-Type': 'image/png' } });
    const fetchAsset = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchAsset);
    expect((await loadShowcaseImage(access, path, signal)).type).toBe('image/png');
    expect(fetchAsset).toHaveBeenCalledWith(path, {
      signal, headers: { 'X-Telegram-Init-Data': access.credential },
      cache: 'no-store', credentials: 'omit', mode: 'same-origin', referrerPolicy: 'no-referrer', redirect: 'error',
    });
  });

  it('does not fetch foreign, absolute, traversed or decorated references', async () => {
    const fetchAsset = vi.fn();
    vi.stubGlobal('fetch', fetchAsset);
    for (const url of [
      'https://other.invalid' + path,
      '//other.invalid' + path,
      path.replace('/clubs/12/', '/clubs/13/'),
      path.replace('/showcase/42/', '/showcase/43/'),
      path.replace('/showcase/42/', '/showcase/42/%2e%2e/'),
      path + '?v=2',
      path + '#fragment',
      path + '\n',
    ]) {
      await expect(loadShowcaseImage(access, url, new AbortController().signal)).rejects.toThrow('Invalid guest image reference');
    }
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it('rejects inaccessible images and unexpected media types', async () => {
    const fetchAsset = vi.fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 404 }))
      .mockResolvedValueOnce(new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }));
    vi.stubGlobal('fetch', fetchAsset);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(loadShowcaseImage(access, path, new AbortController().signal)).rejects.toThrow('Guest image unavailable');
    }
  });
});
