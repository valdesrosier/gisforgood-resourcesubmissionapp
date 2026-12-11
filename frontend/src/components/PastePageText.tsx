import { useId, useState } from 'react';
import { MIN_PASTED_TEXT, PAGE_TEXT_MAX } from '@shared/pageAccess';

/**
 * Manual fallback when the API cannot read a page even through a browser (ADR-0010): the submitter
 * opens the page, copies its text and pastes it here; the AI drafts from that text instead.
 */
export function PastePageText({
  url,
  onSubmit,
  onCancel,
  compact = false,
}: {
  url: string;
  onSubmit: (text: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [text, setText] = useState('');
  const id = useId();
  const length = text.replace(/\s+/g, ' ').trim().length;
  const tooShort = length < MIN_PASTED_TEXT;
  const safeUrl = /^https?:\/\//i.test(url) ? url : null;
  return (
    <div className={compact ? 'paste-text paste-text--compact' : 'paste-text'}>
      <label className="field-label" htmlFor={id}>Paste the page text</label>
      <p className="help" id={`${id}-help`}>
        {safeUrl
          ? <>Open <a href={safeUrl} target="_blank" rel="noopener noreferrer">the page</a> in your browser, </>
          : 'Open the page in your browser, '}
        select all (Ctrl+A), copy, and paste it here. Menus and footers can stay; the AI picks out the resource.
      </p>
      <textarea
        id={id}
        aria-describedby={`${id}-help`}
        className="textarea"
        rows={compact ? 5 : 8}
        value={text}
        maxLength={PAGE_TEXT_MAX * 2}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="actions">
        <button type="button" className={compact ? 'btn btn--primary btn--sm' : 'btn btn--primary'}
          disabled={tooShort} onClick={() => onSubmit(text)}>
          Draft from pasted text
        </button>
        {onCancel && (
          <button type="button" className={compact ? 'btn btn--sm' : 'btn'} onClick={onCancel}>Cancel</button>
        )}
        {tooShort && length > 0 && <span className="muted">Paste at least {MIN_PASTED_TEXT} characters.</span>}
        {length > PAGE_TEXT_MAX && <span className="muted">Only the first {PAGE_TEXT_MAX.toLocaleString()} characters are used.</span>}
      </div>
    </div>
  );
}
