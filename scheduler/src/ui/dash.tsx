'use client';
// Copies of cms-web's dashboard components (StatCard, FilterBar) with the same classes, plus breadcrumbs.
import { Fragment } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight } from '@fortawesome/free-solid-svg-icons';

type Accent = 'red' | 'blue' | 'purple' | 'green' | 'yellow' | 'orange' | 'white';
const ACCENT: Record<Accent, string> = {
  red: 'text-red-400', blue: 'text-blue-400', purple: 'text-purple-400', green: 'text-green-400',
  yellow: 'text-yellow-400', orange: 'text-orange-400', white: 'text-white',
};

export function StatCard({ label, value, accent = 'white', sub }: { label: string; value: React.ReactNode; accent?: Accent; sub?: React.ReactNode }) {
  return (
    <div className="block bg-gray-800 rounded-lg p-3 min-w-0">
      <div className="text-xs text-gray-400 mb-1">{label}</div>
      <div className={`text-lg font-bold truncate ${ACCENT[accent]}`}>{value}</div>
      {sub && <div className="text-[11px] text-gray-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

/** A breadcrumb part; with `go` it is a link back up. */
export type Crumb = { label: React.ReactNode; go?: () => void };

/** Sticky page header: breadcrumbs (or a title) on the left, the page's controls on the right. */
export function FilterBar({ title, crumbs, children }: { title?: string; crumbs?: Crumb[]; children?: React.ReactNode }) {
  const parts: Crumb[] = crumbs ?? (title ? [{ label: title }] : []);
  return (
    <div className="sticky top-0 z-20 -mx-4 md:-mx-6 px-4 md:px-6 py-2 mb-4 bg-gray-900/95 backdrop-blur border-b border-gray-800 flex items-center justify-between gap-4 flex-wrap min-h-[49px]">
      <nav className="flex items-center gap-2 min-w-0 text-sm" aria-label="breadcrumb">
        {parts.map((c, i) => {
          const last = i === parts.length - 1;
          return (
            <Fragment key={i}>
              {i > 0 && <FontAwesomeIcon icon={faChevronRight} className="text-[10px] text-gray-600 flex-shrink-0" />}
              {c.go && !last
                ? <button onClick={c.go} className="text-gray-400 hover:text-white transition truncate">{c.label}</button>
                : <h1 className={`truncate ${last ? 'font-semibold text-white' : 'text-gray-400'}`}>{c.label}</h1>}
            </Fragment>
          );
        })}
      </nav>
      <div className="ml-auto flex items-center gap-2 flex-wrap">{children}</div>
    </div>
  );
}
