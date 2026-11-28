import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Element to render (default `div`; `li` inside lists, `article` for standalone items). */
  as?: 'div' | 'li' | 'article' | 'section';
  /** Active (selected story card): surface-2 with an accent-line border. */
  active?: boolean;
  /** Hover raises the border to line-strong (pair with a focusable child or tabIndex). */
  interactive?: boolean;
  children?: ReactNode;
}

/** Card surface (e1): surface-1, line-subtle border, 8 px radius, padding 16 (phones) / 20. */
export function Card({ as: Tag = 'div', active, interactive, className, children, ...rest }: CardProps) {
  return (
    <Tag
      data-active={active || undefined}
      {...rest}
      className={cx(
        'rounded-surface border p-4 sm:p-5',
        active ? 'border-accent-line bg-surface-2' : 'border-line-subtle bg-surface-1',
        interactive && 'transition-colors duration-(--dur-fast) hover:border-line-strong',
        className,
      )}
    >
      {children}
    </Tag>
  );
}
