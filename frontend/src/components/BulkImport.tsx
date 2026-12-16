import { Fragment, useMemo, useState } from 'react';
import {
  BULK_MAX_ROWS, STATUS_LABEL, canReview, parseCsv, parsePastedList, parseTable, summarize,
  type BulkParseResult, type BulkRow, type BulkStatus,
} from '@shared/bulk';
import type { BulkQueue } from '../bulk/useBulkQueue';
import type { CatalogRecord } from '@shared/duplicates';
import { readXlsx } from '../bulk/xlsx';
import { UnreadableFallback } from './UnreadableFallback';

const BUSY: readonly BulkStatus[] = ['queued', 'checking', 'scanning'];
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const safeLink = (url: string) => (/^https?:\/\//i.test(url) ? url : null);

async function parseFile(file: File): Promise<BulkParseResult> {
  if (file.size > MAX_FILE_BYTES) return { rows: [], skipped: [], error: 'That file is larger than 5 MB. A batch holds at most 50 links.' };
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    try {
      return parseTable(readXlsx(new Uint8Array(await file.arrayBuffer())));
    } catch (err) {
      return { rows: [], skipped: [], error: `Could not read that Excel file (${err instanceof Error ? err.message : 'unknown error'}). Save it as .xlsx or .csv and try again.` };
    }
  }
  if (name.endsWith('.csv') || name.endsWith('.txt') || file.type.startsWith('text/')) {
    const text = await file.text();
    // A plain list of links with no header row reads as a pasted list.
    return /^\s*https?:\/\//i.test(text) ? parsePastedList(text) : parseTable(parseCsv(text));
  }
  return { rows: [], skipped: [], error: 'Upload a .csv or .xlsx file (use the template), or paste the links instead.' };
}

/**
 * Bulk import (ADR-0009): paste links or upload the template, then each link is checked, compared with
 * the catalog and drafted in the background. Every row is reviewed and submitted one at a time in the
 * normal review form; there is no "approve all".
 */
