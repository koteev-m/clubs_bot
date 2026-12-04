import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useInitData } from './useInitData';
import ClientAccess from '../../client/ClientAccess';
import { FilePickerInput, FilePickerSession } from '../../../shared/ui/FilePickerInput';

const sdk = vi.hoisted(() => ({
  initData: 'synthetic-a',
  platform: 'web',
  version: '7.10',
}));
vi.mock('../../../app/providers/TelegramProvider', () => ({
  useTelegram: () => sdk,
}));
function Identity() {
  const { initData, restoring } = useInitData();
  return <output>{initData || (restoring ? 'waiting for SDK' : 'hidden')}</output>;
}

describe('fresh Telegram credentials on resume', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('waits for live Telegram identity even before the hidden render commits', () => {
    sdk.initData = 'synthetic-a';
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const picked = vi.fn();
    function Picker() {
      const { initData, isCredentialCurrent } = useInitData();
      return <FilePickerSession.Provider value={{ ready: Boolean(initData), isCurrent: () => isCredentialCurrent('synthetic-a') }}>
        <FilePickerInput aria-label="Фотография" onFiles={picked} />
      </FilePickerSession.Provider>;
    }
    render(<Picker />);
    const photo = new File(['sample'], 'photo.png', { type: 'image/png' });
    act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      fireEvent.change(screen.getByLabelText('Фотография'), { target: { files: [photo] } });
      hidden = false;
      sdk.initData = '';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(picked).not.toHaveBeenCalled();
    });
    sdk.initData = 'synthetic-b';
    act(() => window.dispatchEvent(new Event('focus')));
    expect(picked).not.toHaveBeenCalled();
    sdk.initData = 'synthetic-a';
    act(() => window.dispatchEvent(new Event('focus')));
    expect(picked).toHaveBeenCalledTimes(1);
    expect(picked).toHaveBeenCalledWith([photo]);
  });
  it.each(['pageshow', 'focus'])(
    'same-credential %s hides old client data and rereads revoked access',
    async (event) => {
      sdk.initData = 'synthetic-unchanged';
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      window.history.replaceState(null, '', '/app?mode=client');
      let finish: (response: Response) => void = () => {};
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            clients: [
              { id: '20', name: 'Previously accessible client', clubs: [] },
              { id: '21', name: 'Another accessible context', clubs: [] },
            ],
          }),
        } as Response)
        .mockImplementation(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        );
      render(<ClientAccess initialToken={null} />);
      await screen.findByText('Previously accessible client');
      act(() => window.dispatchEvent(new Event(event)));
      expect(screen.queryByText('Previously accessible client')).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(2);
      await act(async () =>
        finish({ ok: true, json: async () => ({ clients: [] }) } as Response),
      );
      await screen.findByText('Нет доступных клиентских пространств');
      expect(screen.queryByText('Previously accessible client')).toBeNull();
    },
  );
  it('recovers SDK data without an extra browser event and times out a genuinely absent credential', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    sdk.initData = 'synthetic-a';
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    render(<Identity />);
    sdk.initData = '';
    act(() => window.dispatchEvent(new Event('focus')));
    expect(screen.getByText('waiting for SDK')).toBeTruthy();
    sdk.initData = 'synthetic-a';
    act(() => vi.advanceTimersByTime(50));
    expect(screen.getByText('synthetic-a')).toBeTruthy();

    sdk.initData = '';
    act(() => window.dispatchEvent(new Event('focus')));
    act(() => vi.advanceTimersByTime(800));
    expect(screen.getByText('hidden')).toBeTruthy();
    expect(screen.queryByText('synthetic-a')).toBeNull();
  });

  it('clears private identity while hidden and reads the new account on foreground and focus', () => {
    sdk.initData = 'synthetic-a';
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    render(<Identity />);
    expect(screen.getByText('synthetic-a')).toBeTruthy();
    act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.queryByText('synthetic-a')).toBeNull();
    expect(screen.getByText('hidden')).toBeTruthy();
    act(() => {
      sdk.initData = 'synthetic-b';
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByText('synthetic-b')).toBeTruthy();
    act(() => {
      sdk.initData = 'synthetic-c';
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.getByText('synthetic-c')).toBeTruthy();
    expect(screen.queryByText('synthetic-b')).toBeNull();
  });
});
