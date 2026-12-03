import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from 'lucide-react';
import ClubShowcaseImage, { type ShowcaseImageAccess } from './ClubShowcaseImage';
import { showcaseFormats, type ShowcaseRef, type ShowcaseAsset } from './clubShowcase.types';

export function ShowcaseUploadField({ label, disabled, choose }: {
  label: string;
  disabled?: boolean;
  choose: (file: File) => void;
}) {
  return <label className="cse-file" aria-disabled={disabled || undefined}>
    <ImagePlus aria-hidden="true" size={18} />{label}
    <input type="file" accept={showcaseFormats.join(',')} disabled={disabled}
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) choose(file);
      }} />
  </label>;
}

export default function ClubShowcaseAsset({ label, imageClass, crop, reference, asset, access, update, upload, remove, up, down }: {
  label: string;
  imageClass: string;
  crop?: boolean;
  reference?: ShowcaseRef | null;
  asset?: ShowcaseAsset;
  access: ShowcaseImageAccess;
  update: (reference: ShowcaseRef) => void;
  upload?: (file: File) => void;
  remove: () => void;
  up?: () => void;
  down?: () => void;
}) {
  return <section className="cse-asset" aria-label={label}>
    <h3>{label}</h3>
    {reference && <>
      <ClubShowcaseImage access={access} reference={reference} image={asset?.preview}
        variant="preview" className={imageClass} crop={crop} />
      <label className="ob-field cse-alt"><span>Описание изображения · {label}</span>
        <input type="text" value={reference.alt} maxLength={240} onChange={(e) => update({ ...reference, alt: e.target.value })} />
      </label>
      {crop && <details className="cse-crop">
        <summary>Кадрирование</summary>
        <label>По горизонтали
          <input type="range" min="0" max="100" value={Math.round(reference.focusX * 100)}
            onChange={(e) => update({ ...reference, focusX: e.target.valueAsNumber / 100 })} />
        </label>
        <label>По вертикали
          <input type="range" min="0" max="100" value={Math.round(reference.focusY * 100)}
            onChange={(e) => update({ ...reference, focusY: e.target.valueAsNumber / 100 })} />
        </label>
        <button type="button" className="ob-button"
          onClick={() => update({ ...reference, focusX: 0.5, focusY: 0.5 })}>По центру</button>
      </details>}
    </>}
    <div className="cse-actions">
      {upload && <ShowcaseUploadField label={(reference ? 'Заменить' : 'Загрузить') + ' · ' + label} choose={upload} />}
      {reference && <>
        {up && <button type="button" className="cse-icon" aria-label={'Поднять: ' + label} onClick={up}><ArrowUp /></button>}
        {down && <button type="button" className="cse-icon" aria-label={'Опустить: ' + label} onClick={down}><ArrowDown /></button>}
        <button type="button" className="cse-icon" aria-label={'Убрать: ' + label} onClick={remove}><Trash2 /></button>
      </>}
    </div>
  </section>;
}
