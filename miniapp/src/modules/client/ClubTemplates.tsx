import { useEffect, useState } from 'react';
import { ChevronRight, Layers3, Plus } from 'lucide-react';
import { useRemote, useCommand } from './onboarding.hooks';
import { authorityLost } from './onboarding.api';
import {
  Shell,
  CommandState,
  RemoteState,
  useUnsavedChanges,
  useTelegramClosingConfirmation,
} from './OnboardingShared';
import TemplateEditor from './TemplateEditor';
import TemplateSummary from './TemplateSummary';
import { latest, type Library, type Revision } from './templateConfig';

type Panel = 'library' | 'editor' | 'detail' | 'publish';
export default function ClubTemplates({
  credential,
  clientId,
  back,
  reportDirty,
  reportPending,
}: {
  credential: string;
  clientId: string;
  back: () => void;
  reportDirty: (value: boolean) => void;
  reportPending: (value: boolean) => void;
}) {
  const path = '/api/client/clients/' + clientId + '/templates';
  const remote = useRemote<Library>(credential, path, undefined, {
    retainOnForeground: true,
    retainOnFailure: true,
  });
  const command = useCommand<Revision>(credential);
  const [panel, show] = useState<Panel>('library');
  const [selected, select] = useState<Revision>();
  const denied =
    authorityLost(remote.error) ||
    authorityLost(command.error) ||
    Boolean(remote.data && remote.data.clientId !== clientId);
  const editing = panel === 'editor' && !denied;
  const leave = useUnsavedChanges(editing, reportDirty);
  useTelegramClosingConfirmation(editing || command.blocked);
  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);
  useEffect(() => {
    if (denied) {
      select(undefined);
      show('library');
    }
  }, [denied]);
  const rows =
    !denied && remote.data?.clientId === clientId ? remote.data.revisions : [];
  const heads = latest(rows);
  const current = rows.find((row) => row.id === selected?.id);
  const head = heads.find((row) => row.family === selected?.family);
  const outdated =
    selected &&
    (selected.id !== head?.id || current?.published !== selected.published);
  const blocked =
    command.blocked || remote.stale || remote.loading || Boolean(remote.error);
  const move = (next: Panel, row?: Revision) => {
    if (command.blocked) return;
    command.reset();
    select(row);
    show(next);
  };
  const done = (row: Revision) => {
    select(row);
    show('detail');
    remote.refresh();
  };
  const title = {
    library: 'Шаблоны заведений',
    detail: 'Состав шаблона',
    editor: selected ? 'Новая версия' : 'Новый шаблон',
    publish: 'Публикация шаблона',
  };
  return (
    <Shell
      title={title[panel]}
      backDisabled={command.blocked}
      back={() => {
        if (!leave()) return;
        if (panel === 'library') back();
        else if (panel === 'publish' || (editing && selected))
          move('detail', selected);
        else move('library');
      }}
    >
      <div className="ct">
        <RemoteState {...remote} />
        {denied ? (
          <p role="alert">
            Шаблоны доступны только действующему владельцу сети.
          </p>
        ) : (
          remote.data && (
            <>
              {panel === 'library' && (
                <>
                  <p className="ct-hint">
                    Соберите настройки один раз и выбирайте их при создании
                    новых заведений в этой сети.
                  </p>
                  {heads.map((row) => (
                    <button
                      key={row.id}
                      className="po-card ct-row"
                      onClick={() => move('detail', row)}
                    >
                      <Layers3 size={21} aria-hidden />
                      <span>
                        <strong>{row.name}</strong>
                        <small>
                          Версия {row.version} ·{' '}
                          {row.published ? 'Опубликована' : 'Черновик'}
                        </small>
                      </span>
                      <ChevronRight size={18} aria-hidden />
                    </button>
                  ))}
                  <button
                    className="po-primary"
                    disabled={blocked}
                    onClick={() => move('editor')}
                  >
                    <Plus size={18} aria-hidden /> Новый шаблон
                  </button>
                </>
              )}
              {editing && (
                <TemplateEditor
                  source={selected}
                  disabled={blocked || Boolean(outdated)}
                  submit={(name, settings) =>
                    command.run(
                      path,
                      {
                        name,
                        settings,
                        ...(selected
                          ? {
                              baseId: selected.id,
                              basePublished: selected.published,
                            }
                          : {}),
                      },
                      done,
                    )
                  }
                />
              )}
              {selected && !editing && (
                <TemplateSummary revision={current ?? selected} />
              )}
              {selected && panel === 'detail' && (
                <>
                  {head?.id === selected.id && (
                    <>
                      {!current?.published && (
                        <button
                          disabled={blocked}
                          className="po-primary"
                          onClick={() => move('publish', selected)}
                        >
                          Опубликовать шаблон
                        </button>
                      )}
                      <button
                        className="ob-button"
                        disabled={blocked}
                        onClick={() => move('editor', current)}
                      >
                        Создать новую версию
                      </button>
                    </>
                  )}
                  {rows.some(
                    (row) =>
                      row.family === selected.family && row.id !== selected.id,
                  ) && (
                    <section className="ct-history">
                      <h2>Другие версии</h2>
                      {rows
                        .filter(
                          (row) =>
                            row.family === selected.family &&
                            row.id !== selected.id,
                        )
                        .map((row) => (
                          <button
                            key={row.id}
                            className="ob-button"
                            onClick={() => move('detail', row)}
                          >
                            Версия {row.version} ·{' '}
                            {row.published ? 'Опубликована' : 'Черновик'}
                          </button>
                        ))}
                    </section>
                  )}
                </>
              )}
              {panel === 'publish' && selected && (
                <>
                  <p className="ct-hint">
                    Эта версия станет доступна при создании заведений в вашей
                    сети. Существующие клубы сохранят свои настройки.
                  </p>
                  <button
                    className="po-primary"
                    disabled={blocked || outdated}
                    onClick={() =>
                      command.run(
                        path + '/publish',
                        { revisionId: selected.id, confirmed: true },
                        done,
                      )
                    }
                  >
                    Подтвердить публикацию
                  </button>
                </>
              )}
              {(editing || panel === 'publish') && outdated && (
                <p className="po-notice" role="alert">
                  Версия изменилась. Вернитесь к списку и откройте последнюю
                  версию.
                </p>
              )}
            </>
          )
        )}
        <CommandState command={command} refresh={remote.refresh} />
      </div>
    </Shell>
  );
}
