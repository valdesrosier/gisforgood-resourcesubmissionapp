import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentUser, signIn, signOut, type SignedInUser } from './auth/arcgisAuth';
import { extractDraft, captureScreenshot } from './api/client';
import { fetchItemThumbnail, prepareArcgis } from './arcgis/itemContext';
import { eventsConfigured, listEvents } from './arcgis/events';
import { loadCatalog } from './arcgis/catalog';
import { submitResource, type SubmitResult } from './arcgis/submit';
import { feedbackFor, loadFeedback, saveFeedback } from './arcgis/feedback';
import { MIN_EXPLANATION, diffDrafts } from '@shared/feedback';
import { isDrp } from '@shared/conditionals';
import { emptyDraft, type ResourceDraft } from '@shared/draft';
import { findRelated, type Candidate, type CatalogRecord } from '@shared/duplicates';
import {
  eventFromDraft, findDuplicateEvent, patchForNewEvent, patchFromEvent, withEventHazard, type EventRecord,
} from '@shared/events';
import { isValidGlide, normalizeGlide } from '@shared/glide';
import { validateDraft, type DraftIssue } from '@shared/validate';
import { ReviewForm, type EventList, type EventMode, type LearnState } from './components/ReviewForm';
import { RelatedResources } from './components/RelatedResources';
import { ThumbnailPanel } from './components/ThumbnailPanel';

type Phase = 'loading' | 'signedout' | 'entry' | 'drafting' | 'review' | 'done';

const EVENT_FIELDS: readonly string[] = ['glide_number', 'event_hzrd_type', 'event_name', 'event_start_date', 'event_desc'];

type CatalogState = { status: 'idle' | 'loading' | 'unavailable' } | { status: 'ready'; records: CatalogRecord[] };

