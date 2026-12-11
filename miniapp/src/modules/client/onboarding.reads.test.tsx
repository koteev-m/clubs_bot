import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useRemote } from './onboarding.hooks';

function Section({ resource, retain = false }: { resource: string; retain?: boolean }) {
  const state = useRemote<string>('synthetic', '/api/client/' + resource, undefined, {
    retainOnForeground: retain,
    retainOnFailure: retain,
  });
  return <>
    <output>{state.loading ? 'loading' : state.error ? 'failed' : 'idle'}</output>
    <p>{state.data}</p>
    {state.stale && <p>stale</p>}
    <button onClick={state.cancel}>Cancel</button>
    <button onClick={state.refresh}>Reload</button>
  </>;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps one bounded series of read retries and labels retained data after the limit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json('saved snapshot'))
    .mockImplementation(async () => Response.json({}, { status: 503 }));
  render(<Section resource="calendar" retain />);
  await act(async () => {});
  expect(screen.getByText('saved snapshot')).toBeTruthy();
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  const foregroundAt = performance.now();
  await act(async () => vi.advanceTimersByTimeAsync(99));
  expect(performance.now() - foregroundAt).toBe(99);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await act(async () => { window.dispatchEvent(new Event('pageshow')); });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(301));
  expect(fetch).toHaveBeenCalledTimes(3);
  await act(async () => vi.advanceTimersByTimeAsync(1_200));
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(screen.getByText('saved snapshot')).toBeTruthy();
  expect(screen.getByText('stale')).toBeTruthy();
  fetch.mockResolvedValueOnce(Response.json('fresh snapshot'));
  await act(async () => { fireEvent.click(screen.getByText('Reload')); });
  expect(screen.getByText('fresh snapshot')).toBeTruthy();
  expect(screen.queryByText('stale')).toBeNull();
});

it.each([100, 101])('starts a new bounded check at %i ms and cancels retries of the previous one', async (gap) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json('saved snapshot'))
    .mockImplementation(async () => Response.json({}, { status: 503 }));
  render(<Section resource="calendar" retain />);
  await act(async () => {});
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await act(async () => vi.advanceTimersByTimeAsync(gap));
  await act(async () => { window.dispatchEvent(new Event('pageshow')); });
  expect(fetch).toHaveBeenCalledTimes(3);
  // The first check had a retry due at 400 ms. Only the new series may continue.
  await act(async () => vi.advanceTimersByTimeAsync(400 - gap));
  expect(fetch).toHaveBeenCalledTimes(3);
  await act(async () => vi.advanceTimersByTimeAsync(gap));
  expect(fetch).toHaveBeenCalledTimes(4);
  await act(async () => vi.advanceTimersByTimeAsync(1_200));
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(screen.getByText('saved snapshot')).toBeTruthy();
  expect(screen.getByText('stale')).toBeTruthy();
});

it('a recovered session revalidates inside the foreground window and fences the old response', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let complete!: (response: Response) => void;
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json('saved snapshot'))
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(Response.json('recovered snapshot'));
  render(<Section resource="calendar" retain />);
  await act(async () => {});
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  const first = fetch.mock.calls[1][1]?.signal;
  await act(async () => { window.dispatchEvent(new Event('client-session-resumed')); });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(first?.aborted).toBe(true);
  await act(async () => { complete(Response.json('obsolete')); });
  expect(screen.getByText('recovered snapshot')).toBeTruthy();
  expect(screen.queryByText('obsolete')).toBeNull();
});

it('ordinary reads recover on online and cancel waits when a different section opens', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new TypeError('offline'); });
  const view = render(<Section resource="calendar" />);
  await act(async () => {});
  expect(screen.getByText('failed')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  online.mockReturnValue(true);
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(fetch).toHaveBeenCalledTimes(2);
  fetch.mockResolvedValueOnce(Response.json('showcase'));
  view.rerender(<Section resource="showcase" />);
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/client/calendar', '/api/client/calendar', '/api/client/showcase']);
  expect(screen.getByText('showcase')).toBeTruthy();
});

it('explicit cancel clears the spinner and fences a response even when the transport ignores abort', async () => {
  let complete!: (response: Response) => void;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
    new Promise<Response>((resolve) => { complete = resolve; }));
  render(<Section resource="calendar" />);
  expect(screen.getByText('loading')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  expect(screen.getByText('idle')).toBeTruthy();
  await act(async () => {
    complete(Response.json('obsolete'));
    window.dispatchEvent(new Event('online'));
  });
  expect(screen.queryByText('obsolete')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(Response.json('new calendar'));
  await act(async () => { fireEvent.click(screen.getByText('Reload')); });
  expect(screen.getByText('new calendar')).toBeTruthy();
});
