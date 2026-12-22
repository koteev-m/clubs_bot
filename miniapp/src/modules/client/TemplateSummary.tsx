import {
  CalendarDays,
  Clock3,
  Hourglass,
  Armchair,
  BookOpen,
} from 'lucide-react';
import {
  describeConfiguration,
  keys,
  sections,
  type Revision,
} from './templateConfig';
import './templates.css';

export const icons = {
  weekly: CalendarDays,
  booking: Hourglass,
  tables: Armchair,
  finance: BookOpen,
  modules: Clock3,
};

export default function TemplateSummary({ revision }: { revision: Revision }) {
  const notes = describeConfiguration(revision.settings);
  return (
    <section className="po-card ob-card ct-summary">
      <span className="ct-tag">
        Версия {revision.version} ·{' '}
        {revision.published ? 'Опубликована' : 'Черновик'}
      </span>
      <h2>{revision.name}</h2>
      {keys.map((key) => {
        const Icon = icons[key];
        return (
          notes[key] && (
            <div className="ct-line" key={key}>
              <Icon size={19} aria-hidden />
              <div>
                <strong>{sections[key]}</strong>
                {notes[key]?.map((value, i) => (
                  <p key={i}>{value}</p>
                ))}
              </div>
            </div>
          )
        );
      })}
    </section>
  );
}