function base64ToBlob(b64: string, contentType: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<SignedInUser | null>(null);
  const [url, setUrl] = useState('');
  const [draft, setDraft] = useState<ResourceDraft>(emptyDraft());
  const [thumb, setThumb] = useState<{ blob: Blob; filename: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const changedFields = useMemo(() => (aiDraft ? Object.keys(diffDrafts(aiDraft, draft)) : []), [aiDraft, draft]);
  /** GLIDE number whose hazard and country were last prefilled for a new disaster. */
  const prefilledGlide = useRef<string | null>(null);
  /** Set after a submission so the next duplicate check includes the new record. */
  const catalogStale = useRef(false);

  const drp = isDrp(draft);
  const glide = isValidGlide(draft.glide_number) ? normalizeGlide(draft.glide_number) : null;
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
      pickEvent(match, `${glide} is already registered, so this resource uses that disaster.`);
      return;
    }
    if (prefilledGlide.current === glide) return;
    prefilledGlide.current = glide;
    setDraft((d) => ({ ...d, ...patchForNewEvent(d, glide) }));
  }, [drp, eventMode, glide, registered]);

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
    let list = validateDraft(draft, { hasThumbnail: thumb != null });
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
  }, [draft, thumb, drp, eventMode, eventList, pickedEvent, needsRelatedAck, learn]);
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

  async function handleExtract() {
    setError(null);
    setPhase('drafting');
    setScanned(null);
    setRelatedAck(false);
    // The duplicate check reads the catalog while the page is drafted; it never blocks the scan.
    setCatalog({ status: 'loading' });
    loadCatalog(catalogStale.current).then((records) => {
      setCatalog(records ? { status: 'ready', records } : { status: 'unavailable' });
    });
    catalogStale.current = false;
    try {
      // ArcGIS item thumbnails beat a page screenshot; ScreenshotOne is only the fallback.
      const prep = await prepareArcgis(url, user?.token);
      const token = prep?.thumbnailNeedsToken ? user?.token : undefined;
      // A few relevant past corrections (no usernames) teach the model; none when the table is unreadable.
      const feedback = await feedbackFor(url, prep?.itemType ?? null);
      const [res, itemThumb, early] = await Promise.all([
        extractDraft(url, prep?.bundle, feedback),
        prep?.thumbnailUrl ? fetchItemThumbnail(prep.thumbnailUrl, token) : Promise.resolve(null),
        prep ? Promise.resolve(null) : captureScreenshot(url),
      ]);
      setDraft(res.draft);
      setAiDraft(res.draft);
      setItemType(res.arcgis?.type ?? prep?.itemType ?? null);
      setLearn({ enabled: false, explanation: '' });
      setScanned({ url: res.draft.resource_url || url, name: res.draft.resource_name, organization: res.draft.organization });
      setShowErrors(false);
      let image = itemThumb;
      if (!image && !early?.image && res.arcgis?.thumbnailUrl) image = await fetchItemThumbnail(res.arcgis.thumbnailUrl);
      if (!image) {
        const shot = early ?? (await captureScreenshot(url));
        if (shot.image) image = { blob: base64ToBlob(shot.image, shot.contentType ?? 'image/png'), filename: 'thumbnail.png' };
      }
      if (image) {
        setThumb(image);
        setPreviewUrl(URL.createObjectURL(image.blob));
      } else {
        setThumb(null);
        setPreviewUrl(null);
      }
      setPhase('review');
    } catch (err: any) {
      setError(err?.message ?? 'Extraction failed.');
      setPhase('entry');
    }
  }

  function handleUpload(file: File) {
    setThumb({ blob: file, filename: file.name });
    setPreviewUrl(URL.createObjectURL(file));
  }

  async function handleSubmit() {
    setError(null);
    setShowErrors(true);
    if (needsRelatedAck) document.getElementById('related-resources')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (issues.length > 0) return;
    setSubmitting(true);
    try {
      const r = await submitResource(draft, thumb, { newEvent: drp && eventMode === 'new' });
      catalogStale.current = true;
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
    setDraft(emptyDraft()); setUrl(''); setThumb(null); setPreviewUrl(null); setResult(null);
    setShowErrors(false); setPhase('entry');
    setEventMode('pick'); setEventList({ status: 'idle' }); setPickedEvent(null); setEventNotice(null);
    prefilledGlide.current = null;
    setScanned(null); setRelatedAck(false); setCatalog({ status: 'idle' });
    setAiDraft(null); setItemType(null); setLearn({ enabled: false, explanation: '' }); setFeedbackSaved(null);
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
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://…"
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="btn btn--primary btn--lg"
                onClick={handleExtract}
                disabled={!/^https?:\/\//i.test(url)}
              >
                Auto-draft from page →
              </button>
            </div>
          </div>
        </>
      )}

      {phase === 'drafting' && (
        <div className="panel">
          <div className="status">
            <span className="spinner" aria-hidden="true" />
            Reading the page and drafting fields…
          </div>
        </div>
      )}

      {phase === 'review' && (
        <>
          <RelatedResources checking={catalog.status === 'loading'} matches={related} acknowledged={relatedAck}
            onContinue={() => setRelatedAck(true)} onStop={reset} />
          <div className="panel">
            <ThumbnailPanel previewUrl={previewUrl} onUpload={handleUpload}
              error={showErrors ? issues.find((i) => i.field === 'thumbnail')?.message : undefined} />
          </div>
          <div className="panel">
            <ReviewForm draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              eventsConfigured={eventsConfigured()} eventMode={eventMode} onEventMode={handleEventMode}
              eventList={eventList} pickedEvent={pickedEvent} onPickEvent={(ev) => pickEvent(ev)}
              eventNotice={eventNotice} eventDuplicate={eventDuplicate}
              learn={learn} onLearn={(patch) => setLearn((l) => ({ ...l, ...patch }))} changedFields={changedFields}
              issues={issues} showErrors={showErrors}
              onSubmit={handleSubmit} submitting={submitting} />
          </div>
        </>
      )}

      {phase === 'done' && (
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
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={reset}
          >
            Submit another
          </button>
        </div>
      )}
    </div>
  );
}
