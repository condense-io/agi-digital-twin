/**
 * Header band of the app pages (scenarios launcher, Service Center, DTC library): heading, one-line description,
 * a right slot (switches, chips) and an optional second row.
 */
import type { ReactNode } from 'react';

export function PageHeader({ title, description, right, children }: { title: string; description?: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <header className="shrink-0 border-b border-line-subtle bg-base px-(--page-margin) py-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-heading text-text-hi">{title}</h1>
          {description && <p className="mt-1 max-w-3xl text-body-sm text-text-mid">{description}</p>}
        </div>
        {right}
      </div>
      {children}
    </header>
  );
}
