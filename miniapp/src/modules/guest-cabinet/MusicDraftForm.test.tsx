import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRef, useState } from 'react';
import { ClubGuestProgramStaff } from '../client/ClubGuestProgramStaff';
import { GuestMusicStaff } from './GuestMusicStaff';
import { FilePickerSession } from '../../shared/ui/FilePickerInput';
import { mediaProblem, pendingCreation, type MediaKind } from './musicUpload';
import type { Release } from './GuestMusic';

const request = vi.hoisted(() => vi.fn());
vi.mock('./guest-api', async () => ({
  ...(await vi.importActual<typeof import('./guest-api')>('./guest-api')), guestApi: () => request,
}));

const credential = (id: number) => new URLSearchParams({ user: JSON.stringify({ id }), auth_date: '123' }).toString();
const draft = { title: 'После заката', artist: 'Резидент', type: 'SET' as const, nightId: null };
const release: Release = {
  ...draft, id: '172', revision: '1', nightDate: null, nightTitle: null,
  hasAudio: false, hasCover: false, published: false,
};
const recorded = { ...release, revision: '2', hasAudio: true };
const ready = { ...recorded, revision: '3', hasCover: true };
const workspace = (items: Release[] = []) => ({ upload: true, publish: false, nights: [], catalogue: { items, next: null } });
const base = '/api/guest-club-music/7/staff';
const audio = new File(['fixture'], 'Резидент - После заката.m4a', { type: 'audio/x-m4a' });
const cover = new File(['fixture'], 'Двор.png', { type: 'image/png' });
function choose(label: string, ...files: File[]) {
  fireEvent.change(screen.getByLabelText(label), { target: { files } });
  const preview = document.querySelector('.gc-file-icon img');
  if (preview && label.includes('обложку')) fireEvent.load(preview);
}
function submit() { fireEvent.submit(screen.getByLabelText('Закрыть форму').closest('form')!); }
async function fill() {
  fireEvent.click(await screen.findByText('Добавить трек или DJ-сет'));
  fireEvent.click(screen.getByRole('button', { name: 'DJ-сет' }));
  choose('Выбрать аудиофайл', audio);
  choose('Добавить обложку', cover);
}
function fileWithSize(file: File, bytes: number) {
  return Object.defineProperty(new File([], file.name, { type: file.type }), 'size', { value: bytes });
}
beforeEach(() => {
  request.mockReset().mockResolvedValue(workspace());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
  let object = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:test-' + ++object; }
    static revokeObjectURL() {}
  });
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

for (const [kind, file, mib] of [['audio', audio, 50], ['cover', cover, 5]] as [MediaKind, File, number][]) {
  it(kind + ' checks both boundaries, empty, unsupported and conflicting types before sending', () => {
    for (const offset of [-1, 0, 1]) {
      expect(Boolean(mediaProblem(kind, fileWithSize(file, mib * 1024 ** 2 + offset)))).toBe(offset === 1);
    }
    expect(mediaProblem(kind, fileWithSize(file, 0))).toContain('пуст');
    expect(mediaProblem(kind, new File(['x'], file.name, { type: 'text/html' }))).toContain('формат');
    expect(mediaProblem(kind, new File(['x'], 'a.exe', { type: file.type }))).toContain('формат');
    expect(mediaProblem(kind, new File(['x'], file.name))).toBeUndefined();
  });
}
it('opens without writes, keeps selections and manual text on cancel, invalid type and a 144 MB set', async () => {
  const post = vi.spyOn(axios, 'post');
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill();
  expect(screen.getByDisplayValue('После заката')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Моё название' } });
  fireEvent.change(screen.getByLabelText('Исполнитель'), { target: { value: 'Мой псевдоним' } });
  choose('Выбрать аудиофайл', new File(['x'], 'Other - Set.mp3', { type: 'audio/mpeg' }));
  choose('Выбрать аудиофайл');
  choose('Добавить обложку', new File(['x'], 'photo.heic', { type: 'image/heic' }));
  expect(screen.getByRole('alert').textContent).toContain('JPG');
  choose('Выбрать аудиофайл', fileWithSize(audio, 144000000));
  expect(screen.getByRole('alert').textContent).toContain('50 МиБ');
  expect(screen.getByDisplayValue('Моё название')).toBeTruthy();
  expect(screen.getByDisplayValue('Мой псевдоним')).toBeTruthy();
  expect(screen.getByText('Other - Set.mp3')).toBeTruthy();
  expect(screen.getByText('Двор.png')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
});

it('a duplicate submit and a dropped cover request reuse the release, audio receipt and revision', async () => {
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release)
    .mockResolvedValueOnce(workspace([recorded])).mockResolvedValueOnce(workspace([ready]));
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded })
    .mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ data: ready });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill();
  submit(); submit();
  await screen.findByText('Повторить загрузку обложки');
  expect(screen.getByRole('alert').textContent).toContain('Обложка');
  expect(screen.queryByLabelText('Выбрать аудиофайл')).toBeNull();
  expect(request.mock.calls[1][1].data).toEqual(draft);
  const blob = (post.mock.calls[0][1] as FormData).get('file') as File;
  expect(blob.type).toBe('audio/mp4');
  fireEvent.click(screen.getByText('Повторить загрузку обложки'));
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(post.mock.calls.map(c => c[0])).toEqual(['/172/audio?revision=1', '/172/cover?revision=2',
    '/172/cover?revision=2'].map(suffix => base + suffix));
  expect(request.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1);
  expect(screen.getByText('Черновик')).toBeTruthy();
  expect(screen.queryByText('Опубликовать')).toBeNull();
  expect(localStorage.length).toBe(0);
});

