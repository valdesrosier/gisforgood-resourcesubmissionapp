/** Option model and type-to-filter logic for the Combobox (kept free of React so it is unit-testable). */

import { choicesOf, plainText } from '@shared/codes';
import { eventLabel, type EventRecord } from '@shared/events';

export interface ComboOption {
  value: string;
  label: string;
  /** Extra searchable text shown as a second line (for example a disaster's name and hazard). */
  detail?: string;
  /** Options with the same group are listed under one heading, in the given order. */
  group?: string;
}

/** Lower-case, strip accents and collapse whitespace so "Türkiye" matches "turkiye". */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Options matching every word of the query, in label, value or detail. Label prefix matches come
 * first; otherwise the original order (and so the grouping) is kept. An empty query returns all.
 */
export function filterOptions(options: readonly ComboOption[], query: string | null | undefined): ComboOption[] {
  const q = foldText(query ?? '');
  if (!q) return [...options];
  const words = q.split(' ');
  const hits: { o: ComboOption; prefix: boolean; i: number }[] = [];
  options.forEach((o, i) => {
    const label = foldText(o.label);
    const hay = `${label} ${foldText(o.value)} ${foldText(o.detail ?? '')}`;
    if (words.every((w) => hay.includes(w))) hits.push({ o, prefix: label.startsWith(q), i });
  });
  hits.sort((a, b) => Number(b.prefix) - Number(a.prefix) || a.i - b.i);
  return hits.map((h) => h.o);
}

/** hzrd_type label ("EQ - Earthquake") for a code; the code itself when unknown. */
export function hazardLabel(code: string | null | undefined): string | null {
  return code ? plainText(choicesOf('hzrd_type').find((c) => c.code === code)?.label ?? code) : null;
}

/** Picker option for an event, keyed by its GlobalID: GLIDE number (when there is one) and name, then hazard and start date. All are searchable. */
export function eventOption(ev: EventRecord): ComboOption {
  const detail = [hazardLabel(ev.hzrd_type), ev.event_start_date].filter(Boolean).join(' · ');
  return { value: ev.id ?? eventLabel(ev), label: eventLabel(ev) || '(unnamed disaster)', detail: detail || undefined };
}