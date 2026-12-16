import type { CatalogRecord, RelatedMatch } from '@shared/duplicates';

const safeLink = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

/**
 * Duplicate warning shown at the top of the review after a scan: related catalog records, with a
 * choice to continue or stop. A warning only; the contributor can always continue.
 */
export function RelatedResources(props: {
  checking: boolean;
  matches: RelatedMatch[];
  acknowledged: boolean;
  onContinue: () => void;
  onStop: () => void;
  /** Label for the stop button (bulk import skips the row instead of starting over). */
  stopLabel?: string;
  /** Open a match in the review form to add to it instead (ADR-0011). Omitted when editing is unavailable. */
  onEdit?: (record: CatalogRecord) => void;
}) {
  const { checking, matches, acknowledged, onContinue, onStop, stopLabel, onEdit } = props;
  if (checking) {
    return (
      <div className="panel related related--checking" role="status">
        <span className="spinner" aria-hidden="true" /> Checking the catalog for related resources…
      </div>
    );
  }
  if (!matches.length) return null;
  const one = matches.length === 1;
  return (
    <section id="related-resources" className={`panel related${acknowledged ? ' related--ack' : ''}`}
      aria-labelledby="related-title">
      <h2 id="related-title">
        Thanks for submitting! We already have {one ? 'a related resource' : 'these related resources'}
      </h2>
      <p className="sub">
        Check that yours is not already in the catalog. If it is a different resource, or a new version, you can still submit it.
        {onEdit ? ' If it is the same resource, you can view and edit the existing entry instead, for example to add tags or context.' : ''}
      </p>
      <ul className="related-list">
        {matches.map(({ record: r, reasons }) => {
          const href = safeLink(r.url);
          const meta = [r.organization, r.date].filter(Boolean).join(' · ');
          return (
            <li key={r.id}>
              <div className="related-name">
                {href ? <a href={href} target="_blank" rel="noopener noreferrer">{r.name ?? r.url}</a> : (r.name ?? r.url)}
              </div>
              {r.url && <div className="related-url">{r.url}</div>}
              {meta && <div className="related-meta">{meta}</div>}
              <div className="related-why">{reasons.join(' · ')}</div>
              {onEdit && typeof r.id === 'number' && (
                <button type="button" className="btn btn--sm related-edit" onClick={() => onEdit(r)}>
                  View / edit this resource
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {acknowledged ? (
        <p className="help">You chose to continue with your submission.</p>
      ) : (
        <>
          <p className="related-question">Are you sure you still want to submit?</p>
          <div className="actions related-actions">
            <button type="button" className="btn btn--primary" onClick={onContinue}>Yes, continue with my submission</button>
            <button type="button" className="btn" onClick={onStop}>{stopLabel ?? "Stop, don't submit"}</button>
          </div>
        </>
      )}
    </section>
  );
}