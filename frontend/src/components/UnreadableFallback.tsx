import { useId, useState } from 'react';
import type { PageScreenshot } from '../api/pageScreenshots';
import { PastePageText } from './PastePageText';
import { UploadPageScreenshots } from './UploadPageScreenshots';

export type PageContent = { kind: 'screenshots'; shots: PageScreenshot[] } | { kind: 'text'; text: string };

type Choice = PageContent['kind'];

const CHOICES: Array<{ value: Choice; label: string }> = [
  { value: 'screenshots', label: 'Upload a screenshot of the page' },
  { value: 'text', label: 'Paste the page text' },
];

/**
 * When the app can't read a page (ADR-0010), the submitter gives the AI its content another way:
 * screenshots of the page or its copied text. Used by single entry and by each bulk import row.
 */
export function UnreadableFallback({
  url,
  onSubmit,
  onCancel,
  compact = false,
}: {
  url: string;
  onSubmit: (content: PageContent) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [choice, setChoice] = useState<Choice>('screenshots');
  const name = useId();
  return (
    <div className={compact ? 'paste-text paste-text--compact' : 'paste-text'}>
      <fieldset className="choice-pills">
        <legend className="field-label">Give the AI the page another way</legend>
        {CHOICES.map((c) => (
          <label key={c.value} className={choice === c.value ? 'choice-pill is-on' : 'choice-pill'}>
            <input type="radio" name={name} value={c.value} checked={choice === c.value}
              onChange={() => setChoice(c.value)} />
            {c.label}
          </label>
        ))}
      </fieldset>
      {choice === 'screenshots' ? (
        <UploadPageScreenshots url={url} compact={compact} onCancel={onCancel}
          onSubmit={(shots) => onSubmit({ kind: 'screenshots', shots })} />
      ) : (
        <PastePageText url={url} compact={compact} onCancel={onCancel}
          onSubmit={(text) => onSubmit({ kind: 'text', text })} />
      )}
    </div>
  );
}
