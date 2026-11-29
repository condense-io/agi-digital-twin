import type { Ref } from 'react';
import { SearchField } from '@/ui/primitives';

/** The header search field: Enter opens the first result, ArrowDown moves to the results, Escape clears. */
export function SearchBox({
  value,
  onChange,
  onEnter,
  onArrowDown,
  inputRef,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  onArrowDown: () => void;
  inputRef: Ref<HTMLInputElement>;
  className?: string;
}) {
  return (
    <SearchField
      ref={inputRef}
      value={value}
      onChange={onChange}
      label="Search trouble codes"
      placeholder="Code or words, for example P0A9 or contactor"
      aria-controls="dtclib-results"
      aria-describedby="dtclib-results-status"
      aria-keyshortcuts="/"
      enterKeyHint="search"
      className={className}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onEnter();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onArrowDown();
        } else if (e.key === 'Escape' && value) {
          e.preventDefault();
          e.stopPropagation();
          onChange('');
        }
      }}
    />
  );
}
