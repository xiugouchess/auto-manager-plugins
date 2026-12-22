import { useMemo, useState, type ChangeEvent } from 'react';

export type ThemedSelectOption = {
  value: string;
  label: string;
  searchText?: string;
  disabled?: boolean;
};

export function ThemedSelect({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
  placeholder,
  searchable,
  searchPlaceholder,
}: {
  value: string;
  options: ThemedSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
}) {
  const [query, setQuery] = useState('');
  const filteredOptions = useMemo(() => {
    const q = searchable ? query.trim().toLowerCase() : '';
    if (!q) {
      return options;
    }
    return options.filter((option) => {
      if (option.value === value) {
        return true;
      }
      const haystack = `${option.label} ${option.value} ${option.searchText || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [options, query, searchable, value]);
  const handleChange = (event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value);
  const hasEmptyOption = options.some((option) => option.value === '');
  const selectEl = (
    <select className="themed-select" value={value} onChange={handleChange} disabled={disabled} aria-label={ariaLabel}>
      {placeholder && !hasEmptyOption ? <option value="">{placeholder}</option> : null}
      {filteredOptions.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
  if (!searchable) {
    return selectEl;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={searchPlaceholder || '搜索选项'}
        disabled={disabled}
        autoComplete="off"
      />
      {selectEl}
    </div>
  );
}
