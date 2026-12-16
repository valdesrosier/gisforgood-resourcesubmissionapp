import { Fragment, useMemo } from 'react';
import {
  FIELD_LENGTHS, MISSION_SECTOR_BROAD, MISSION_SECTOR_SUBSETS, USE_CASE_BROAD, USE_CASE_SUBSETS,
  type Priority, type Relevance, type ResourceType, type YesNo,
} from '@shared/codes';
import {
  isDrp, showsDrmPhase, showsHazardTypes, showsMissionBroad, showsMissionSubset, showsRegionCountry,
  showsUseCaseBroad, showsUseCaseSubset,
} from '@shared/conditionals';
import { countryForIso3, REGION_COUNTRY } from '@shared/countries';
import { HUB_FIELDS, type ResourceDraft } from '@shared/draft';
import { eventLabel, withEventHazard, type EventDuplicate, type EventRecord } from '@shared/events';
import { normalizeGlide } from '@shared/glide';
import type { DraftIssue } from '@shared/validate';
import { heldGates, splitKeywords } from '@shared/editMerge';
import { Combobox, DateField, KeywordsAddField, MultiSelectField, SelectField, TextField, type ComboOption } from './fields';
import { FEEDBACK_LENGTHS } from '@shared/feedback';
import { eventOption, hazardLabel } from './comboFilter';


/** Pick a registered disaster, or register a new one on submit. */
export type EventMode = 'pick' | 'new';

/** The registered events offered in the picker. */
export type EventList =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; events: EventRecord[] }
  | { status: 'error'; message: string };

const REGION_OPTIONS: ComboOption[] = REGION_COUNTRY.map((r) => ({
  value: r.name, label: r.name, group: r.kind === 'region' ? 'Global and regions' : 'Countries',
}));
const len = (field: string): number | undefined => (FIELD_LENGTHS as Record<string, number>)[field];

const HUB_LABELS: Record<(typeof HUB_FIELDS)[number], string> = {
  npoHub_visibility: 'Add to Nonprofit Hub',
  humHub_visibility: 'Add to Humanitarian Hub',
  susdevHub_visibility: 'Add to Sustainable Development Hub',
  salamaHub_visibility: 'Add to SALAMA',
  drpHub_visibility: 'Add to DRP Hub',
};

const SUBSET_LABELS: Record<string, string> = {
  use_case_describe: 'Describe what is there: select use cases',
  use_case_monitor: 'Detect and monitor change: select use cases',
  use_case_assess: 'Assess and evaluate: select use cases',
  use_case_plan: 'Plan and target interventions: select use cases',
  use_case_act: 'Act and coordinate operations: select use cases',
  use_case_engage: 'Communicate, engage and inform: select use cases',
  mission_sector_environment: 'Select applicable conservation and environment sub-sectors',
  mission_sector_health: 'Select applicable health sub-sectors',
  mission_sector_humanitarian: 'Select applicable humanitarian and disaster management sub-sectors',
  mission_sector_int_dev: 'Select applicable international development sub-sectors',
  mission_sector_society: 'Select applicable society sub-sectors',
};

export interface LearnState { enabled: boolean; explanation: string }

/** Editing a resource already in the catalog (ADR-0011): its tags as opened are locked. */
export interface EditContext {
  original: ResourceDraft;
  /** Changes when the form is reloaded from the live record (after a conflict), to reset local inputs. */
  version: number;
}

const GATE_LOCK_HINT = 'Locked: this resource already has values here, and existing tags cannot be removed.';