it('checks for a lost upload receipt before retrying and never overwrites a changed release', async () => {
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release)
    .mockResolvedValueOnce(workspace([recorded])).mockResolvedValueOnce(workspace([recorded]));
  const post = vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('ack lost'));
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  fireEvent.click(await screen.findByText('Повторить загрузку аудио'));
  await screen.findByText(/Состояние изменилось/);
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Заменить аудио')).toBeTruthy();
});

it('keeps the command on unknown create across reopen, isolating account, metadata and club', async () => {
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded }).mockResolvedValueOnce({ data: ready });
  request.mockResolvedValueOnce(workspace()).mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release).mockResolvedValueOnce(workspace([ready]));
  const view = render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await screen.findByText(/Сохранение не подтверждено/);
  expect(post).not.toHaveBeenCalled();
  const key = request.mock.calls[1][1].key;
  expect(localStorage.length).toBe(1);
  expect(JSON.stringify(localStorage)).not.toContain(draft.title);
  expect(JSON.stringify(localStorage)).not.toContain('auth_date');
  for (const [user, club, title] of [[4, '7', draft.title], [3, '8', draft.title], [3, '7', 'Новый']] as const) {
    const other = await pendingCreation(credential(user), club, { ...draft, title });
    expect(other.key).not.toEqual(key);
    other.clear();
  }
  view.unmount();
  render(<GuestMusicStaff credential={credential(3) + '&renewed=1'} clubId="7" />);
  await fill(); submit();
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(request.mock.calls[3][1].key).toEqual(key);
  expect(post.mock.calls.map(c => c[0])).toEqual([base + '/172/audio?revision=1', base + '/172/cover?revision=2']);
  expect(localStorage.length).toBe(0);
});

it('honours guest file picker recovery without submitting or erasing local fields', async () => {
  const cabinet = (ok: boolean) => <FilePickerSession.Provider value={{ ready: ok, isCurrent: () => ok }}>
    <GuestMusicStaff credential={credential(3)} clubId="7" />
  </FilePickerSession.Provider>;
  const view = render(cabinet(true));
  await fill();
  view.rerender(cabinet(false));
  choose('Выбрать аудиофайл', new File(['x'], 'Вечер.mp3', { type: 'audio/mpeg' }));
  expect(screen.queryByText('Вечер.mp3')).toBeNull();
  view.rerender(cabinet(true));
  await screen.findByText('Вечер.mp3');
  expect(screen.getByText('Двор.png')).toBeTruthy();
  expect(request.mock.calls.every(([, o]) => !o.method)).toBe(true);
});

for (const status of [401, 403, 404]) {
  it('clears the editor and stops after loss of access ' + status, async () => {
    request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release);
    const post = vi.spyOn(axios, 'post').mockRejectedValueOnce({ isAxiosError: true, response: { status } });
    render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
    await fill(); submit();
    await screen.findByText(/Доступ к музыке изменился/);
    expect(screen.queryByText(audio.name)).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  });
}

