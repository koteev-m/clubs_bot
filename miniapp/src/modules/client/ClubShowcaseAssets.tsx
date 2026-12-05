import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FilePickerInput } from '../../shared/ui/FilePickerInput';
import ClubShowcaseImage, { type ShowcaseImageAccess } from './ClubShowcaseImage';
import { showcaseFormats, type ShowcaseRef, type ShowcaseAsset } from './clubShowcase.types';

export function ShowcaseUploadField({ label, disabled, multiple, choose }: {
  label: string;
  disabled?: boolean;
  multiple?: boolean;
  choose: (files: File[]) => void;
}) {
  const [waiting, setWaiting] = useState(0);
  return <><label className="cse-file" aria-disabled={disabled || undefined}>
    <ImagePlus aria-hidden="true" size={18} />{label}
    <FilePickerInput aria-label={label} accept={showcaseFormats.join(',')} disabled={disabled} multiple={multiple}
      onFiles={choose} onFilesWaiting={setWaiting} />
  </label>
  {waiting > 0 && <p role="status">Выбрано файлов: {waiting}. Ожидаем восстановления доступа.</p>}</>;
}

export default function ClubShowcaseAsset({ label, imageClass, crop, reference, asset, access, update, upload, remove, up, down, disabled, feedback }: {
  label: string;
  imageClass: string;
  crop?: boolean;
  reference?: ShowcaseRef | null;
  asset?: ShowcaseAsset;
  access: ShowcaseImageAccess;
  update: (reference: ShowcaseRef) => void;
  upload?: (files: File[]) => void;
  remove: () => void;
  up?: () => void;
  down?: () => void;
  disabled?: boolean;
  feedback?: ReactNode;
}) {
  return <section className="cse-asset" aria-label={label}>
    <h3>{label}</h3>
    {reference && <>
      <ClubShowcaseImage access={access} reference={reference} image={asset?.preview}
        variant="preview" className={imageClass} crop={crop} retryable />
      <label className="ob-field cse-alt"><span>Описание изображения · {label}</span>
        <input type="text" disabled={disabled} value={reference.alt} maxLength={240} onChange={(e) => update({ ...reference, alt: e.target.value })} />
      </label>
      {crop && <details className="cse-crop">
        <summary>Кадрирование</summary>
        <label>По горизонтали
          <input type="range" disabled={disabled} min="0" max="100" value={Math.round(reference.focusX * 100)}
            onChange={(e) => update({ ...reference, focusX: e.target.valueAsNumber / 100 })} />
        </label>
        <label>По вертикали
          <input type="range" disabled={disabled} min="0" max="100" value={Math.round(reference.focusY * 100)}
            onChange={(e) => update({ ...reference, focusY: e.target.valueAsNumber / 100 })} />
        </label>
        <button type="button" className="ob-button" disabled={disabled}
          onClick={() => update({ ...reference, focusX: 0.5, focusY: 0.5 })}>По центру</button>
      </details>}
    </>}
    <div className="cse-actions">
      {upload && <ShowcaseUploadField label={(reference ? 'Заменить' : 'Загрузить') + ' · ' + label} choose={upload} disabled={disabled} />}
      {reference && <>
        {up && <button type="button" className="cse-icon" disabled={disabled} aria-label={'Поднять: ' + label} onClick={up}><ArrowUp /></button>}
        {down && <button type="button" className="cse-icon" disabled={disabled} aria-label={'Опустить: ' + label} onClick={down}><ArrowDown /></button>}
        <button type="button" className="cse-icon" disabled={disabled} aria-label={'Убрать: ' + label} onClick={remove}><Trash2 /></button>
      </>}
    </div>
    {feedback}
  </section>;
}
