import { useLayoutEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';

const side = 512;
export const pictureHelp = 'JPEG или PNG до 12 МБ и 16 Мп. Для HEIC выберите на телефоне экспорт в JPEG.';
export const sourceLimit = 12 * 1024 * 1024;
type Setup = { scale: number; x: number; y: number; angle: number };
const start: Setup = { scale: 1, x: 0, y: 0, angle: 0 };

export function staffCrop(canvas: HTMLCanvasElement, image: HTMLImageElement, setup: Setup) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const { naturalWidth: w, naturalHeight: h } = image;
  const { scale, x, y, angle } = setup;
  const quarter = angle % 180 === 90;
  const factor = (side * scale) / Math.min(w, h);
  const dx = (((quarter ? h : w) * factor - side) * x) / 200;
  const dy = (((quarter ? w : h) * factor - side) * y) / 200;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, side, side);
  ctx.save();
  ctx.translate(side / 2 - dx, side / 2 - dy);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(image, (-w * factor) / 2, (-h * factor) / 2, w * factor, h * factor);
  ctx.restore();
  return true;
}

export default function StaffPhotoPicker({
  file,
  save,
  cancel,
  disabled,
  replacing,
}: {
  file: File;
  save: (image: string) => void;
  cancel: () => void;
  disabled: boolean;
  replacing: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<HTMLImageElement>();
  const [bad, setBad] = useState(false);
  const [setup, setSetup] = useState(start);
  useLayoutEffect(() => {
    const image = new Image();
    // The Mini App image policy allows data: but not object URLs. Never place a
    // local image in the document, navigation or storage before confirmation.
    const reader = new FileReader();
    reader.onerror = () => setBad(true);
    reader.onload = () => {
      const result = reader.result;
      if (
        typeof result !== 'string' ||
        !/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)/.test(result)
      ) {
        setBad(true);
        return;
      }
      image.src = result;
    };
    // HTMLImageElement decodes the camera orientation before the canvas crop.
    image.onload = () => {
      if (
        !image.naturalHeight ||
        !image.naturalWidth ||
        image.naturalHeight * image.naturalWidth > 16_000_000 ||
        Math.max(image.naturalWidth, image.naturalHeight) > 8192
      ) {
        setBad(true);
        return;
      }
      setSource(image);
    };
    image.onerror = () => setBad(true);
    reader.readAsDataURL(file);
    canvas.current?.closest('main')?.scrollTo?.(0, 0);
    return () => {
      reader.onload = null;
      reader.onerror = null;
      reader.abort();
      image.onload = null;
      image.onerror = null;
      image.removeAttribute('src');
    };
  }, [file]);
  useLayoutEffect(() => {
    if (canvas.current && source && !staffCrop(canvas.current, source, setup)) setBad(true);
  }, [source, setup]);
  function commit() {
    if (!canvas.current || disabled || !source) return;
    try {
      const data = canvas.current.toDataURL('image/jpeg', 0.92);
      if (!data.startsWith('data:image/jpeg;base64,')) setBad(true);
      else save(data.split(',')[1]);
    } catch {
      setBad(true);
    }
  }
  const wide = source && (setup.angle % 180 === 90 ? source.naturalHeight : source.naturalWidth);
  const tall = source && (setup.angle % 180 === 90 ? source.naturalWidth : source.naturalHeight);
  return (
    <section className="sc-pick" aria-label="Предпросмотр фотографии">
      {bad ? (
        <p role="alert">Не удалось открыть фото. {pictureHelp}</p>
      ) : (
        <>
          <h2>{replacing ? 'Замена фото' : 'Новое фото'}</h2>
          <p>Проверьте, как выглядит снимок. Карточка изменится после сохранения.</p>
          <div className="sc-crop">
            <canvas ref={canvas} width={side} height={side} aria-label="Область кадрирования" />
          </div>
          {source && (
            <>
              <label>
                Масштаб
                <input
                  type="range"
                  min="1"
                  max="3"
                  step=".05"
                  value={setup.scale}
                  disabled={disabled}
                  onChange={(e) => setSetup({ ...setup, scale: Number(e.target.value) })}
                />
              </label>
              {wide && tall && (setup.scale > 1 || wide > tall) && (
                <label>
                  По горизонтали
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={setup.x}
                    disabled={disabled}
                    onChange={(e) => setSetup({ ...setup, x: Number(e.target.value) })}
                  />
                </label>
              )}
              {wide && tall && (setup.scale > 1 || tall > wide) && (
                <label>
                  По вертикали
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={setup.y}
                    disabled={disabled}
                    onChange={(e) => setSetup({ ...setup, y: Number(e.target.value) })}
                  />
                </label>
              )}
              <button
                className="sc-action"
                type="button"
                disabled={disabled}
                onClick={() => setSetup({ ...setup, x: 0, y: 0, angle: (setup.angle + 90) % 360 })}
              >
                <RotateCw size={17} />
                Повернуть
              </button>
              <button type="button" className="po-primary" disabled={disabled} onClick={commit}>
                Сохранить фото
              </button>
            </>
          )}
        </>
      )}
      <button type="button" className="ob-button" disabled={disabled} onClick={cancel}>
        Отменить
      </button>
    </section>
  );
}