it('switching club or account during audio cancels the old chain before the cover', async () => {
  let resolve!: (r: { data: Release }) => void;
  const post = vi.spyOn(axios, 'post').mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release);
  const view = render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  view.rerender(<GuestMusicStaff credential={credential(3)} clubId="8" />);
  expect((post.mock.calls[0][2]?.signal as AbortSignal).aborted).toBe(true);
  await act(async () => resolve({ data: recorded }));
  expect(post).toHaveBeenCalledTimes(1);
  await fill();
  view.rerender(<GuestMusicStaff credential={credential(4)} clubId="8" />);
  await screen.findByText('Добавить трек или DJ-сет');
  expect(screen.queryByText(audio.name)).toBeNull();
});

it('resuming from the background rechecks upload access and does not restore a revoked draft', async () => {
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce({ ...workspace([recorded]), upload: false, publish: true });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill();
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText('Черновик');
  expect(screen.queryByText(audio.name)).toBeNull();
  expect(screen.queryByLabelText('Добавить обложку')).toBeNull();
  expect(screen.queryByText('Добавить трек или DJ-сет')).toBeNull();
  expect(request.mock.calls.every(([, opts]) => !opts.method)).toBe(true);
});

it('background interruption stops before the cover and resumes only on request', async () => {
  let finish!: (result: { data: Release }) => void;
  const post = vi.spyOn(axios, 'post').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release).mockResolvedValue(workspace([recorded]));
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  await act(async () => finish({ data: recorded }));
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(screen.getByText(cover.name)).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByText('Повторить загрузку аудио'));
  await screen.findByText('Добавить обложку');
  expect(post).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1);
});

it('after re-opening an existing draft a failed replacement is checked against the saved version first', async () => {
  const post = vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('ack lost'));
  request.mockResolvedValueOnce(workspace([release])).mockResolvedValueOnce(workspace([recorded]));
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await screen.findByText('Черновик');
  choose('Добавить аудио', audio);
  fireEvent.click(await screen.findByText('Повторить'));
  await screen.findByText('Заменить аудио');
  expect(post).toHaveBeenCalledTimes(1);
});

it('rejected file must be replaced, and retry uses the saved audio revision', async () => {
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded })
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 415 } }).mockResolvedValueOnce({ data: ready });
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release)
    .mockResolvedValueOnce(workspace([recorded])).mockResolvedValueOnce(workspace([ready]));
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  expect((await screen.findByText('Выберите другой файл') as HTMLButtonElement).disabled).toBe(true);
  choose('Добавить обложку', new File(['x'], 'Вечер.webp', { type: 'image/webp' }));
  fireEvent.click(await screen.findByText('Повторить загрузку обложки'));
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(post.mock.calls[2][0]).toBe(base + '/172/cover?revision=2');
});

it('an existing release on creation replay is never attributed to a new local file', async () => {
  const post = vi.spyOn(axios, 'post');
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(recorded).mockResolvedValueOnce(workspace([recorded]));
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await screen.findByText(/уже в медиатеке/);
  expect(screen.queryByText(/Черновик сохранён/)).toBeNull();
  expect(screen.queryByText(audio.name)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('never starts an unrepeatable creation when storage is full, including after reopening', async () => {
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  const post = vi.spyOn(axios, 'post');
  for (let n = 0; n < 2; n++) {
    const view = render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
    await fill(); submit();
    await screen.findByText(/Запрос не отправлен/);
    expect(screen.getByDisplayValue(draft.title)).toBeTruthy();
    expect(screen.getByText(audio.name)).toBeTruthy();
    expect(screen.getByText(cover.name)).toBeTruthy();
    view.unmount();
  }
  expect(storage).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([, opts]) => !opts.method)).toBe(true);
  expect(post).not.toHaveBeenCalled();
});

it('replays the stored creation after a lost reply even if storage becomes read-only', async () => {
  request.mockResolvedValueOnce(workspace()).mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(workspace([release])).mockResolvedValueOnce(release).mockResolvedValueOnce(workspace([ready]));
  vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded }).mockResolvedValueOnce({ data: ready });
  const initial = render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await screen.findByText(/Сохранение не подтверждено/);
  const key = request.mock.calls[1][1].key;
  initial.unmount();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(request.mock.calls.filter(([, o]) => o.method).map(([, o]) => o.key)).toEqual([key, key]);
});

