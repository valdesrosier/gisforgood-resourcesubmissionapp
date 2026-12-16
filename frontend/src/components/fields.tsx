/** Small controlled inputs. No <form> tags anywhere: onChange/onClick only (per spec). */

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { choicesOf, plainText, type Choice, type ChoiceListName } from '@shared/codes';
import { filterOptions, type ComboOption } from './comboFilter';

export type { ComboOption } from './comboFilter';

type Options = ChoiceListName | readonly Choice[];
const resolve = (o: Options): readonly Choice[] => (typeof o === 'string' ? choicesOf(o) : o);

function Label(props: { label: string; required?: boolean; htmlFor?: string }) {
  return (
    <span className="field-label">
      {props.label}{props.required ? <span className="req">*</span> : null}
    </span>
  );
}

function Help(props: { hint?: string; error?: string }) {
  return (
    <>
      {props.hint ? <p className="help">{props.hint}</p> : null}
      {props.error ? <p className="field-error" role="alert">{props.error}</p> : null}
    </>
  );
}

export function TextField(props: {
  label: string; value: string | null; onChange: (v: string | null) => void;
  required?: boolean; maxLength?: number; multiline?: boolean; hint?: string; error?: string;
  readOnly?: boolean; placeholder?: string;
}) {
  const { label, value, onChange, required, maxLength, multiline, hint, error, readOnly, placeholder } = props;
  const set = (v: string) => onChange(v === '' ? null : v);
  return (
    <label className="field">
      <Label label={label} required={required} />
      {multiline ? (
        <textarea
          className="textarea" value={value ?? ''} maxLength={maxLength} rows={4} readOnly={readOnly}
          placeholder={placeholder} aria-invalid={!!error} onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          className="input" type="text" value={value ?? ''} maxLength={maxLength} readOnly={readOnly}
          placeholder={placeholder} aria-invalid={!!error} onChange={(e) => set(e.target.value)}
        />
      )}
      {maxLength && (value?.length ?? 0) > maxLength * 0.9 ? (
        <p className="help">{value?.length ?? 0} / {maxLength}</p>
      ) : null}
      <Help hint={hint} error={error} />
    </label>
  );
}

/** Date picker; value is YYYY-MM-DD. */
export function DateField(props: {
  label: string; value: string | null; onChange: (v: string | null) => void;
  required?: boolean; hint?: string; error?: string; readOnly?: boolean;
}) {
  const { label, value, onChange, required, hint, error, readOnly } = props;
  return (
    <label className="field">
      <Label label={label} required={required} />
      <input
        className="input input--date" type="date" value={value ?? ''} readOnly={readOnly} aria-invalid={!!error}
        min="1900-01-01" max="2100-12-31" onChange={(e) => onChange(e.target.value || null)}
      />
      <Help hint={hint} error={error} />
    </label>
  );
}

/** Single select. The selected option's definition is shown under the control. */
export function SelectField(props: {
  label: string; value: string | null; options: Options; onChange: (v: string | null) => void;
  required?: boolean; hint?: string; error?: string; readOnly?: boolean; blankLabel?: string;
}) {
  const { label, value, onChange, required, hint, error, readOnly, blankLabel } = props;
  const choices = resolve(props.options);
  const selected = choices.find((c) => c.code === value);
  return (
    <label className="field">
      <Label label={label} required={required} />
      <select
        className="select" value={value ?? ''} disabled={readOnly} aria-invalid={!!error}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">{blankLabel ?? '— not set —'}</option>
        {choices.map((c) => (
          <option key={c.code} value={c.code} title={plainText(c.definition)}>{plainText(c.label)}</option>
        ))}
      </select>
      <Help hint={selected?.definition && !(readOnly && hint) ? plainText(selected.definition) : hint} error={error} />
    </label>
  );
}

/**
 * Dropdown with type-to-filter. Opening it (click, Alt+Down or the chevron) always lists every
 * option, whatever is selected; typing narrows the list. A value not in the list (for example a
 * drafted spelling) stays visible so validation can flag it.
 */
