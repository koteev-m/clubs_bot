import { expect, it, vi } from 'vitest';
import { prepareShowcaseImage } from './showcaseImagePreparation';
import { staticWebp } from './showcaseWebp';

function chunk(tag: string, data: number[]) {
  return [...Array.from(tag, (c) => c.charCodeAt(0)), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : [])];
}

function source(...chunks: number[][]) {
  const data = chunks.flat();
  const bytes = new Uint8Array([82, 73, 70, 70, 4 + data.length, 0, 0, 0, 87, 69, 66, 80, ...data]);
  const file = new File([bytes], 'photo.webp', { type: 'image/webp' });
  return { file, header: new DataView(bytes.buffer) };
}

const frame = chunk('VP8 ', [0, 0, 0, 157, 1, 42, 0, 6, 96, 3]);
const extended = (flags: number) => chunk('VP8X', [flags, 0, 0, 0, 255, 5, 0, 95, 3, 0]);

it('reads lossy, lossless and extended alpha headers before decoding', async () => {
  for (const [input, expected] of [
    [source(frame), { width: 1536, height: 864, alpha: false }],
    [source(extended(16), chunk('ALPH', [0]), frame), { width: 1536, height: 864, alpha: true }],
    [source(chunk('VP8L', [47, 63, 192, 7, 16])), { width: 64, height: 32, alpha: true }],
  ] as const) {
    expect(await staticWebp(input.file, input.header)).toEqual(expected);
  }
});

it('rejects animations, inconsistent dimensions, duplicate frames, oversized images and damaged containers before decode', async () => {
  const decode = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  try {
    const prepare = (file: File) => prepareShowcaseImage(file, true, true);
    await expect(prepare(source(extended(2), frame).file)).rejects.toThrow(/Анимированный/);
    await expect(prepare(source(chunk('ANMF', [1, 2]), frame).file)).rejects.toThrow(/Анимированный/);
    await expect(prepare(source(frame, frame).file)).rejects.toThrow(/Повреждённый/);
    await expect(prepare(source(extended(0), chunk('VP8L', [47, 0, 0, 0, 0])).file)).rejects.toThrow(/Повреждённый/);
    await expect(prepare(source(chunk('VP8 ', [0, 0, 0, 157, 1, 42, 255, 63, 255, 63])).file)).rejects.toThrow(/32 Мп/);
    await expect(prepare(new File([source(frame).file.slice(0, 25)], 'bad.webp'))).rejects.toThrow(/Повреждённый/);
    await expect(prepareShowcaseImage(source(frame).file, false)).rejects.toThrow(/JPEG или PNG/);
    expect(decode).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
