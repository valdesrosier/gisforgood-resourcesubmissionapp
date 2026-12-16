/**
 * Screenshot preview + manual upload override. A thumbnail is required (v6); when the screenshot
 * fails the contributor uploads their own image (D6), or reuses a page screenshot they uploaded for
 * drafting (`suggestions`, ADR-0010).
 */
export function ThumbnailPanel(props: {
  previewUrl: string | null;
  onUpload: (file: File) => void;
  error?: string;
  suggestions?: Array<{ id: string; name: string; dataUrl: string }>;
  onUseSuggestion?: (id: string) => void;
  /**
   * Editing an existing record (ADR-0011): its thumbnail is kept as is (attachments are never
   * deleted); a record without one can get one, optionally.
   */
  edit?: { hasThumbnail: boolean };
}) {
  const { previewUrl, onUpload, error, suggestions, onUseSuggestion, edit } = props;
  if (edit?.hasThumbnail) {
    return (
      <div>
        <h2>Thumbnail</h2>
        <p className="sub">The existing thumbnail is kept. Editing never removes or replaces it.</p>
        {previewUrl
          ? <img src={previewUrl} alt="current thumbnail" className="thumb-preview" />
          : <p className="help">This resource has an attachment that can't be previewed here; it is kept.</p>}
      </div>
    );
  }
  if (edit) {
    return (
      <div>
        <h2>Thumbnail</h2>
        <p className="sub">This resource has no thumbnail yet. You can add one; it is attached when you save. Optional.</p>
        {previewUrl && <img src={previewUrl} alt="thumbnail preview" className="thumb-preview" />}
        <div className="filedrop">
          <span className="field-label" style={{ marginBottom: 0 }}>Add an image</span>
          <input className="file-input" type="file" accept="image/*"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); }} />
        </div>
      </div>
    );
  }
  return (
    <div>
      <h2>Thumbnail<span className="req">*</span></h2>
      <p className="sub">This image represents the resource in the catalog.</p>
      {previewUrl ? (
        <img src={previewUrl} alt="thumbnail preview" className="thumb-preview" />
      ) : (
        <div className="alert alert--error" style={{ marginBottom: 14 }}>
          <span aria-hidden="true">⚠</span>
          <span>
            No screenshot captured — {suggestions?.length && onUseSuggestion
              ? 'use one of your page screenshots, or upload an image below.'
              : 'upload an image below.'}
          </span>
        </div>
      )}
      {!previewUrl && suggestions && suggestions.length > 0 && onUseSuggestion && (
        <ul className="shot-list" aria-label="Your page screenshots">
          {suggestions.map((s, i) => (
            <li key={s.id}>
              <img src={s.dataUrl} alt={`Page screenshot ${i + 1}: ${s.name}`} />
              <button type="button" className="btn btn--sm" onClick={() => onUseSuggestion(s.id)}>
                Use as thumbnail
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="filedrop">
        <span className="field-label" style={{ marginBottom: 0 }}>
          Upload your own image (overrides the screenshot)
        </span>
        <input
          className="file-input"
          type="file"
          accept="image/*"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); }}
        />
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </div>
  );
}
