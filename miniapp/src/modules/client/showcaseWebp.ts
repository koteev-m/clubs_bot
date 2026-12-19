// Inspect the RIFF directory before invoking the native decoder. Never allocate a
// canvas from VP8X alone: its dimensions must agree with the compressed frame.
export async function staticWebp(file: File, header: DataView) {
  const invalid = 'Повреждённый WebP. Сохраните изображение заново или выберите JPEG или PNG.';
  const animation = 'Анимированный WebP не поддерживается. Выберите один кадр и сохраните его как изображение.';
  if (header.byteLength < 12 || header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57454250) {
    return undefined;
  }
  if (header.getUint32(4, true) + 8 !== file.size) throw new Error(invalid);

  let canvas: { width: number; height: number } | undefined;
  let frame: typeof canvas;
  let alpha = false;
  let chunks = 0;
  for (let offset = 12; offset < file.size;) {
    if (++chunks > 64 || offset + 8 > file.size) throw new Error(invalid);
    // Only read chunk headers after a large frame or metadata block.
    const view = Math.min(offset + 18, file.size) <= header.byteLength
      ? new DataView(header.buffer, header.byteOffset + offset, Math.min(18, header.byteLength - offset))
      : new DataView(await file.slice(offset, offset + 18).arrayBuffer());
    const tag = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset, 4));
    const length = view.getUint32(4, true);
    const next = offset + 8 + length + (length % 2);
    if (next > file.size) throw new Error(invalid);
    if (tag === 'ANIM' || tag === 'ANMF') throw new Error(animation);
    if (tag === 'VP8X') {
      if (offset !== 12 || length !== 10) throw new Error(invalid);
      if (view.getUint8(8) & 2) throw new Error(animation);
      alpha = Boolean(view.getUint8(8) & 16);
      const dimension = (i: number) => 1 + view.getUint16(i, true) + view.getUint8(i + 2) * 65536;
      canvas = { width: dimension(12), height: dimension(15) };
    } else if (tag === 'ALPH') {
      if (!canvas || frame) throw new Error(invalid);
      alpha = true;
    } else if (tag === 'VP8 ') {
      if (frame || length < 10 || (view.getUint8(8) & 1) ||
        view.getUint16(11) !== 0x9d01 || view.getUint8(13) !== 0x2a) throw new Error(invalid);
      frame = { width: view.getUint16(14, true) & 0x3fff, height: view.getUint16(16, true) & 0x3fff };
    } else if (tag === 'VP8L') {
      if (frame || length < 5 || view.getUint8(8) !== 0x2f) throw new Error(invalid);
      const bits = view.getUint32(9, true);
      alpha ||= Boolean(bits & 0x10000000);
      frame = { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    offset = next;
  }
  if (!frame || (canvas && (canvas.width !== frame.width || canvas.height !== frame.height))) throw new Error(invalid);
  return { ...frame, alpha };
}