export function Combobox(props: {
  id: string; label: string; value: string | null; options: readonly ComboOption[];
  onChange: (v: string | null) => void;
  required?: boolean; hint?: string; error?: string; placeholder?: string;
  /** Shown when the list has no options at all. */
  emptyMessage?: string;
  loading?: boolean;
}) {
  const { id, label, value, options, onChange, required, hint, error, placeholder, emptyMessage, loading } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = options.find((o) => o.value === value);
  const shown = useMemo(() => (query ? filterOptions(options, query) : [...options]), [options, query]);
  const grouped = !query && shown.some((o) => o.group);
  const listId = `${id}-list`;
  const optionId = (i: number) => `${id}-opt-${i}`;

  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(active))}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const openList = () => {
    if (open) return;
    setQuery(null);
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = () => { setOpen(false); setQuery(null); setActive(-1); };
  const choose = (o: ComboOption) => { onChange(o.value); close(); };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { openList(); return; }
      if (!shown.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a < 0 ? 0 : (a + step + shown.length) % shown.length));
    } else if (e.key === 'Enter') {
      if (open && shown[active]) { e.preventDefault(); choose(shown[active]); }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); close(); }
    } else if (e.key === 'Tab') {
      close();
    }
  };

  // While open the input holds only the typed filter; the current value shows as the placeholder.
  const display = open ? query ?? '' : selected?.label ?? value ?? '';
  const shownPlaceholder = open ? selected?.label ?? value ?? placeholder : placeholder;

  return (
    <div className="field combo">
      <label className="field-label" htmlFor={id}>
        {label}{required ? <span className="req">*</span> : null}
      </label>
      <div className="combo-control">
        <input
          ref={inputRef} id={id} className="input combo-input" type="text" role="combobox" autoComplete="off"
          aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={!!error}
          aria-activedescendant={open && active >= 0 && shown[active] ? optionId(active) : undefined}
          value={display} placeholder={shownPlaceholder ?? undefined}
          onMouseDown={() => { if (!open) openList(); }}
          onFocus={openList}
          onBlur={close}
          onKeyDown={onKeyDown}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        />
        {value != null && !required ? (
          <button type="button" className="combo-clear" aria-label={`Clear ${label}`} tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(null); close(); }}>×</button>
        ) : null}
        <button type="button" className="combo-toggle" aria-label={open ? 'Close list' : 'Show all options'} tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { if (open) { close(); } else { inputRef.current?.focus(); openList(); } }} />
      </div>
      {open && (
        <ul ref={listRef} id={listId} className="combo-list" role="listbox" aria-label={label}
          onMouseDown={(e) => e.preventDefault()}>
          {loading ? <li className="combo-empty">Loading…</li>
            : !options.length ? <li className="combo-empty">{emptyMessage ?? 'No options.'}</li>
            : !shown.length ? <li className="combo-empty">Nothing matches “{query}”.</li>
            : shown.map((o, i) => (
              <Fragment key={o.value}>
                {grouped && o.group && o.group !== shown[i - 1]?.group ? (
                  <li className="combo-group" role="presentation">{o.group}</li>
                ) : null}
                <li id={optionId(i)} role="option" aria-selected={o.value === value}
                  className={['combo-option', i === active ? 'is-active' : '', o.value === value ? 'is-selected' : ''].join(' ')}
                  onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => choose(o)}>
                  <span className="combo-option-label">{o.label}</span>
                  {o.detail ? <span className="combo-option-detail">{o.detail}</span> : null}
                </li>
              </Fragment>
            ))}
        </ul>
      )}
      <Help hint={hint} error={error} />
    </div>
  );
}

/** Small padlock marking a value that can't be removed. */
function LockIcon() {
  return (
    <svg className="chip-lock" viewBox="0 0 16 16" width="11" height="11" role="img" aria-label="locked">
      <path fill="currentColor" d="M5 7V5a3 3 0 0 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z" />
    </svg>
  );
}

