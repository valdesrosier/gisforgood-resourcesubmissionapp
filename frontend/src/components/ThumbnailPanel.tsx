/**
 * Screenshot preview + manual upload override. A thumbnail is required (v6); when the screenshot
 * fails the contributor uploads their own image (D6).
 */
export function ThumbnailPanel(props: {
  previewUrl: string | null;
  onUpload: (file: File) => void;
  error?: string;
}) {
  const { previewUrl, onUpload, error } = props;
  return (
    <div>
      <h2>Thumbnail<span className="req">*</span></h2>
      <p className="sub">This image represents the resource in the catalog.</p>
      {previewUrl ? (
        <img src={previewUrl} alt="thumbnail preview" className="thumb-preview" />
      ) : (
        <div className="alert alert--error" style={{ marginBottom: 14 }}>
          <span aria-hidden="true">⚠</span>
          <span>No screenshot captured — upload an image below.</span>
        </div>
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
