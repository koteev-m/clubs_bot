import { maxShowcaseBytes } from './clubShowcase.types';

const maxSourceBytes = 32 * 1024 * 1024;
const maxSourcePixels = 32_000_000;
const maxSourceEdge = 16_384;
const serverPixels = 16_000_000;
const maxHeaderBytes = 1024 * 1024;
const fullEdge = 1600;
const minPosterEdge = 1200;
const tooLarge = 'Не удалось уменьшить изображение до 1,75 МиБ без заметной потери качества. Выберите меньший файл.';
const unreadable = 'Не удалось открыть изображение. Экспортируйте его заново в JPEG или PNG.';

type ImageHeader = { width: number; height: number; exif?: boolean };

function readPng(view: DataView): ImageHeader | undefined {
  if (view.byteLength < 24 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(12) !== 0x49484452) return undefined;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function readJpeg(view: DataView): ImageHeader | undefined {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return undefined;
  let start = 2;
  let exif = false;
  let frame: ImageHeader | undefined;
  while (start + 1 < view.byteLength && view.getUint8(start++) === 0xff) {
    const marker = view.getUint8(start++);
    if (marker === 0xff) { start--; continue; }
    if (marker === 0xda) return frame && { ...frame, exif };
    if (marker === 0xd9 || start + 2 > view.byteLength) break;
    const length = view.getUint16(start);
    if (length < 2 || start + length > view.byteLength) break;
    if (marker === 0xe1 && length >= 8 && view.getUint32(start + 2) === 0x45786966) exif = true;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      frame = { height: view.getUint16(start + 3), width: view.getUint16(start + 5) };
    }
    start += length;
  }
  return undefined;
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; dispose: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, dispose: () => bitmap.close() };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.style.imageOrientation = 'from-image';
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, dispose: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareShowcaseImage(file: File, poster: boolean): Promise<File> {
  if (!file.size || (file.type !== 'image/jpeg' && file.type !== 'image/png')) {
    throw new Error('Выберите изображение в формате JPEG или PNG.');
  }
  if (file.size > maxSourceBytes) throw new Error(tooLarge);
  const header = new DataView(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(unreadable));
    reader.readAsArrayBuffer(file.slice(0, maxHeaderBytes));
  }));
  const size = file.type === 'image/png' ? readPng(header) : readJpeg(header);
  if (!size?.width || !size.height) throw new Error(unreadable);
  const pixels = size.width * size.height;
  if (pixels > maxSourcePixels || Math.max(size.width, size.height) > maxSourceEdge) throw new Error(tooLarge);
  if (file.size <= maxShowcaseBytes && pixels <= serverPixels && !size.exif) return file;

  const image = await decode(file).catch(() => { throw new Error(unreadable); });
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d', { alpha: file.type === 'image/png' });
    if (!context) throw new Error(tooLarge);
    const nativeEdge = Math.max(image.width, image.height);
    const initialEdge = Math.min(nativeEdge, fullEdge);
    const floor = Math.min(nativeEdge, poster ? minPosterEdge : 480);
    for (const [factor, quality] of [[1, .94], [1, .87], [.85, .87], [.75, .86], [.6, .85], [.45, .84]]) {
      const scale = Math.max(floor, Math.round(initialEdge * factor)) / nativeEdge;
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.imageSmoothingQuality = 'high';
      context.drawImage(image.source, 0, 0, canvas.width, canvas.height);
      const blob = await encode(canvas, file.type, quality);
      if (blob?.type === file.type && blob.size > 0 && blob.size <= maxShowcaseBytes) {
        return new File([blob], file.name, { type: file.type });
      }
    }
    throw new Error(tooLarge);
  } catch {
    throw new Error(tooLarge);
  } finally {
    image.dispose();
    canvas.width = canvas.height = 0;
  }
}
