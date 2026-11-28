import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'glass';
export type ButtonSize = 'sm' | 'md' | 'lg';

const SIZE: Record<ButtonSize, string> = {
  sm: 'h-7 gap-1.5 px-2 text-caption font-medium',
  md: 'h-8 gap-1.5 px-3 text-body-sm font-medium',
  lg: 'h-11 gap-2 px-5 type-button-lg', // landing CTAs only
};

const ICON_SIZE: Record<ButtonSize, string> = { sm: 'size-7', md: 'size-8', lg: 'size-11' };

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-pressed',
  secondary: 'border border-line-control text-text-hi hover:bg-surface-2 active:ring-1 active:ring-inset active:ring-accent-line',
  ghost: 'text-text-mid hover:bg-surface-2 hover:text-text-hi active:ring-1 active:ring-inset active:ring-accent-line',
  glass: 'glass text-text-hi hover:bg-surface-3',
};

const BASE =
  'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-control transition-colors duration-(--dur-fast) ease-standard ' +
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-pressed:text-text-hi aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-accent-line';

/** Class string for a button look (use on links styled as buttons, e.g. router `<Link>` CTAs). */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string): string {
  return cx(BASE, SIZE[size], VARIANT[variant], className);
}

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Toggle state (sets aria-pressed); undefined for a plain action button. */
  pressed?: boolean;
  /** Shows a spinner and sets aria-busy; clicks are ignored while loading. */
  loading?: boolean;
  /** Disabled stays focusable (aria-disabled), at 45 % opacity; clicks are ignored. */
  disabled?: boolean;
  /** React 19 passes refs as props: the underlying <button>. */
  ref?: Ref<HTMLButtonElement>;
}

/** Text button: primary / secondary / ghost / glass, sm 28 · md 32 · lg 44 px; verb-first, sentence-case labels. */
export function Button({ variant = 'secondary', size = 'md', pressed, loading, disabled, className, children, onClick, type, ...rest }: ButtonProps) {
  const inert = disabled || loading;
  return (
    <button
      type={type ?? 'button'}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      aria-busy={loading || undefined}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        if (inert) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
      className={buttonClass(variant, size, className)}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'aria-label'> {
  /** Accessible name (required: the button shows only an icon). */
  label: string;
  icon: ReactNode;
}

/** Square icon-only button with a required accessible name; sm 28 · md 32 · lg 44 px (44 = touch target). */
export function IconButton({ label, icon, variant = 'ghost', size = 'md', className, ...rest }: IconButtonProps) {
  return (
    <Button aria-label={label} variant={variant} size={size} className={cx(ICON_SIZE[size], '!px-0', className)} {...rest}>
      {icon}
    </Button>
  );
}

function Spinner() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="animate-spin">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" />
      <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
