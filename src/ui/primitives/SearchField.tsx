import { useId, type InputHTMLAttributes, type Ref } from 'react';
import { Search, X } from 'lucide-react';
import { cx } from './cx';
import { Icon } from './Icon';

export interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string;
  onChange: (v: string) => void;
  /** Accessible name (visually hidden; the placeholder is not a label). */
  label: string;
  ref?: Ref<HTMLInputElement>;
}

/** 32 px search input: leading search icon, clear button while it has text (Escape also clears). */
export function SearchField({ value, onChange, label, className, id, placeholder = 'Search', ref, ...rest }: SearchFieldProps) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={cx('relative flex h-8 items-center', className)}>
      <label htmlFor={fid} className="sr-only">
        {label}
      </label>
      <span aria-hidden="true" className="pointer-events-none absolute left-2.5 text-text-dim">
        <Icon icon={Search} />
      </span>
      <input
        ref={ref}
        id={fid}
        type="text"
        inputMode="search"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
        {...rest}
        className="h-full w-full rounded-control border border-line-control bg-surface-2 pl-8 pr-8 text-body-sm text-text-hi placeholder:text-text-dim focus-visible:border-accent"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          className="absolute right-1 inline-flex size-6 items-center justify-center rounded-control text-text-mid hover:bg-surface-3 hover:text-text-hi"
        >
          <Icon icon={X} />
        </button>
      ) : null}
    </div>
  );
}
