import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  errorMessage,
  bindClientSession,
  OnboardingError,
  onboardingRequest,
  readClientRequest,
} from './onboarding.api';
import { readClientEntry, scrubClientLaunchUrl } from './clientEntry';

describe('onboarding transport and launch privacy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('keeps the request deadline active while a mutation response body is stalled', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (_path, options) =>
        ({
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () =>
                reject(new Error('aborted')),
              );
            }),
        }) as Response,
    );
    const result = onboardingRequest('synthetic', '/api/client/applications', {
      body: {},
      key: 'synthetic-command',
    }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(15000);
    expect(await result).toMatchObject({ status: 0, code: 'unknown_outcome' });
  });
  it('retries a safe read after its own timeout', async () => {
    vi.useFakeTimers();
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async (_path, options) => new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }))
      .mockResolvedValueOnce(Response.json({ version: '2' }));
    const pending = readClientRequest('synthetic', '/api/client/clubs/42/calendar', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(8_400);
    await expect(pending).resolves.toEqual({ version: '2' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('binds credentials to one request without query, caching or raw token storage', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: '1' }),
    } as Response);
    await onboardingRequest(
      'signed-synthetic-identity',
      '/api/client/invitations/resolve',
      { body: { token: 'a'.repeat(43) } },
    );
    expect(fetch.mock.calls[0][0]).toBe('/api/client/invitations/resolve');
    expect(fetch.mock.calls[0][1]).toMatchObject({
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { 'X-Telegram-Init-Data': 'signed-synthetic-identity' },
    });
    expect(Object.keys(localStorage)).toHaveLength(0);
  });
  it('does not expose server bodies in error messages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({
        code: 'forbidden',
        message: 'private note or credential',
      }),
    } as Response);
    let caught: unknown;
    try {
      await onboardingRequest('signed', '/api/client/context');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OnboardingError);
    expect(errorMessage(caught)).not.toContain('private note');
  });
  it('does not turn a missing report permission into loss of the cabinet', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{"code":"forbidden"}', { status: 403 }))
      .mockResolvedValueOnce(new Response('{"code":"unauthorized"}', { status: 401 }));
    const path = '/api/client/clubs/42/operations/financial-reports';
    await expect(onboardingRequest('signed', path)).rejects.toMatchObject({ status: 403 });
    expect(dispatch).not.toHaveBeenCalled();
    await expect(onboardingRequest('signed', path)).rejects.toMatchObject({ status: 401 });
    expect(dispatch).toHaveBeenCalledOnce();
    const event = dispatch.mock.calls[0][0] as CustomEvent;
    expect(event.type).toBe('client-authority-lost');
    expect(event.detail.error.status).toBe(401);
  });

  it('keeps a refused team mutation local and a genuine in-flight session denial authoritative', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    let sdkReady = true;
    const unbind = bindClientSession('signed', () => sdkReady);
    let finish!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ code: 'forbidden' }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ id: '42' }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    try {
      await expect(onboardingRequest('signed', '/api/client/clubs/42/team', { body: {}, key: 'same' }))
        .rejects.toMatchObject({ status: 403 });
      expect(dispatch).not.toHaveBeenCalled();
      await expect(onboardingRequest('signed', '/api/client/clubs/42/profile')).resolves.toEqual({ id: '42' });
      const active = onboardingRequest('signed', '/api/client/clubs/42/profile');
      sdkReady = false;
      finish(Response.json({ code: 'unauthorized' }, { status: 401 }));
      await expect(active).rejects.toMatchObject({ status: 401 });
      expect(dispatch).toHaveBeenCalledOnce();
      expect((dispatch.mock.calls[0][0] as CustomEvent).detail.credential).toBe('signed');
    } finally {
      unbind();
    }
  });

  it('recognizes exact launch prefix and removes raw token and initData from address history', () => {
    const token = 'a'.repeat(43);
    const data = new URLSearchParams({
      start_param: 'ci_' + token,
      user: '{"id":880062001}',
      hash: 'synthetic',
    }).toString();
    const hash = '#tgWebAppData=' + encodeURIComponent(data);
    expect(readClientEntry('', hash)).toEqual({ client: true, invitationKind: 'client', token });
    expect(readClientEntry('?startapp=ci_short', '')).toEqual({
      client: false,
      invitationKind: null,
      token: null,
    });
    window.history.replaceState(null, '', '/app?startapp=ci_' + token + hash);
    scrubClientLaunchUrl();
    expect(window.location.search).toBe('?mode=client');
    expect(window.location.hash).toBe('');
  });
});
