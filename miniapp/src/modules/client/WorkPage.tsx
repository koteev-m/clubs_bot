import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Shell } from './OnboardingShared';
import './work-page.css';

type Props = {
  title: string;
  subtitle?: string;
  back: () => void;
  backLabel?: string;
  backDisabled?: boolean;
  children: ReactNode;
  tools?: ReactNode;
};

export function WorkPage({
  title,
  subtitle,
  back,
  backDisabled,
  backLabel = 'Назад',
  tools,
  children,
}: Props) {
  return (
    <Shell
      compact
      title={title}
      subtitle={subtitle}
      back={back}
      backDisabled={backDisabled}
    >
      <div className="work-page">
        <header className="work-heading">
          <button
            type="button"
            aria-label={backLabel}
            onClick={back}
            disabled={backDisabled}
          >
            <ArrowLeft size={20} aria-hidden />
          </button>
          <div>
            {subtitle && <span>{subtitle}</span>}
            <h1>{title}</h1>
          </div>
          {tools}
        </header>
        {children}
      </div>
    </Shell>
  );
}

export function WorkSearch({
  label,
  query,
  setQuery,
  placeholder = label,
}: {
  label: string;
  query: string;
  setQuery: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      type="search"
      className="work-filter"
      aria-label={label}
      placeholder={placeholder}
      autoComplete="off"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
    />
  );
}

export function matchesWorkSearch(
  query: string,
  ...values: (string | null | undefined)[]
) {
  const normalize = (x: string) =>
    x.toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/№/g, '');
  const text = normalize(values.join(' '));
  return normalize(query)
    .trim()
    .split(/\s+/)
    .every((term) => text.includes(term));
}
