/** Small controlled inputs. No <form> tags anywhere: onChange/onClick only (per spec). */

import { choicesOf, plainText, type Choice, type ChoiceListName } from '@shared/codes';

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
      <Help hint={selected?.definition ? plainText(selected.definition) : hint} error={error} />
    </label>
  );
}

/** Type-ahead select over a long list (region_country). Free text is kept so validation can flag it. */
export function SearchSelectField(props: {
  label: string; value: string | null; options: readonly string[]; onChange: (v: string | null) => void;
  required?: boolean; hint?: string; error?: string; listId: string;
}) {
  const { label, value, options, onChange, required, hint, error, listId } = props;
  return (
    <label className="field">
      <Label label={label} required={required} />
      <input
        className="input" type="text" list={listId} value={value ?? ''} aria-invalid={!!error}
        placeholder="Start typing a country or region…" onChange={(e) => onChange(e.target.value || null)}
      />
      <datalist id={listId}>
        {options.map((o) => <option key={o} value={o} />)}
      </datalist>
      <Help hint={hint} error={error} />
    </label>
  );
}

/** Chip multi-select. Each chip's definition is available as a tooltip. */
export function MultiSelectField(props: {
  label: string; value: string[] | null; options: Options; onChange: (v: string[] | null) => void;
  required?: boolean; hint?: string; error?: string; locked?: readonly string[];
}) {
  const { label, value, onChange, required, hint, error, locked } = props;
  const choices = resolve(props.options);
  const selected = new Set(value ?? []);
  const toggle = (code: string) => {
    if (locked?.includes(code)) return;
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    // Keep the choice-list order so the stored encoding is stable.
    const ordered = choices.map((c) => c.code).filter((c) => next.has(c));
    onChange(ordered.length ? ordered : null);
  };
  return (
    <div className="field chips-group" role="group" aria-label={label}>
      <Label label={label} required={required} />
      <div className="chips">
        {choices.map((c) => {
          const on = selected.has(c.code);
          return (
            <label key={c.code} className={on ? 'chip chip--on' : 'chip'} title={plainText(c.definition)}>
              <input type="checkbox" checked={on} onChange={() => toggle(c.code)} />
              <span className="dot" aria-hidden="true" />
              {plainText(c.label)}
            </label>
          );
        })}
      </div>
      <Help hint={hint} error={error} />
    </div>
  );
}
