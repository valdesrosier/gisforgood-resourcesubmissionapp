import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentUser, signIn, signOut, type SignedInUser } from './auth/arcgisAuth';
import { extractDraft, captureScreenshot } from './api/client';
import { fetchItemThumbnail, prepareArcgis } from './arcgis/itemContext';
import { eventsConfigured, findEvent } from './arcgis/events';
import { submitResource, type SubmitResult } from './arcgis/submit';
import { isDrp } from '@shared/conditionals';
import { emptyDraft, type ResourceDraft } from '@shared/draft';
import { patchForNewEvent, patchFromEvent } from '@shared/events';
import { isValidGlide, normalizeGlide } from '@shared/glide';
import { validateDraft, type DraftIssue } from '@shared/validate';
import { ReviewForm, type EventLookup } from './components/ReviewForm';
import { ThumbnailPanel } from './components/ThumbnailPanel';

type Phase = 'loading' | 'signedout' | 'entry' | 'drafting' | 'review' | 'done';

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
  const [eventLookup, setEventLookup] = useState<EventLookup>({ status: 'idle' });
  const [showErrors, setShowErrors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const lastFoundGlide = useRef<string | null>(null);

  const drp = isDrp(draft);
  const glide = isValidGlide(draft.glide_number) ? normalizeGlide(draft.glide_number) : null;

  // DRP: look the GLIDE number up in the Events table; found -> copy its fields, not found -> new event.
  useEffect(() => {
    if (!drp) { setEventLookup({ status: 'idle' }); return; }
    if (!eventsConfigured()) { setEventLookup({ status: 'unconfigured' }); return; }
    if (!glide) { setEventLookup({ status: 'idle' }); return; }
    let cancelled = false;
    setEventLookup({ status: 'searching', glide });
    findEvent(glide)
      .then((ev) => {
        if (cancelled) return;
        if (ev) {
          lastFoundGlide.current = ev.glide_number;
          setDraft((d) => ({ ...d, ...patchFromEvent(d, ev) }));
          setEventLookup({ status: 'found', glide });
        } else {
          // Don't carry a previously found event's details over to a different, new event.
          const clear = lastFoundGlide.current ? { event_name: null, event_start_date: null, event_desc: null } : {};
          lastFoundGlide.current = null;
          setDraft((d) => ({ ...d, ...clear, ...patchForNewEvent(d, glide) }));
          setEventLookup({ status: 'new', glide });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setEventLookup({ status: 'error', glide, message: err instanceof Error ? err.message : 'lookup failed' });
      });
    return () => { cancelled = true; };
  }, [drp, glide]);

  const issues = useMemo<DraftIssue[]>(() => {
    const list = validateDraft(draft, { hasThumbnail: thumb != null });
    if (drp) {
      const s = eventLookup.status;
      if (s === 'unconfigured') list.unshift({ field: 'glide_number', message: 'The Events table is not configured, so DRP resources cannot be submitted yet.' });
      else if (s === 'searching') list.unshift({ field: 'glide_number', message: 'Wait for the GLIDE number lookup to finish.' });
      else if (s === 'error') list.unshift({ field: 'glide_number', message: `The GLIDE number lookup failed: ${eventLookup.message}` });
    }
    return list;
  }, [draft, thumb, drp, eventLookup]);

  useEffect(() => {
    getCurrentUser()
      .then(async (currentUser) => {
        if (currentUser) return currentUser;
        return signIn();
      })
      .then((currentUser) => {
        setUser(currentUser);
        setPhase('entry');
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
    try {
      // ArcGIS item thumbnails beat a page screenshot; ScreenshotOne is only the fallback.
      const prep = await prepareArcgis(url, user?.token);
      const token = prep?.thumbnailNeedsToken ? user?.token : undefined;
      const [res, itemThumb, early] = await Promise.all([
        extractDraft(url, prep?.bundle),
        prep?.thumbnailUrl ? fetchItemThumbnail(prep.thumbnailUrl, token) : Promise.resolve(null),
        prep ? Promise.resolve(null) : captureScreenshot(url),
      ]);
      setDraft(res.draft);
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
    if (issues.length > 0) return;
    setSubmitting(true);
    try {
      const r = await submitResource(draft, thumb, { newEvent: drp && eventLookup.status === 'new' });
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
    setShowErrors(false); setEventLookup({ status: 'idle' }); lastFoundGlide.current = null; setPhase('entry');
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
          <div className="panel">
            <ThumbnailPanel previewUrl={previewUrl} onUpload={handleUpload}
              error={showErrors ? issues.find((i) => i.field === 'thumbnail')?.message : undefined} />
          </div>
          <div className="panel">
            <ReviewForm draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              eventLookup={eventLookup} issues={issues} showErrors={showErrors}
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
              <span className="oid">{result.eventReused}</span> had just been registered by someone else; the resource
              uses that event's details.
            </p>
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