for (const timing of ['prior to resume', 'during refresh', 'revoked'] as const) {
  it('keeps a replacement until the staff read finishes: ' + timing, async () => {
    let complete!: (v: ReturnType<typeof workspace>) => void;
    request.mockResolvedValueOnce(workspace([recorded]))
      .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: ready });
    const show = (ok: boolean) => <FilePickerSession.Provider value={{ ready: ok, isCurrent: () => ok }}>
      <GuestMusicStaff credential={credential(3)} clubId="7" />
    </FilePickerSession.Provider>;
    const view = render(show(true));
    const input = await screen.findByLabelText('Добавить обложку');
    view.rerender(show(false));
    if (timing !== 'during refresh') fireEvent.change(input, { target: { files: [cover] } });
    view.rerender(show(true));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    if (timing === 'during refresh') fireEvent.change(input, { target: { files: [cover] } });
    expect(screen.getByText('Ожидаем подтверждения доступа…')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    await act(async () => complete({ ...workspace([recorded]), upload: timing !== 'revoked', publish: timing === 'revoked' }));
    if (timing === 'revoked') {
      expect(screen.queryByLabelText('Добавить обложку')).toBeNull();
      expect(post).not.toHaveBeenCalled();
    } else {
      const preview = document.querySelector('.gc-file-icon img');
      expect(preview).toBeTruthy();
      fireEvent.load(preview!);
      await screen.findByLabelText('Заменить обложку');
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0][0]).toBe(base + '/172/cover?revision=2');
      expect(request).toHaveBeenCalledTimes(2);
    }
  });
}

const availableNight = { id: '81', date: '2026-12-25', title: 'Клубная ночь' };
for (const when of ['while hidden', 'during create'] as const) {
  it('retains the form and requires a fresh choice if a night disappears ' + when, async () => {
    request.mockResolvedValueOnce({ ...workspace(), nights: [availableNight] });
    if (when === 'during create') request.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release).mockResolvedValueOnce(workspace([ready]));
    const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded }).mockResolvedValueOnce({ data: ready });
    render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
    await fill();
    const select = screen.getByLabelText('Клубная ночь');
    fireEvent.change(select, { target: { value: availableNight.id } });
    if (when === 'while hidden') fireEvent(document, new Event('visibilitychange'));
    else submit();
    await screen.findByText(/Ночь больше недоступна/);
    expect(screen.getByText(audio.name)).toBeTruthy();
    expect(screen.getByText(cover.name)).toBeTruthy();
    expect(screen.getByDisplayValue(draft.title)).toBeTruthy();
    expect(screen.getByDisplayValue('Выбранная ночь недоступна')).toBeTruthy();
    submit();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Клубная ночь'), { target: { value: '' } });
    submit();
    await screen.findByText('Черновик сохранён в медиатеке.');
    expect(request.mock.calls.filter(([, o]) => o.method).map(([, o]) => o.data.nightId))
      .toEqual(when === 'while hidden' ? [null] : [availableNight.id, null]);
  });
}

it('does not retain a revoked editor on a 404 for a linked night', async () => {
  const denied = { isAxiosError: true, response: { status: 404 } };
  request.mockResolvedValueOnce({ ...workspace(), nights: [availableNight] })
    .mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill();
  fireEvent.change(screen.getByLabelText('Клубная ночь'), { target: { value: availableNight.id } });
  submit();
  await screen.findByText(/Доступ к музыке изменился/);
  expect(screen.queryByText(audio.name)).toBeNull();
});

it('retries only the cover and shows the draft even after 12 newer releases', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ ...release, id: String(184 - i), title: 'Later ' + i }));
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release)
    .mockResolvedValueOnce({ ...workspace(), catalogue: { items, next: '173' } })
    .mockResolvedValueOnce(workspace([recorded])).mockResolvedValueOnce(workspace([ready]));
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded })
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: ready });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill(); submit();
  fireEvent.click(await screen.findByText('Повторить загрузку обложки'));
  await screen.findByText('Черновик сохранён в медиатеке.');
  await screen.findByLabelText('Заменить обложку');
  expect(request.mock.calls.slice(3).map(([path]) => path)).toEqual([base + '?before=173', base + '?before=173']);
  expect(screen.getByText('К новым материалам')).toBeTruthy();
  expect(post.mock.calls.map(([url]) => url)).toEqual(['/172/audio?revision=1', '/172/cover?revision=2',
    '/172/cover?revision=2'].map(path => base + path));
});