export function ReviewForm(props: {
  draft: ResourceDraft;
  onChange: (patch: Partial<ResourceDraft>) => void;
  /** False when no Events table URL is configured (DRP resources cannot be submitted). */
  eventsConfigured: boolean;
  eventMode: EventMode;
  onEventMode: (mode: EventMode) => void;
  eventList: EventList;
  /** The registered disaster picked in 'pick' mode. */
  pickedEvent: EventRecord | null;
  onPickEvent: (event: EventRecord | null) => void;
  /** Explains an automatic selection (for example a GLIDE number typed as new that is already registered). */
  eventNotice: string | null;
  /** In 'new' mode: a registered disaster the new one would duplicate. */
  eventDuplicate: EventDuplicate | null;
  /** "Learn from my changes" (ADR-0007): opt-in, its note, and the AI-drafted fields changed so far. */
  learn: LearnState;
  onLearn: (patch: Partial<LearnState>) => void;
  /** The submitter's corrections to the AI draft, in plain words (describeDiff). */
  changes: string[];
  issues: DraftIssue[];
  showErrors: boolean;
  onSubmit: () => void;
  submitting: boolean;
  /** Set when editing an existing record: tags already on it are locked and there is no AI learning. */
  edit?: EditContext | null;
}) {
  const {
    draft: d, onChange, eventsConfigured, eventMode, onEventMode, eventList, pickedEvent, onPickEvent, eventNotice,
    eventDuplicate, learn, onLearn, changes, issues, showErrors, onSubmit, submitting, edit,
  } = props;
  const original = edit?.original ?? null;
  const held = useMemo(() => (original ? heldGates(original) : new Set<keyof ResourceDraft>()), [original]);
  /** Tags already on the record being edited; none for a new submission. */
  const lockedOf = (k: keyof ResourceDraft): string[] | undefined => {
    const v = original?.[k];
    return Array.isArray(v) && v.length ? v : undefined;
  };
  const gateHint = (k: keyof ResourceDraft) => (held.has(k) ? GATE_LOCK_HINT : undefined);
  const set = <K extends keyof ResourceDraft>(k: K) => (v: ResourceDraft[K]) =>
    onChange({ [k]: v } as Partial<ResourceDraft>);
  const err = (field: DraftIssue['field']) =>
    showErrors ? issues.find((i) => i.field === field)?.message : undefined;
  const drp = isDrp(d);
  const events = useMemo(() => {
    const listed = eventList.status === 'ready' ? eventList.events : [];
    // A picked disaster missing from the loaded list is still offered as selected.
    return pickedEvent && !listed.some((e) => e.id === pickedEvent.id) ? [pickedEvent, ...listed] : listed;
  }, [eventList, pickedEvent]);
  const eventOptions = useMemo(() => events.map(eventOption), [events]);
  const pickedValue = pickedEvent ? eventOption(pickedEvent).value : null;

  return (
    <div>
      {edit ? (
        <>
          <h2>Edit this resource</h2>
          <p className="sub">
            You can change single answers such as the name, date or description, add tags, and set Hubs. Tags already
            on the resource are locked (marked with a padlock) and can't be removed. Changes go live when you save.
          </p>
        </>
      ) : (
        <>
          <h2>Review the draft</h2>
          <p className="sub">Every field was drafted from the page. Check and edit before submitting.</p>
        </>
      )}

      <section className="form-section">
        <h3 className="section-title">Resource information</h3>
        <SelectField label="Resource type" required options="resource_type" value={d.resource_type}
          onChange={(v) => set('resource_type')(v as ResourceType | null)} error={err('resource_type')} />
        <TextField label="Name of resource" required maxLength={len('resource_name')} value={d.resource_name}
          onChange={set('resource_name')} error={err('resource_name')} />
        <TextField label="URL of resource" required maxLength={len('resource_url')} value={d.resource_url}
          onChange={set('resource_url')} error={err('resource_url')} />
        <SelectField label="Is this resource part of the Disaster Response Program (DRP) resources?" required
          options="yes_no" value={d.drp_YN} onChange={(v) => set('drp_YN')(v as YesNo | null)} error={err('drp_YN')}
          hint="Yes if the resource was produced for, or is used by, the Disaster Response Program for a specific disaster event." />

        {drp && (
          <div className="subpanel">
            <h4 className="subpanel-title">Disaster event (DRP)</h4>
            {!eventsConfigured ? (
              <p className="field-error" role="alert">
                The Events table is not configured yet, so DRP resources cannot be submitted. Ask an administrator to set
                the Events table URL.
              </p>
            ) : eventMode === 'pick' ? (
              <>
                <Combobox id="glide-picker" label="Disaster" required value={pickedValue}
                  options={eventOptions} loading={eventList.status === 'loading'}
                  placeholder="Search by disaster name or GLIDE number…"
                  emptyMessage="No disasters yet. Use “Submit a new disaster” to register the first one."
                  onChange={(v) => onPickEvent(events.find((e) => eventOption(e).value === v) ?? null)}
                  error={err('glide_number')}
                  hint="One disaster per resource. Pick it from the registered disasters." />
                {eventList.status === 'error' ? (
                  <p className="field-error" role="alert">Could not load the registered disasters: {eventList.message}</p>
                ) : null}
                <div className="event-mode">
                  <span className="help">Not in the list?</span>
                  <button type="button" className="btn btn--sm" onClick={() => onEventMode('new')}>
                    + Submit a new disaster
                  </button>
                </div>
                {eventNotice && <p className="help">{eventNotice}</p>}
                {pickedEvent && <EventCard event={pickedEvent} />}
              </>
            ) : (
              <>
                <div className="event-mode">
                  <span className="help">Registering a new disaster. It is created when you submit this resource.</span>
                  <button type="button" className="btn btn--sm" onClick={() => onEventMode('pick')}>
                    Choose a registered disaster instead
                  </button>
                </div>
                <TextField label="GLIDE number (optional)" maxLength={len('glide_number')} value={d.glide_number}
                  placeholder="EQ-2023-000015-TUR"
                  onChange={(v) => set('glide_number')(v == null ? null : normalizeGlide(v) || null)}
                  error={err('glide_number')}
                  hint="Format XX-YYYY-NNNNNN-ISO; look it up at glidenumber.net. Leave blank if the disaster has no GLIDE number." />
                <SelectField label="Event hazard type" required options="hzrd_type" value={d.event_hzrd_type}
                  error={err('event_hzrd_type')} onChange={(v) => onChange(withEventHazard(d, v))}
                  hint="Prefilled from the GLIDE number's two-letter hazard code when there is one." />
                <TextField label="Event name" required maxLength={len('event_name')} value={d.event_name}
                  onChange={set('event_name')} error={err('event_name')}
                  hint="Plain English: hazard, place, month and year, for example 'Earthquake, Herat province, October 2023'." />
                {eventDuplicate && (
                  <div className="notice" role="status">
                    <span>
                      “{eventLabel(eventDuplicate.event)}” ({[hazardLabel(eventDuplicate.event.hzrd_type), eventDuplicate.event.event_start_date].filter(Boolean).join(', ')})
                      is already registered. Use it instead of creating the same disaster twice; it is reused automatically when you submit.
                    </span>
                    <button type="button" className="btn btn--sm" onClick={() => onPickEvent(eventDuplicate.event)}>
                      Use the registered disaster
                    </button>
                  </div>
                )}
                <DateField label="Event start date" value={d.event_start_date}
                  onChange={set('event_start_date')} error={err('event_start_date')}
                  hint="Date of onset, or of the forecast trigger for anticipatory action. Leave blank if unknown." />
                <TextField label="Event description" multiline maxLength={len('event_desc')}
                  value={d.event_desc} onChange={set('event_desc')} error={err('event_desc')}
                  hint="Two or three sentences: what happened, where, when, and the scale of impact." />
              </>
            )}
          </div>
        )}

        <TextField label="Short description" required multiline maxLength={len('short_desc_2000')}
          value={d.short_desc_2000} onChange={set('short_desc_2000')} error={err('short_desc_2000')}
          hint="Focus on what challenge this solution addresses rather than the tools used." />
        <MultiSelectField label="Format of resource" required options="resource_format" value={d.resource_format} locked={lockedOf('resource_format')}
          onChange={set('resource_format')} error={err('resource_format')} />
        {edit ? (
          <KeywordsAddField key={edit.version} label="Keywords" value={d.keywords}
            locked={splitKeywords(original?.keywords)} onChange={set('keywords')} error={err('keywords')}
            hint="Add search terms in everyday language, separated by commas. Existing keywords can't be removed." />
        ) : (
          <TextField label="Keywords" multiline maxLength={len('keywords')} value={d.keywords}
            onChange={set('keywords')} error={err('keywords')}
            hint="Five to fifteen comma-separated search terms in everyday language: acronyms, synonyms, places, products." />
        )}
        {showsRegionCountry(d) && (
          <Combobox id="region-country" label="Region or Country of Relevance" required
            options={REGION_OPTIONS} value={d.region_country} onChange={set('region_country')}
            placeholder="Choose Global, a region or a country…" error={err('region_country')}
            hint="Choose 'Global' or a region if the resource is not specific to a single country." />
        )}
        <TextField label="Organization" required maxLength={len('organization')} value={d.organization}
          onChange={set('organization')} error={err('organization')} />
        <DateField label="Date of publication" required value={d.publication_yr} onChange={set('publication_yr')}
          error={err('publication_yr')} hint="If only a year is known, use 1 January of that year." />
        <SelectField label="Can this resource be shared publicly?" required options="yes_no" value={d.public_YN}
          onChange={(v) => set('public_YN')(v as YesNo | null)} error={err('public_YN')} />
      </section>

      <section className="form-section">
        <h3 className="section-title">Data categories</h3>
        <MultiSelectField label="Data or information categories" options="data_type" value={d.data_type} locked={lockedOf('data_type')}
          onChange={set('data_type')} hint="Leave empty if it is not a data resource." />
      </section>

      <section className="form-section">
        <h3 className="section-title">Use cases</h3>
        <SelectField label="Is this resource use-case generic?" required options="generic_yn"
          value={d.use_case_generic} onChange={(v) => set('use_case_generic')(v as YesNo | null)}
          error={err('use_case_generic')} readOnly={held.has('use_case_generic')} hint={gateHint('use_case_generic')} />
        {showsUseCaseBroad(d) && (
          <MultiSelectField label="Select applicable use-case clusters" required options="use_case_broad"
            value={d.use_case_broad} locked={lockedOf('use_case_broad')} onChange={set('use_case_broad')} error={err('use_case_broad')} />
        )}
        {USE_CASE_BROAD.filter((c) => showsUseCaseSubset(d, c)).map((c) => {
          const { field, list } = USE_CASE_SUBSETS[c];
          return (
            <MultiSelectField key={field} label={SUBSET_LABELS[field]} required options={list} value={d[field]} locked={lockedOf(field)}
              onChange={set(field)} error={err(field)} />
          );
        })}
      </section>

      <section className="form-section">
        <h3 className="section-title">Sector or mission</h3>
        <SelectField label="Is this resource sector generic?" required options="generic_yn"
          value={d.mission_sector_generic} onChange={(v) => set('mission_sector_generic')(v as YesNo | null)}
          error={err('mission_sector_generic')} readOnly={held.has('mission_sector_generic')}
          hint={gateHint('mission_sector_generic')} />
        {showsMissionBroad(d) && (
          <MultiSelectField label="Select applicable sectors" required options="sector_broad_type"
            value={d.mission_sector_broad_type} locked={lockedOf('mission_sector_broad_type')} onChange={set('mission_sector_broad_type')}
            error={err('mission_sector_broad_type')} />
        )}
        {MISSION_SECTOR_BROAD.filter((s) => showsMissionSubset(d, s)).map((s) => {
          const { field, list } = MISSION_SECTOR_SUBSETS[s];
          return (
            <MultiSelectField key={field} label={SUBSET_LABELS[field]} required options={list} value={d[field]} locked={lockedOf(field)}
              onChange={set(field)} error={err(field)} />
          );
        })}
      </section>

      <section className="form-section">
        <h3 className="section-title">Hazards and disaster risk management</h3>
        <SelectField label="Relevance to hazard types" required options="topic_relevance" value={d.hzrd_rlvnce}
          onChange={(v) => set('hzrd_rlvnce')(v as Relevance | null)} error={err('hzrd_rlvnce')}
          readOnly={held.has('hzrd_rlvnce')} hint={gateHint('hzrd_rlvnce')} />
        {showsHazardTypes(d) && (
          <MultiSelectField label="Select applicable hazard type(s)" required options="hzrd_type" value={d.hzrd_type} locked={lockedOf('hzrd_type')}
            onChange={set('hzrd_type')} error={err('hzrd_type')}
            hint={drp ? "Prefilled with the event's hazard; add any others the resource applies to." : undefined} />
        )}
        <SelectField label="Relevance to disaster risk management phases" required options="topic_relevance"
          value={d.drm_rlvnce} onChange={(v) => set('drm_rlvnce')(v as Relevance | null)} error={err('drm_rlvnce')}
          readOnly={held.has('drm_rlvnce')} hint={gateHint('drm_rlvnce')} />
        {showsDrmPhase(d) && (
          <MultiSelectField label="Select applicable DRM phases" required options="drm_phase" value={d.drm_phase} locked={lockedOf('drm_phase')}
            onChange={set('drm_phase')} error={err('drm_phase')} />
        )}
      </section>

      <section className="form-section">
        <h3 className="section-title">SDGs, IM phases, analytics and capabilities</h3>
        <MultiSelectField label="Sustainable Development Goals" options="sdgs" value={d.sdg} locked={lockedOf('sdg')} onChange={set('sdg')}
          hint="Leave empty if none applies." />
        <MultiSelectField label="Information Management phase" required options="info_mgmnt_phase"
          value={d.info_mgmnt_phase} locked={lockedOf('info_mgmnt_phase')} onChange={set('info_mgmnt_phase')} error={err('info_mgmnt_phase')} />
        <MultiSelectField label="Spatial analytics workflows" options="sptl_analytics_broad_type"
          value={d.sptl_analytics_broad_type} locked={lockedOf('sptl_analytics_broad_type')} onChange={set('sptl_analytics_broad_type')}
          hint="Leave empty if it is not about spatial analysis." />
        <MultiSelectField label="This resource utilises or displays the following ArcGIS capabilities" required
          options="arcgis_capabilities" value={d.capabilities} locked={lockedOf('capabilities')} onChange={set('capabilities')}
          error={err('capabilities')} />
      </section>

      <section className="form-section">
        <h3 className="section-title">Priority (optional)</h3>
        <p className="section-help">
          Sets the order in which the Resource Explorer assistant presents results: priority resources come
          first, and lower-priority ones are de-emphasised. Leave blank for most resources.
        </p>
        <SelectField label="Priority" options="priority" value={d.priority}
          onChange={(v) => set('priority')(v as Priority | null)} />
      </section>

      <section className="form-section">
        <h3 className="section-title">Hub Visibility Settings (for hub owners)</h3>
        <p className="section-help">
          Controls whether this resource appears on each GIS for Good Hub. Usually unnecessary: only set these
          if you own one of these Hubs or know what content belongs on it. Leave them blank otherwise.
        </p>
        {HUB_FIELDS.map((f) => {
          const forced = f === 'drpHub_visibility' && drp;
          return (
            <SelectField key={f} label={HUB_LABELS[f]} options="yes_no" value={forced ? 'yes' : d[f]}
              readOnly={forced} onChange={(v) => set(f)(v as YesNo | null)}
              hint={forced ? 'Set to Yes automatically for DRP resources.' : undefined} />
          );
        })}
      </section>

      {!edit && <section className="form-section learn">
        <label className="learn-toggle">
          <input type="checkbox" checked={learn.enabled} onChange={(e) => onLearn({ enabled: e.target.checked })} />
          <span>
            <strong>Learn from my changes</strong>
            <small>Save how you corrected the AI draft so future drafts improve. Optional.</small>
          </span>
        </label>
        {learn.enabled && (
          <>
            {changes.length ? (
              <div className="help learn-changes">
                <p>You changed {changes.length} AI-drafted field{changes.length === 1 ? '' : 's'}:</p>
                <ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul>
              </div>
            ) : (
              <p className="help">
                You haven’t changed any AI-drafted field yet. You can still explain what the draft got right or wrong.
              </p>
            )}
            <TextField label="What should the AI learn?" required multiline maxLength={FEEDBACK_LENGTHS.explanation}
              value={learn.explanation || null} onChange={(v) => onLearn({ explanation: v ?? '' })}
              placeholder="For example: Only the hazard was wrong; this page is about floods, not earthquakes."
              hint="If only one thing was really wrong, say so; the AI then learns only from that change."
              error={err('learn_explanation')} />
          </>
        )}
      </section>}

      {showErrors && issues.length > 0 && (
        <div className="alert alert--error" role="alert">
          <span aria-hidden="true">⚠</span>
          <div>
            <strong>Fix these before {edit ? 'saving' : 'submitting'}:</strong>
            <ul className="issue-list">
              {issues.map((i) => <li key={`${i.field}:${i.message}`}>{i.message}</li>)}
            </ul>
          </div>
        </div>
      )}

      <div className="actions">
        <button type="button" className="btn btn--primary btn--lg" onClick={onSubmit}
          disabled={submitting || (showErrors && issues.length > 0)}>
          {edit ? (submitting ? 'Saving…' : 'Save changes to catalog →') : (submitting ? 'Submitting…' : 'Submit to catalog →')}
        </button>
      </div>
    </div>
  );
}

/** Read-only details of the selected registered disaster. */
function EventCard({ event: ev }: { event: EventRecord }) {
  const rows: [string, string | null][] = [
    ['GLIDE number', ev.glide_number],
    ['Disaster name', ev.event_name],
    ['Hazard type', hazardLabel(ev.hzrd_type)],
    ['Start date', ev.event_start_date],
    ['Country', countryForIso3(ev.country_iso3) ?? ev.country_iso3],
    ['Description', ev.event_desc],
    ['Registered', [ev.created_on, ev.created_by && `by ${ev.created_by}`].filter(Boolean).join(' ') || null],
  ];
  return (
    <div className="event-card" aria-label="Selected disaster">
      <dl>
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v ?? '—'}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}
