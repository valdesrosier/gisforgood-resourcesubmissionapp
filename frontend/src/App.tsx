import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentUser, signIn, signOut, type SignedInUser } from './auth/arcgisAuth';
import { eventsConfigured, listEvents } from './arcgis/events';
import { loadCatalog } from './arcgis/catalog';
import { submitResource, type SubmitResult } from './arcgis/submit';
import { openForEdit, saveEdit, type EditSaveResult } from './arcgis/edit';
import { loadFeedback, saveFeedback } from './arcgis/feedback';
import { scanResource } from './bulk/scan';
import { ExtractError } from './api/client';
import { UnreadableFallback, type PageContent } from './components/UnreadableFallback';
import type { PageScreenshot } from './api/pageScreenshots';
import { useBulkQueue } from './bulk/useBulkQueue';
import { MIN_EXPLANATION, describeDiff, diffDrafts } from '@shared/feedback';
import { isDrp } from '@shared/conditionals';
import { draftForReview, nextReviewable, type BulkRow } from '@shared/bulk';
import { emptyDraft, isEmptyDraft, type ResourceDraft } from '@shared/draft';
import { rebaseAfterConflict, withLockedTags, type EditConflict, type EditableRecord } from '@shared/editMerge';
import { findRelated, type Candidate, type CatalogRecord } from '@shared/duplicates';
import {
  eventFromDraft, findDuplicateEvent, patchForNewEvent, patchFromEvent, withEventHazard, type EventRecord,
} from '@shared/events';
import { isValidGlide, normalizeGlide } from '@shared/glide';
import { validateDraft, type DraftIssue } from '@shared/validate';
import { BulkImport } from './components/BulkImport';
import { ReviewForm, type EventList, type EventMode, type LearnState } from './components/ReviewForm';
import { RelatedResources } from './components/RelatedResources';
import { ThumbnailPanel } from './components/ThumbnailPanel';

type Phase = 'loading' | 'signedout' | 'entry' | 'drafting' | 'opening' | 'review' | 'done' | 'bulk';

/** An existing catalog record open in the review form (ADR-0011). */
interface EditSession {
  /** The record as last read: its tags are locked, and it is the base of the save-time merge. */
  record: EditableRecord;
  /** Where Cancel and the done screen go back to. */
  returnTo: 'entry' | 'bulk';
  /** Bumped when the form is reloaded from the live record after a conflict. */
  version: number;
  hasThumbnail: boolean;
}

const showValue = (v: unknown) => {
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'blank';
  return v == null || v === '' ? 'blank' : `“${String(v)}”`;
};

/** Plain-words warning after a save found someone else's changes to the same fields. */
function conflictNotice(conflicts: EditConflict[]): string {
  const fields = conflicts.map((c) => `${c.label} (they set ${showValue(c.theirs)}, you set ${showValue(c.yours)})`);
  return `Someone else changed this resource while you were editing it, so nothing was saved yet. Their changes are now `
    + `loaded, and your answer is kept in ${conflicts.length === 1 ? 'this field' : 'these fields'}: ${fields.join('; ')}. `
    + `Check ${conflicts.length === 1 ? 'it' : 'them'} and save again.`;
}

const EVENT_FIELDS: readonly string[] = ['glide_number', 'event_hzrd_type', 'event_name', 'event_start_date', 'event_desc'];