export function BulkImport(props: {
  queue: BulkQueue; onOpen: (row: BulkRow) => void; onSingle: () => void;
  /** Open a related catalog record in the review form to edit it (ADR-0011). */
  onEdit?: (record: CatalogRecord) => void;
}) {
  const { queue, onOpen, onSingle, onEdit } = props;
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<BulkParseResult | null>(null);
  const [reading, setReading] = useState(false);
  /** Row whose "Upload a screenshot" / "Paste the page text" box is open. */
  const [pasteFor, setPasteFor] = useState<string | null>(null);
  const counts = useMemo(() => summarize(queue.rows), [queue.rows]);
  const busy = queue.rows.some((r) => BUSY.includes(r.status));

  function begin(result: BulkParseResult) {
    setParsed(result);
    if (!result.error && result.rows.length) {
      queue.start(result.rows);
      setText('');
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setReading(true);
    try {
      begin(await parseFile(file));
    } finally {
      setReading(false);
    }
  }

  if (!queue.loaded) {
    return <div className="panel"><div className="status"><span className="spinner" aria-hidden="true" /> Loading your batch…</div></div>;
  }

  if (!queue.rows.length) {
    return (
      <>
        <section className="hero">
          <span className="eyebrow">Resource Catalog</span>
          <h1>Bulk import</h1>
          <p>
            Add up to {BULK_MAX_ROWS} links at once. Each link is checked, compared with the catalog and drafted in the
            background; then you review and submit them one by one.
          </p>
        </section>
        {parsed?.error && (
          <div className="alert alert--error" role="alert"><span aria-hidden="true">⚠</span><span>{parsed.error}</span></div>
        )}
        <div className="panel">
          <label className="field">
            <span className="field-label">Paste links, one per line</span>
            <textarea className="textarea bulk-paste" rows={8} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={'https://…\nName of a resource - https://…\n[Markdown links](https://…) work too'} />
            <span className="help">Lists copied from a chat assistant are fine: bullets, numbering and link text are handled.</span>
          </label>
          <div className="actions">
            <button type="button" className="btn btn--primary btn--lg" disabled={!text.trim()}
              onClick={() => begin(parsePastedList(text))}>
              Check and scan links →
            </button>
          </div>
        </div>
        <div className="panel">
          <h2 className="section-title">Or upload a spreadsheet</h2>
          <p className="sub">
            A <code>url</code> column is required; <code>name</code>, <code>notes</code>, <code>drp</code> (yes/no) and{' '}
            <code>glide</code> are optional. Download the{' '}
            <a href="bulk-import-template.xlsx" download>Excel template</a> or the{' '}
            <a href="bulk-import-template.csv" download>CSV template</a>.
          </p>
          <label className="filedrop">
            <input type="file" className="file-input" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={reading} onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ''; }} />
            {reading ? 'Reading the file…' : 'Choose a .csv or .xlsx file'}
          </label>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onSingle}>← Submit a single resource</button>
        </div>
      </>
    );
  }

  const done = counts.open === 0;
  const reviewable = queue.rows.filter(canReview).length;
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Bulk import</span>
        <h1>{done ? 'Batch complete' : 'Review queue'}</h1>
        <p>
          {done
            ? `All ${counts.total} links are handled: ${counts.submitted} submitted, ${counts.skipped} skipped.`
            : busy
              ? 'Links are being checked and drafted in the background. Open any row that is ready while the rest finish.'
              : reviewable
                ? 'Open each ready row to review its draft and submit it.'
                : 'Retry, scan anyway, skip or remove the remaining rows.'}
        </p>
      </section>
      {parsed && parsed.skipped.length > 0 && (
        <div className="panel bulk-skipped">
          <h2 className="section-title">Lines left out of the batch</h2>
          <ul className="issue-list">
            {parsed.skipped.map((s) => (
              <li key={`${s.line}-${s.value}`}><strong>Line {s.line}:</strong> {s.reason} <span className="muted">{s.value}</span></li>
            ))}
          </ul>
        </div>
      )}
      <div className="panel">
        <ul className="bulk-summary" aria-label="Batch summary">
          {(Object.keys(STATUS_LABEL) as BulkStatus[]).filter((s) => counts[s] > 0).map((s) => (
            <li key={s} className={`bulk-status bulk-status--${s}`}>{STATUS_LABEL[s]} <strong>{counts[s]}</strong></li>
          ))}
        </ul>
        <div className="bulk-table-wrap">
          <table className="bulk-table">
            <thead>
              <tr><th scope="col">#</th><th scope="col">Resource</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {queue.rows.map((r) => {
                const href = safeLink(r.url);
                const title = r.draft?.resource_name || r.name;
                return (
                  <Fragment key={r.id}>
                  <tr className={r.status === 'submitted' || r.status === 'skipped' ? 'bulk-row--finished' : undefined}>
                    <td className="bulk-line">{r.line}</td>
                    <td className="bulk-resource">
                      {title && <div className="bulk-name">{title}</div>}
                      <div className="bulk-url">{href ? <a href={href} target="_blank" rel="noopener noreferrer">{r.url}</a> : r.url}</div>
                      {r.notes && <div className="bulk-notes">{r.notes}</div>}
                    </td>
                    <td className="bulk-state">
                      <span className={`bulk-status bulk-status--${r.status}`}>
                        {BUSY.includes(r.status) && r.status !== 'queued' && <span className="spinner spinner--sm" aria-hidden="true" />}
                        {STATUS_LABEL[r.status]}
                      </span>
                      {r.message && <div className="bulk-message">{r.message}</div>}
                      {r.status === 'duplicate' && r.related.length > 0 && (
                        <ul className="bulk-message bulk-related">
                          {r.related.slice(0, 2).map((m) => (
                            <li key={String(m.record.id)}>
                              <span>{m.record.name ?? m.record.url}</span>
                              {onEdit && typeof m.record.id === 'number' && (
                                <button type="button" className="link-btn" onClick={() => onEdit(m.record)}
                                  aria-label={`View or edit the existing resource ${m.record.name ?? m.record.url ?? ''}`.trim()}>
                                  View / edit
                                </button>
                              )}
                            </li>
                          ))}
                          {r.related.length > 2 && <li>and {r.related.length - 2} more</li>}
                        </ul>
                      )}
                      {r.status === 'submitted' && r.objectId != null && (
                        <div className="bulk-message">Object ID <span className="oid">{r.objectId}</span></div>
                      )}
                    </td>
                    <td className="bulk-actions">
                      <div className="bulk-actions-inner">
                      {canReview(r) && (
                        <button type="button" className="btn btn--primary btn--sm" onClick={() => onOpen(r)}>Review</button>
                      )}
                      {r.status === 'attention' && (
                        <button type="button" className="btn btn--sm" onClick={() => queue.retry(r.id)}>Retry</button>
                      )}
                      {r.status === 'attention' && r.unreadable && pasteFor !== r.id && (
                        <button type="button" className="btn btn--sm" onClick={() => setPasteFor(r.id)}>Upload screenshot or paste text</button>
                      )}
                      {(r.status === 'dead' || (r.status === 'duplicate' && !r.draft)) && (
                        <button type="button" className="btn btn--sm" onClick={() => queue.scanAnyway(r.id)}>Scan anyway</button>
                      )}
                      {r.status === 'skipped' && (
                        <button type="button" className="btn btn--sm" onClick={() => queue.restore(r.id)}>Undo skip</button>
                      )}
                      {r.status !== 'submitted' && r.status !== 'skipped' && (
                        <button type="button" className="btn btn--sm" onClick={() => queue.skip(r.id)}>Skip</button>
                      )}
                      {r.status !== 'submitted' && !BUSY.includes(r.status) && (
                        <button type="button" className="btn btn--sm" onClick={() => queue.remove(r.id)}
                          aria-label={`Remove line ${r.line} from the batch`}>Remove</button>
                      )}
                      </div>
                    </td>
                  </tr>
                  {pasteFor === r.id && r.status === 'attention' && (
                    <tr className="bulk-paste-row">
                      <td />
                      <td colSpan={3}>
                        <UnreadableFallback compact url={r.url}
                          onSubmit={(c) => {
                            if (c.kind === 'text') queue.pasteText(r.id, c.text);
                            else queue.pasteScreenshots(r.id, c.shots);
                            setPasteFor(null);
                          }}
                          onCancel={() => setPasteFor(null)} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="help">
          This batch is saved in this browser for your account, so you can reload or sign out and come back to it.
        </p>
        <div className="actions">
          {done ? (
            <button type="button" className="btn btn--primary btn--lg" onClick={() => { setParsed(null); void queue.clear(); }}>
              Start a new batch
            </button>
          ) : (
            <button type="button" className="btn"
              onClick={() => {
                if (window.confirm('Discard this batch? Rows you have not submitted will be lost.')) { setParsed(null); void queue.clear(); }
              }}>
              Discard batch
            </button>
          )}
          <button type="button" className="btn" onClick={onSingle}>Submit a single resource</button>
        </div>
      </div>
    </>
  );
}
