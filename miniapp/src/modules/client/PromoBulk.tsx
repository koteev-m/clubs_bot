import { useMemo, useState } from 'react';
import { previewGuestNames } from './promoterGuestListNames';

export function PromoBulk({
  remaining,
  draft,
  context,
  setDraft,
  save,
  existing = [],
  existingMatch = false,
  dirty,
  finished,
}: {
  remaining?: number;
  draft?: string;
  context?: string;
  setDraft?: (raw:string)=>void;
  finished?: () => void;
  existing?: string[];
  existingMatch?: boolean;
  dirty?: (value: boolean) => void;
  save: (names: string[], duplicates: boolean, done: () => void) => void;
}) {
  const [value, setValue] = useState('');
  const raw = draft ?? value;
  const [sent, setSent] = useState<string[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [checked, setChecked] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const review = useMemo(() => {
    const keys = new Set([...existing, ...sent].map((s) => s.trim().toLowerCase()));
    return {
      tooLong: raw.split(/\r\n|\n|\r/).some((line) => line.length > 5000),
      rows: raw.split(/\r\n|\n|\r/).flatMap((text, index) => {
        if (!text.trim()) return [];
        const parsed = previewGuestNames(text, [], false).rows[0];
        const name = parsed?.name ?? text;
        const duplicate = keys.has(name.toLowerCase());
        keys.add(name.toLowerCase());
        return [{ line: index + 1, name, valid: parsed?.valid ?? false, duplicate }];
      }),
    };
  }, [raw, existing, sent]);
  const rows = review.rows.filter((row) => selected.includes(row.line));
  const duplicates = existingMatch || rows.some((r) => r.duplicate);
  const page = Math.max(0, Math.min(50, remaining ?? 50));
  const ready =
    !review.tooLong &&
    rows.length > 0 &&
    rows.length <= page &&
    rows.every((row) => row.valid) &&
    (!duplicates || confirm);
  const overflow = review.rows.length > page;
  function change(value: string) {
    if (setDraft) setDraft(value);
    else setValue(value);
    dirty?.(Boolean(value.trim()));
    setChecked(false);
    setConfirm(false);
    setSelected([]);
  }
  return (
    <section className="pc-card">
      <h2>Вставить список</h2>
      {sent.length > 0 && (
        <p role="status">
          Сохранено {sent.length} · осталось строк {review.rows.length}
        </p>
      )}
      <label>
        По одному гостю на строку
        <textarea value={raw} rows={5} onChange={(e) => change(e.target.value)} placeholder="Имя и фамилия" />
      </label>
      <small>За один раз до 50 имён. Отправки приглашений не будет.</small>
      {!checked && remaining===0 && <p className="pc-notice" role="status">
        Мест не осталось. Неотправленные строки остаются в поле. Скопируйте их перед выходом.
      </p>}
      {!checked && (
        <button
          disabled={!raw.trim()}
          onClick={() => {
            setChecked(true);
            if (!overflow) setSelected(review.rows.filter((r) => r.valid).map((r) => r.line));
          }}
        >
          Проверить список
        </button>
      )}
      {checked && (
        <>
          <p>
            Выбрано {selected.length} из {review.rows.length}
            {remaining == null ? ' · до 50 за раз' : ' · доступно ' + remaining}
          </p>
          {review.tooLong && <p role="alert">Текст слишком длинный. Разделите длинную строку на части.</p>}
          {overflow && (
            <>
              <small>Все строки сохранены в черновике. Выберите имена для этой части.</small>
              {page === 0 && <small>Свободных мест пока нет. Скопируйте оставшиеся строки перед выходом.</small>}
              {page > 0 && (
                <button
                  disabled={!page}
                  onClick={() => {
                    setSelected(
                      review.rows
                        .filter((r) => r.valid)
                        .slice(0, page)
                        .map((r) => r.line),
                    );
                    setConfirm(false);
                  }}
                >
                  Выбрать первые {page} подходящих
                </button>
              )}
            </>
          )}
          <div className="pc-review">
            {review.rows.map((r) => (
              <label key={r.line} className="pc-check">
                <input
                  type="checkbox"
                  checked={selected.includes(r.line)}
                  disabled={!r.valid}
                  onChange={() => {
                    setSelected(
                      selected.includes(r.line) ? selected.filter((n) => n !== r.line) : [...selected, r.line],
                    );
                    setConfirm(false);
                  }}
                />
                <span>
                  {r.line}. {r.name}
                  <small className="pc-warning">
                    {!r.valid ? 'Проверьте имя' : r.duplicate ? 'Возможное совпадение' : ''}
                  </small>
                </span>
              </label>
            ))}
          </div>
          {existingMatch && (
            <p role="alert">Одно из выбранных имён уже есть в этом списке. Проверьте совпадения.</p>
          )}
          {duplicates && (
            <label className="pc-check">
              <input type="checkbox" checked={confirm} onChange={() => setConfirm(!confirm)} />
              Сохранить совпадающие имена отдельно
            </label>
          )}
          {context && <div className="pc-notice">
            <strong>{context}</strong>
            <small>Выбрано {selected.length} из {review.rows.length}. Остальные строки останутся в поле.</small>
          </div>}
          <button
            className="pc-main"
            disabled={!ready}
            onClick={() => {
              const names = rows.map((r) => r.name);
              save(names, confirm, () => {
                if (rows.length === review.rows.length) finished?.();
                setSent((prev) => [...prev, ...names]);
                change(
                  raw.split(/\r\n|\n|\r/)
                    .filter((_line,index) => !selected.includes(index+1))
                    .join('\n'),
                );
              });
            }}
          >
            Добавить выбранных · {rows.length}
          </button>
        </>
      )}
    </section>
  );
}