type CatalogState = { status: 'idle' | 'loading' | 'unavailable' } | { status: 'ready'; records: CatalogRecord[] };

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<SignedInUser | null>(null);
  const [url, setUrl] = useState('');
  const [draft, setDraft] = useState<ResourceDraft>(emptyDraft());
  const [thumb, setThumb] = useState<{ blob: Blob; filename: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The API could not read the page; offer screenshots or pasted text instead (ADR-0010). */
  const [unreadable, setUnreadable] = useState(false);
  /** Page screenshots the submitter uploaded for drafting; offered as the thumbnail when none was captured. */
  const [pageShots, setPageShots] = useState<PageScreenshot[]>([]);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [eventMode, setEventMode] = useState<EventMode>('pick');
  const [eventList, setEventList] = useState<EventList>({ status: 'idle' });
  const [pickedEvent, setPickedEvent] = useState<EventRecord | null>(null);
  const [eventNotice, setEventNotice] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogState>({ status: 'idle' });
  const [scanned, setScanned] = useState<Candidate | null>(null);
  const [relatedAck, setRelatedAck] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // "Learn from my changes" (ADR-0007): the AI's draft as returned, and the submitter's opt-in.
  const [aiDraft, setAiDraft] = useState<ResourceDraft | null>(null);
  const [itemType, setItemType] = useState<string | null>(null);
  const [learn, setLearn] = useState<LearnState>({ enabled: false, explanation: '' });
  const [feedbackSaved, setFeedbackSaved] = useState<boolean | null>(null);
  // Editing an existing record (ADR-0011).
  const [editing, setEditing] = useState<EditSession | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [editResult, setEditResult] = useState<Exclude<EditSaveResult, { status: 'conflict' }> | null>(null);
  const changes = useMemo(() => (aiDraft ? describeDiff(diffDrafts(aiDraft, draft)) : []), [aiDraft, draft]);
  /** GLIDE number whose hazard and country were last prefilled for a new disaster. */
  const prefilledGlide = useRef<string | null>(null);
  /** Set after a submission so the next duplicate check includes the new record. */
  const catalogStale = useRef(false);
  // Bulk import (ADR-0009): the queue, and the row open in the review form (null for a single link).
  const queue = useBulkQueue(user);
  const [bulkRowId, setBulkRowId] = useState<string | null>(null);
  const bulkRows = queue.rows;
  const bulkRow = bulkRowId ? bulkRows.find((r) => r.id === bulkRowId) ?? null : null;
  const nextRow = bulkRowId ? nextReviewable(bulkRows, bulkRowId) : null;

  const drp = isDrp(draft);
  const glide = isValidGlide(draft.glide_number) ? normalizeGlide(draft.glide_number) : null;

  // While editing, tags already on the record stay on the draft whatever changed it (form, disaster pick).
  useEffect(() => {
    if (!editing) return;
    const locked = withLockedTags(editing.record.draft, draft);
    if (JSON.stringify(locked) !== JSON.stringify(draft)) setDraft(locked);
  }, [editing, draft]);
  const registered = eventList.status === 'ready' ? eventList.events : null;

  // DRP: load the registered disasters for the picker (reloaded after a reset, so new events appear).
  useEffect(() => {
    if (!drp || !eventsConfigured() || eventList.status !== 'idle') return;
    setEventList({ status: 'loading' });
    listEvents()
      .then((events) => setEventList({ status: 'ready', events }))
      .catch((err: unknown) => setEventList({ status: 'error', message: err instanceof Error ? err.message : 'failed to load' }));
  }, [drp, eventList.status]);

  /** Pick a registered disaster (copying its fields onto the draft), or clear the pick. */
  function pickEvent(ev: EventRecord | null, notice: string | null = null) {
    setEventMode('pick');
    setPickedEvent(ev);
    setEventNotice(notice);
    prefilledGlide.current = null;
    setDraft((d) => (ev
      ? { ...d, ...patchFromEvent(d, ev) }
      : { ...d, ...withEventHazard(d, null), glide_number: null, event_name: null, event_start_date: null, event_desc: null }));
  }

  // New disaster with a GLIDE number: if that GLIDE is already registered, switch to the registered
  // disaster (a GLIDE number is never registered twice); otherwise prefill the hazard and country from it.
  useEffect(() => {
    if (!drp || eventMode !== 'new' || !glide) return;
    const match = registered?.find((e) => e.glide_number === glide);
    if (match) {
      // An edited record's own disaster: show it as picked, but keep the record's stored fields as they are.
      const own = editing?.record.draft.glide_number;
      if (editing && isValidGlide(own) && normalizeGlide(own) === glide) {
        setEventMode('pick');
        setPickedEvent(match);
        setEventNotice(null);
        prefilledGlide.current = null;
        return;
      }
      pickEvent(match, `${glide} is already registered, so this resource uses that disaster.`);
      return;
    }
    if (prefilledGlide.current === glide) return;
    prefilledGlide.current = glide;
    setDraft((d) => ({ ...d, ...patchForNewEvent(d, glide) }));
  }, [drp, eventMode, glide, registered, editing]);

  // New disaster without a GLIDE number that matches a registered one by name, hazard and date.
  const eventDuplicate = useMemo(() => {
    if (!drp || eventMode !== 'new' || !registered) return null;
    const ev = eventFromDraft(draft);
    const dup = ev ? findDuplicateEvent(ev, registered) : null;
    return dup?.reason === 'name' ? dup : null;
  }, [drp, eventMode, registered, draft]);

  /** Switch between picking a registered disaster and registering a new one; clears the event fields. */
  function handleEventMode(mode: EventMode) {
    pickEvent(null);
    setEventMode(mode);
  }

  // Related catalog records for the scanned link and the drafted name and organization.
  const related = useMemo(
    () => (catalog.status === 'ready' && scanned ? findRelated(scanned, catalog.records) : []),
    [catalog, scanned],
  );
  const needsRelatedAck = related.length > 0 && !relatedAck;

  const issues = useMemo<DraftIssue[]>(() => {
    // An edited record keeps its thumbnail, or has none (adding one is optional).
    let list = validateDraft(draft, { hasThumbnail: editing != null || thumb != null });
    if (drp) {
      if (!eventsConfigured()) {
        list.unshift({ field: 'glide_number', message: 'The Events table is not configured, so DRP resources cannot be submitted yet.' });
      } else if (eventMode === 'pick') {
        // A registered disaster's fields are read-only: one clear message instead of field errors.
        list = list.filter((i) => !EVENT_FIELDS.includes(i.field));
        if (!pickedEvent) {
          list.unshift({
            field: 'glide_number',
            message: eventList.status === 'error'
              ? `Could not load the registered disasters (${eventList.message}). Reload the page, or submit a new disaster.`
              : 'Choose the disaster this resource belongs to, or submit a new disaster.',
          });
        }
      } else if (eventList.status === 'loading') {
        list.unshift({ field: 'glide_number', message: 'Wait for the registered disasters to load.' });
      }
    }
    if (learn.enabled && learn.explanation.trim().length < MIN_EXPLANATION) {
      list.push({
        field: 'learn_explanation',
        message: 'Explain what the AI should learn from your changes, or untick "Learn from my changes".',
      });
    }
    if (needsRelatedAck) {
      list.unshift({ field: 'resource_url', message: 'We already have related resources (listed at the top). Confirm you still want to submit.' });
    }
    return list;
  }, [draft, thumb, editing, drp, eventMode, eventList, pickedEvent, needsRelatedAck, learn]);
  useEffect(() => {
    getCurrentUser()
      .then(async (currentUser) => {
        if (currentUser) return currentUser;
        return signIn();
      })
      .then((currentUser) => {
        setUser(currentUser);
        setPhase('entry');
        void loadFeedback(); // warm the past-corrections cache before the first scan
      })
      .catch((signInError: unknown) => {
        setError(signInError instanceof Error ? signInError.message : 'ArcGIS sign-in failed.');
        setPhase('signedout');
      });
  }, []);

  async function handleSignIn() {
    const u = await signIn();
    setUser(u);
    setPhase('entry');
  }

  /** Start a duplicate check against the catalog; it runs alongside drafting and never blocks it. */
  function startCatalogCheck() {
    setCatalog({ status: 'loading' });
    loadCatalog(catalogStale.current).then((records) => {
      setCatalog(records ? { status: 'ready', records } : { status: 'unavailable' });
    });
    catalogStale.current = false;
  }

  function showThumb(image: { blob: Blob; filename: string } | null) {
    setThumb(image);
    setPreviewUrl(image ? URL.createObjectURL(image.blob) : null);
  }

  async function handleExtract(content?: PageContent) {
    setError(null);
    setUnreadable(false);
    setPhase('drafting');
    setScanned(null);
    setRelatedAck(false);
    startCatalogCheck();
    try {
      const shots = content?.kind === 'screenshots' ? content.shots : [];
      const res = await scanResource(url, user?.token, content?.kind === 'text' ? content.text : null,
        shots.map((s) => s.dataUrl));
      setPageShots(shots);
      setDraft(res.draft);
      setAiDraft(res.draft);
      setItemType(res.itemType);
      setLearn({ enabled: false, explanation: '' });
      setScanned({ url: res.draft.resource_url || url, name: res.draft.resource_name, organization: res.draft.organization });
      setShowErrors(false);
      showThumb(res.thumb);
      setPhase('review');
    } catch (err: any) {
      if (err instanceof ExtractError && err.unreadable) {
        setUnreadable(true);
        setError(`We couldn't read that page. ${err.reason ?? ''} You can upload a screenshot of the page or paste its text below instead.`.replace(/\s+/g, ' '));
      } else {
        setError(err?.message ?? 'Extraction failed.');
      }
      setPhase('entry');
    }
  }

  /** Back to the link, with the screenshot and paste options open, after an empty AI draft. */
  function redraftFromContent() {
    setUnreadable(true);
    setPhase('entry');
    window.scrollTo({ top: 0 });
  }

  /** Clear the per-resource review state (draft, thumbnail, event, duplicate check, learning). */
  function clearReview() {
    setDraft(emptyDraft()); setUrl(''); showThumb(null); setResult(null); setError(null); setUnreadable(false);
    setPageShots([]);
    setShowErrors(false);
    setEventMode('pick'); setEventList({ status: 'idle' }); setPickedEvent(null); setEventNotice(null);
    prefilledGlide.current = null;
    setScanned(null); setRelatedAck(false); setCatalog({ status: 'idle' });
    setAiDraft(null); setItemType(null); setLearn({ enabled: false, explanation: '' }); setFeedbackSaved(null);
    setEditing(null); setEditNotice(null); setEditResult(null);
  }

  /** Open a scanned bulk row in the normal review form. */
  async function openRow(row: BulkRow) {
    const d = draftForReview(row);
    if (!d) return;
    clearReview();
    setBulkRowId(row.id);
    setUrl(row.url);
    setDraft(d);
    setAiDraft(row.aiDraft);
    setItemType(row.itemType);
    setScanned({ url: d.resource_url || row.url, name: d.resource_name, organization: d.organization });
    // A GLIDE number (from the file or an earlier visit) opens "new disaster", which switches to the
    // registered disaster automatically when that GLIDE is already in the table.
    if (d.drp_YN === 'yes' && (d.glide_number || d.event_name)) setEventMode('new');
    setPageShots(queue.shotsFor(row.id));
    startCatalogCheck();
    setPhase('review');
    window.scrollTo({ top: 0 });
    showThumb(await queue.loadThumb(row.id));
  }

  /** Keep the reviewer's edits on the open bulk row. A picked disaster is re-picked next time. */
  function stashRow() {
    if (bulkRowId && phase === 'review' && !editing) {
      const keep = drp && eventMode === 'pick'
        ? { ...draft, glide_number: null, event_hzrd_type: null, event_name: null, event_start_date: null, event_desc: null }
        : draft;
      queue.saveDraft(bulkRowId, keep);
    }
  }

  /** Back to the bulk queue, keeping the reviewer's edits on the row. */
  function leaveRow() {
    stashRow();
    clearReview();
    setBulkRowId(null);
    setPhase('bulk');
    window.scrollTo({ top: 0 });
  }

  function skipRow() {
    if (bulkRowId) queue.skip(bulkRowId);
    clearReview();
    setBulkRowId(null);
    setPhase('bulk');
  }

  function handleUpload(file: File) {
    showThumb({ blob: file, filename: file.name });
    if (bulkRowId) void queue.saveThumb(bulkRowId, { blob: file, filename: file.name }).catch(() => undefined);
  }

  /** Use a page screenshot the submitter uploaded for drafting as the thumbnail (ADR-0010). */
  function applyShotAsThumb(id: string) {
    const shot = pageShots.find((s) => s.id === id);
    if (!shot) return;
    const image = { blob: shot.blob, filename: 'thumbnail.jpg' };
    showThumb(image);
    if (bulkRowId) void queue.saveThumb(bulkRowId, image).catch(() => undefined);
  }

  /**
   * Open an existing catalog record in the review form to edit it (ADR-0011). No AI runs over it.
   * From a bulk row, the row's draft is kept and Cancel goes back to the queue.
   */
  async function openEdit(rec: CatalogRecord) {
    if (typeof rec.id !== 'number') return;
    const returnTo = bulkRowId || phase === 'bulk' ? 'bulk' : 'entry';
    stashRow();
    clearReview();
    setBulkRowId(null);
    setPhase('opening');
    window.scrollTo({ top: 0 });
    try {
      const { record, thumbnail } = await openForEdit(rec.id);
      const d = record.draft;
      setDraft(d);
      setEditing({ record, returnTo, version: 1, hasThumbnail: thumbnail.count !== 0 });
      setPreviewUrl(thumbnail.previewUrl);
      // The record's disaster: picked automatically when its GLIDE number is registered.
      if (d.drp_YN === 'yes' && (d.glide_number || d.event_name)) {
        setEventMode('new');
        // Never overwrite the record's hazard and country from its own GLIDE number.
        prefilledGlide.current = isValidGlide(d.glide_number) ? normalizeGlide(d.glide_number) : null;
      }
      setPhase('review');
    } catch (err: any) {
      setError(`Could not open that resource for editing. ${err?.message ?? ''}`.trim());
      setPhase(returnTo);
    }
  }

  function cancelEdit() {
    const to = editing?.returnTo ?? 'entry';
    clearReview();
    setPhase(to);
    window.scrollTo({ top: 0 });
  }

  async function handleSaveEdit(session: EditSession) {
    setSubmitting(true);
    try {
      const r = await saveEdit(session.record, draft, {
        newEvent: drp && eventMode === 'new',
        thumbnail: session.hasThumbnail ? null : thumb,
      });
      if (r.status === 'conflict') {
        setEditing({ ...session, record: r.live, version: session.version + 1 });
        setDraft(rebaseAfterConflict(r.merge));
        setEditNotice(conflictNotice(r.merge.conflicts));
        setShowErrors(false);
        window.scrollTo({ top: 0 });
        return;
      }
      catalogStale.current = true;
      setEditResult(r);
      setPhase('done');
    } catch (err: any) {
      setError(err?.message ?? 'Saving failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit() {
    setError(null);
    setShowErrors(true);
    if (editing) {
      if (issues.length === 0) await handleSaveEdit(editing);
      return;
    }
    if (needsRelatedAck) document.getElementById('related-resources')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (issues.length > 0) return;
    setSubmitting(true);
    try {
      const r = await submitResource(draft, thumb, { newEvent: drp && eventMode === 'new' });
      catalogStale.current = true;
      if (bulkRowId) queue.markSubmitted(bulkRowId, r.objectId);
      // Feedback is saved only after the resource is written, and never fails the submission.
      setFeedbackSaved(learn.enabled && aiDraft
        ? await saveFeedback({
          aiDraft, finalDraft: draft, explanation: learn.explanation, url, itemType,
          globalId: r.globalId, objectId: r.objectId,
        })
        : null);
      setResult(r);
      setPhase('done');
    } catch (err: any) {
      setError(err?.message ?? 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    clearReview();
    setBulkRowId(null);
    setPhase('entry');
  }

  function openBulk() {
    clearReview();
    setBulkRowId(null);
    setPhase('bulk');
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">GIS</span>
          <span className="brand-title">
            GIS for Good
            <small>Submit a Resource</small>
          </span>
        </div>
        {user && (
          <button type="button" className="signout-btn" onClick={signOut}>
            Sign out ({user.username})
          </button>
        )}
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <span aria-hidden="true">⚠</span>
          <span>{error}</span>
        </div>
      )}

      {phase === 'loading' && (
        <div className="panel">
          <div className="status"><span className="spinner" aria-hidden="true" /> Loading…</div>
        </div>
      )}

      {phase === 'signedout' && (
        <>
          <section className="hero">
            <span className="eyebrow">Resource Catalog</span>
            <h1>Share a resource with the GIS for Good Hub</h1>
            <p>
              Paste a resource link and we’ll auto-draft the catalog entry for you to review,
              then publish it straight to the Hub.
            </p>
          </section>
          <div className="panel">
            <h2>Sign in to continue</h2>
            <p className="sub">Use your ArcGIS organization account to submit a resource.</p>
            <button type="button" className="btn btn--primary btn--lg" onClick={handleSignIn}>
              Sign in with ArcGIS
            </button>
          </div>
        </>
      )}

      {phase === 'entry' && (
        <>
          <section className="hero">
            <span className="eyebrow">Resource Catalog</span>
            <h1>Submit a resource</h1>
            <p>Drop in a link and we’ll draft the catalog fields from the page. You review and edit before anything is published.</p>
          </section>
          <div className="panel">
            <label className="field">
              <span className="field-label">Resource URL<span className="req">*</span></span>
              <input
                type="url"
                className="input"
                value={url}
                onChange={(e) => { setUrl(e.target.value); setUnreadable(false); }}
                placeholder="https://…"
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="btn btn--primary btn--lg"
                onClick={() => void handleExtract()}
                disabled={!/^https?:\/\//i.test(url)}
              >
                Auto-draft from page →
              </button>
            </div>
            {unreadable && (
              <UnreadableFallback url={url} onSubmit={(content) => void handleExtract(content)} onCancel={() => setUnreadable(false)} />
            )}
          </div>
          <p className="bulk-entry">
            Have a list of links or a spreadsheet?{' '}
            <button type="button" className="link-btn" onClick={openBulk}>Bulk import up to 50 resources</button>
            {queue.rows.length > 0 && <span className="muted"> · a batch is in progress</span>}
          </p>
        </>
      )}

      {phase === 'bulk' && (
        <BulkImport queue={queue} onOpen={(row) => void openRow(row)} onSingle={reset} onEdit={(r) => void openEdit(r)} />
      )}

      {phase === 'drafting' && (
        <div className="panel">
          <div className="status">
            <span className="spinner" aria-hidden="true" />
            Reading the page and drafting fields…
          </div>
        </div>
      )}

      {phase === 'opening' && (
        <div className="panel">
          <div className="status"><span className="spinner" aria-hidden="true" /> Opening the existing resource…</div>
        </div>
      )}

      {phase === 'review' && (
        <>
          {editing && (
            <div className="panel bulk-bar edit-bar" role="region" aria-label="Editing an existing resource">
              <span>
                <strong>Editing an existing resource</strong> · object ID <span className="oid">{editing.record.objectId}</span>
                {editing.record.editDate != null && <> · last saved {new Date(editing.record.editDate).toLocaleDateString()}</>}
              </span>
              <span className="bulk-bar-actions">
                <button type="button" className="btn btn--sm" onClick={cancelEdit}>
                  {editing.returnTo === 'bulk' ? '← Back to queue' : 'Cancel'}
                </button>
              </span>
            </div>
          )}
          {editNotice && (
            <div className="alert alert--error" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>{editNotice}</span>
            </div>
          )}
          {bulkRowId && (
            <div className="panel bulk-bar" role="region" aria-label="Bulk import">
              <span>
                <strong>Bulk import</strong> · line {bulkRow?.line ?? '?'} ·{' '}
                {bulkRows.filter((r) => r.status === 'submitted' || r.status === 'skipped').length} of {bulkRows.length} done
              </span>
              <span className="bulk-bar-actions">
                <button type="button" className="btn btn--sm" onClick={leaveRow}>← Back to queue</button>
                <button type="button" className="btn btn--sm" onClick={skipRow}>Skip this row</button>
              </span>
            </div>
          )}
          <RelatedResources checking={catalog.status === 'loading'} matches={related} acknowledged={relatedAck}
            onContinue={() => setRelatedAck(true)} onStop={bulkRowId ? skipRow : reset}
            stopLabel={bulkRowId ? 'Skip this row' : undefined} onEdit={(r) => void openEdit(r)} />
          {aiDraft && isEmptyDraft(aiDraft) && (
            <div className="alert alert--error" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>
                The AI could not draft this resource: it found almost nothing to read at this link, so most
                fields below are empty. Fill them in yourself
                {bulkRowId ? '.' : (
                  <>, or <button type="button" className="link-btn" onClick={redraftFromContent}>draft again from a screenshot or the page text</button>.</>
                )}
              </span>
            </div>
          )}
          <div className="panel">
            <ThumbnailPanel previewUrl={previewUrl} onUpload={handleUpload} suggestions={pageShots}
              onUseSuggestion={applyShotAsThumb} edit={editing ? { hasThumbnail: editing.hasThumbnail } : undefined}
              error={showErrors ? issues.find((i) => i.field === 'thumbnail')?.message : undefined} />
          </div>
          <div className="panel">
            <ReviewForm draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              eventsConfigured={eventsConfigured()} eventMode={eventMode} onEventMode={handleEventMode}
              eventList={eventList} pickedEvent={pickedEvent} onPickEvent={(ev) => pickEvent(ev)}
              eventNotice={eventNotice} eventDuplicate={eventDuplicate}
              learn={learn} onLearn={(patch) => setLearn((l) => ({ ...l, ...patch }))} changes={changes}
              issues={issues} showErrors={showErrors}
              onSubmit={handleSubmit} submitting={submitting}
              edit={editing ? { original: editing.record.draft, version: editing.version } : null} />
          </div>
        </>
      )}

      {phase === 'done' && editResult && (
        <div className="panel" style={{ textAlign: 'center' }}>
          <div className="done-badge" aria-hidden="true">✓</div>
          {editResult.status === 'saved' ? (
            <>
              <h2>Changes saved</h2>
              <p className="sub">
                Your changes are live in the catalog (object ID <span className="oid">{editResult.objectId}</span>).
              </p>
              {editResult.changed.length > 0 && (
                <p className="sub">Updated: {editResult.changed.join(', ')}.</p>
              )}
              {editResult.changedElsewhere && (
                <p className="sub">Someone else also edited this resource while you had it open; their changes were kept alongside yours.</p>
              )}
              {editResult.eventCreated && (
                <p className="sub">Registered the new disaster event <span className="oid">{editResult.eventCreated}</span>.</p>
              )}
              {editResult.eventReused && (
                <p className="sub"><span className="oid">{editResult.eventReused}</span> was already registered, so the resource uses that disaster.</p>
              )}
            </>
          ) : (
            <>
              <h2>Nothing to save</h2>
              <p className="sub">You didn’t change anything, so the resource was left as it was.</p>
            </>
          )}
          {editResult.thumbnailAdded && <p className="sub">The thumbnail was added.</p>}
          {thumb && !editResult.thumbnailAdded && editing && !editing.hasThumbnail && (
            <p className="sub">The thumbnail could not be added. Ask a catalog administrator to add it.</p>
          )}
          <div className="actions actions--center">
            {editing?.returnTo === 'bulk' ? (
              <button type="button" className="btn btn--primary btn--lg" onClick={cancelEdit}>Back to queue</button>
            ) : (
              <button type="button" className="btn btn--primary btn--lg" onClick={reset}>Submit a resource</button>
            )}
          </div>
        </div>
      )}

      {phase === 'done' && !editResult && (
        <div className="panel" style={{ textAlign: 'center' }}>
          <div className="done-badge" aria-hidden="true">✓</div>
          <h2>Submitted</h2>
          <p className="sub">
            Your resource is now in the catalog — new feature object ID <span className="oid">{result?.objectId}</span>.
          </p>
          {result?.eventCreated && (
            <p className="sub">Registered the new disaster event <span className="oid">{result.eventCreated}</span>.</p>
          )}
          {result?.eventReused && (
            <p className="sub">
              <span className="oid">{result.eventReused}</span> was already registered, so the resource uses that
              disaster instead of creating it twice.
            </p>
          )}
          {feedbackSaved === true && (
            <p className="sub">Thanks — your corrections were saved and will guide future drafts.</p>
          )}
          {feedbackSaved === false && (
            <p className="sub">Your corrections could not be saved for learning; the resource itself was submitted.</p>
          )}
          {result && !result.screenshotAttached && (
            <p className="sub">The thumbnail could not be attached. Ask a catalog administrator to add it.</p>
          )}
          {bulkRowId ? (
            <div className="actions actions--center">
              {nextRow && (
                <button type="button" className="btn btn--primary btn--lg" onClick={() => void openRow(nextRow)}>
                  Review next row →
                </button>
              )}
              <button type="button" className={`btn btn--lg${nextRow ? '' : ' btn--primary'}`} onClick={leaveRow}>
                Back to queue
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--lg"
              onClick={reset}
            >
              Submit another
            </button>
          )}
        </div>
      )}
    </div>
  );
}