it('protects music from a tab change while dirty or saving through the guest programme', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  let complete!: (r: Release) => void;
  request.mockResolvedValueOnce(workspace()).mockImplementationOnce(() => new Promise(r => { complete = r; }))
    .mockResolvedValueOnce(workspace([ready]));
  vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded }).mockResolvedValueOnce({ data: ready });
  function Cabinet() {
    const [pending, reportPending] = useState(false);
    const dirty = useRef(false);
    return <ClubGuestProgramStaff credential={credential(3)} clubId="7" permissions={['music.upload', 'visits.correct']}
      music={{ pending, reportPending, reportDirty: v => { dirty.current = v; },
        canLeave: () => !pending && (!dirty.current || window.confirm('Выйти?')) }} />;
  }
  render(<Cabinet />);
  await fill();
  const other = screen.getByRole<HTMLButtonElement>('button', { name: 'История входа' });
  fireEvent.click(other);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByText(audio.name)).toBeTruthy();
  submit();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(other.disabled).toBe(true);
  fireEvent.click(other);
  expect(request.mock.calls[1][1].signal.aborted).toBe(false);
  await act(async () => complete(release));
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(other.disabled).toBe(false);
});

it('rejects a failed image decode before saving and keeps the previous usable cover', async () => {
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release).mockResolvedValueOnce(workspace([ready]));
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded }).mockResolvedValueOnce({ data: ready });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  await fill();
  const damaged = new File(['bad'], 'broken.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Добавить обложку'), { target: { files: [damaged] } });
  submit();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.error(document.querySelector('.gc-file-icon img')!);
  expect(screen.getByRole('alert').textContent).toContain('Осталась прежняя обложка');
  expect(screen.getByText(cover.name)).toBeTruthy();
  submit();
  await screen.findByText('Черновик сохранён в медиатеке.');
  expect(((post.mock.calls[1][1] as FormData).get('file') as File).name).toBe(cover.name);
});

it('never sends an unreadable cover from an existing draft', async () => {
  request.mockResolvedValueOnce(workspace([recorded]));
  const post = vi.spyOn(axios, 'post');
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  fireEvent.change(await screen.findByLabelText('Добавить обложку'), { target: { files: [cover] } });
  fireEvent.error(document.querySelector('.gc-file-icon img')!);
  expect(screen.getByRole('alert').textContent).toContain('Не удалось открыть обложку');
  expect(post).not.toHaveBeenCalled();
});


it('allows an explicit audio-only save after the first cover cannot be opened', async () => {
  request.mockResolvedValueOnce(workspace()).mockResolvedValueOnce(release).mockResolvedValueOnce(workspace([recorded]));
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded });
  render(<GuestMusicStaff credential={credential(3)} clubId="7" />);
  fireEvent.click(await screen.findByText('Добавить трек или DJ-сет'));
  fireEvent.click(screen.getByRole('button', { name: 'DJ-сет' }));
  choose('Выбрать аудиофайл', audio);
  fireEvent.change(screen.getByLabelText('Добавить обложку'), { target: { files: [cover] } });
  fireEvent.error(document.querySelector('.gc-file-icon img')!);
  submit();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Продолжить без обложки'));
  submit();
  await screen.findByText('Черновик сохранён. Добавьте обложку для публикации.');
  expect(post.mock.calls.map(([url]) => url)).toEqual([base + '/172/audio?revision=1']);
});

it('retains a picked audio file across a failed access read and sends it once after revalidation', async () => {
  request.mockResolvedValueOnce(workspace([release])).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(workspace([release]));
  const post = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: recorded });
  const show = (ready: boolean) => <FilePickerSession.Provider value={{ ready, isCurrent: () => ready }}>
    <GuestMusicStaff credential={credential(3)} clubId="7" />
  </FilePickerSession.Provider>;
  const view = render(show(true));
  const input = await screen.findByLabelText('Добавить аудио');
  view.rerender(show(false));
  fireEvent.change(input, { target: { files: [audio] } });
  view.rerender(show(true));
  await screen.findByRole('alert');
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Обновить'));
  await screen.findByLabelText('Заменить аудио');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][0]).toBe(base + '/172/audio?revision=1');
});
