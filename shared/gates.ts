/**
 * Generic = blank semantics (ADR-0004).
 *
 * A stored gate says whether a facet is generic; the values field is written only for specific
 * resources. Truly generic resources therefore never match a filter on a specific value, but stay
 * retrievable through the gate (e.g. hzrd_rlvnce = 'all', use_case_generic = 'yes').
 *
 * - yes/no gates (use_case_generic, mission_sector_generic): values only when the gate is 'no'.
 * - three-state gates (hzrd_rlvnce, drm_rlvnce): values only when the gate is 'select_own';
 *   'all' (generic) and 'none' (not relevant) both leave the values blank.
 * - SDG, spatial analytics, data_type and IM phase have no gate: blank means none applies.
 */
import { encodeMulti } from './encode';
import type { Relevance, YesNo } from './codes';

/** Encoded values for a facet behind a yes/no "is it generic?" gate. */
export function valuesUnlessGeneric(generic: YesNo | null | undefined, values: readonly string[] | null | undefined): string | null {
  return generic === 'no' ? encodeMulti(values) : null;
}

/** Encoded values for a facet behind a none/all/select_own relevance gate. */
export function valuesIfSelectOwn(gate: Relevance | null | undefined, values: readonly string[] | null | undefined): string | null {
  return gate === 'select_own' ? encodeMulti(values) : null;
}
