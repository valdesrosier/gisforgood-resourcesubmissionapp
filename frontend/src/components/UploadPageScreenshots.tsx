import { useId, useState, type ClipboardEvent, type DragEvent } from 'react';
import { ACCEPTED_IMAGE_TYPES, MAX_PAGE_IMAGES, MAX_UPLOAD_BYTES } from '@shared/pageImages';
import { prepareScreenshot, type PageScreenshot } from '../api/pageScreenshots';

/**
 * Manual fallback when the API cannot read a page even through a browser (ADR-0010): the submitter
 * uploads or pastes screenshots of the page, and the AI drafts from the images. The images are sent
 * for this draft only; they are never stored in the catalog unless the submitter picks one as the thumbnail.
 */
export function UploadPageScreenshots({
  url,
  onSubmit,
  onCancel,
  compact = false,
}: {
  url: string;
  onSubmit: (shots: PageScreenshot[]) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [shots, setShots] = useState<PageScreenshot[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const id = useId();
  const safeUrl = /^https?:\/\//i.test(url) ? url : null;
  const full = shots.length >= MAX_PAGE_IMAGES;
  const btn = compact ? 'btn btn--sm' : 'btn';

  async function add(files: Array<{ file: Blob; name?: string }>) {
    if (!files.length) return;
    setProblem(null);
    const room = MAX_PAGE_IMAGES - shots.length;
    const problems: string[] = [];
    if (files.length > room) problems.push(`Only ${MAX_PAGE_IMAGES} screenshots can be used; the extra ones were left out.`);
    setBusy(true);
    const added: PageScreenshot[] = [];
    for (const { file, name } of files.slice(0, Math.max(0, room))) {
      try {
        added.push(await prepareScreenshot(file, name || `Screenshot ${shots.length + added.length + 1}`));
      } catch (err) {
        problems.push(err instanceof Error ? err.message : 'That image could not be used.');
      }
    }
    setBusy(false);
    setShots((s) => [...s, ...added].slice(0, MAX_PAGE_IMAGES));
    setProblem(problems.length ? problems.join(' ') : null);
  }

  function onPaste(e: ClipboardEvent<HTMLDivElement>) {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    e.preventDefault();
    void add(images.map((file) => ({ file, name: file.name && file.name !== 'image.png' ? file.name : undefined })));
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    void add(Array.from(e.dataTransfer.files).map((file) => ({ file, name: file.name })));
  }

  return (
    <div className="paste-body" onPaste={onPaste}>
      <label className="field-label" htmlFor={id}>Upload a screenshot of the page</label>
      <p className="help" id={`${id}-help`}>
        {safeUrl
          ? <>Open <a href={safeUrl} target="_blank" rel="noopener noreferrer">the page</a> in your browser and </>
          : 'Open the page in your browser and '}
        take a screenshot of each part that describes the resource (Windows: Win+Shift+S; Mac:
        Cmd+Shift+4). Upload up to {MAX_PAGE_IMAGES} PNG, JPG or WebP images ({MAX_UPLOAD_BYTES / 1024 / 1024} MB
        each), or click in this box and press Ctrl+V to paste one. They're used for this draft only.
      </p>
      <div
        className={dragging ? 'filedrop shot-drop is-dragging' : 'filedrop shot-drop'}
        tabIndex={0}
        aria-label="Drop or paste screenshots here"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          id={id}
          aria-describedby={`${id}-help`}
          className="file-input"
          type="file"
          multiple
          disabled={full || busy}
          accept={ACCEPTED_IMAGE_TYPES.join(',')}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void add(files.map((file) => ({ file, name: file.name })));
          }}
        />
        <span className="muted">
          {busy ? 'Preparing…' : full ? `${MAX_PAGE_IMAGES} of ${MAX_PAGE_IMAGES} screenshots added.` : 'Or drop images here, or paste with Ctrl+V.'}
        </span>
      </div>
      {shots.length > 0 && (
        <ul className="shot-list" aria-label="Screenshots to send">
          {shots.map((s, i) => (
            <li key={s.id}>
              <img src={s.dataUrl} alt={`Screenshot ${i + 1}: ${s.name}`} />
              <button type="button" className="btn btn--sm" aria-label={`Remove screenshot ${i + 1}`}
                onClick={() => setShots((list) => list.filter((x) => x.id !== s.id))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <div className="actions">
        <button type="button" className={compact ? 'btn btn--primary btn--sm' : 'btn btn--primary'}
          disabled={!shots.length || busy} onClick={() => onSubmit(shots)}>
          Draft from {shots.length > 1 ? 'screenshots' : 'screenshot'}
        </button>
        {onCancel && <button type="button" className={btn} onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}