/**
 * Chip multi-select. Each chip's definition is available as a tooltip. `locked` codes (already on a
 * catalog record being edited, ADR-0011) show as selected and can't be removed; a locked code that
 * is no longer in the choice list still shows, as its stored code, and is kept.
 */
export function MultiSelectField(props: {
  label: string; value: string[] | null; options: Options; onChange: (v: string[] | null) => void;
  required?: boolean; hint?: string; error?: string; locked?: readonly string[];
}) {
  const { label, value, onChange, required, hint, error, locked } = props;
  const choices = resolve(props.options);
  const selected = new Set([...(value ?? []), ...(locked ?? [])]);
  const known = new Set(choices.map((c) => c.code));
  const legacy = [...selected].filter((c) => !known.has(c) && locked?.includes(c));
  const toggle = (code: string) => {
    if (locked?.includes(code)) return;
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    // Keep the choice-list order so the stored encoding is stable.
    const ordered = [...choices.map((c) => c.code).filter((c) => next.has(c)), ...legacy];
    onChange(ordered.length ? ordered : null);
  };
  const lockTitle = 'Already on this resource. You can add tags but not remove them.';
  return (
    <div className="field chips-group" role="group" aria-label={label}>
      <Label label={label} required={required} />
      <div className="chips">
        {choices.map((c) => {
          const on = selected.has(c.code);
          const isLocked = on && !!locked?.includes(c.code);
          return (
            <label key={c.code} className={['chip', on ? 'chip--on' : '', isLocked ? 'chip--locked' : ''].join(' ').trim()}
              title={isLocked ? `${lockTitle} ${plainText(c.definition)}`.trim() : plainText(c.definition)}>
              <input type="checkbox" checked={on} disabled={isLocked} onChange={() => toggle(c.code)} />
              <span className="dot" aria-hidden="true" />
              {plainText(c.label)}
              {isLocked ? <LockIcon /> : null}
            </label>
          );
        })}
        {legacy.map((code) => (
          <label key={code} className="chip chip--on chip--locked" title={`${lockTitle} This value is no longer in the list.`}>
            <input type="checkbox" checked disabled />
            <span className="dot" aria-hidden="true" />
            {code}
            <LockIcon />
          </label>
        ))}
      </div>
      <Help hint={hint} error={error} />
    </div>
  );
}

/**
 * Keywords while editing (ADR-0011): the record's keywords as locked chips, and a text box for
 * new ones (comma-separated). `value` is the full comma-separated keyword string.
 */
export function KeywordsAddField(props: {
  label: string; value: string | null; locked: readonly string[]; onChange: (v: string | null) => void;
  hint?: string; error?: string; required?: boolean;
}) {
  const { label, value, locked, onChange, hint, error, required } = props;
  const lower = new Set(locked.map((k) => k.toLowerCase()));
  const added = (value ?? '').split(',').map((k) => k.trim()).filter((k) => k && !lower.has(k.toLowerCase()));
  const [text, setText] = useState(added.join(', '));
  const set = (t: string) => {
    setText(t);
    const extra = t.split(',').map((k) => k.trim()).filter(Boolean);
    const all = [...locked, ...extra.filter((k) => !lower.has(k.toLowerCase()))];
    onChange(all.length ? all.join(', ') : null);
  };
  return (
    <div className="field">
      <Label label={label} required={required} />
      {locked.length > 0 && (
        <div className="chips chips--keywords" aria-label="Existing keywords">
          {locked.map((k) => (
            <span key={k} className="chip chip--on chip--locked" title="Already on this resource. You can add keywords but not remove them.">
              {k}<LockIcon />
            </span>
          ))}
        </div>
      )}
      <input className="input" type="text" value={text} placeholder="Add keywords, separated by commas"
        aria-label={`Add ${label.toLowerCase()}`} aria-invalid={!!error} onChange={(e) => set(e.target.value)} />
      <Help hint={hint} error={error} />
    </div>
  );
}
