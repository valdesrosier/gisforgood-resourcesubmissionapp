# ADR-0004 — Generic means blank values plus a stored gate

## Status
Accepted (schema v6)

## Context
Several tag groups let a contributor say a resource applies to "everything" in that group: use cases,
mission sectors, hazard types and DRM phases. In the legacy form and the v5 draft, choosing the generic
option made the form write
**every code** into the values field (live data: all 10 `hzrd_rlvnce = all` records hold every hazard code).

That merges two different meanings:
- **Truly generic**: about the topic in general, e.g. a guide to hazard mapping.
- **Applicable to several values**: e.g. a flood-and-cyclone dashboard.

When every code is written, a generic resource appears in every specific filter. A user filtering for
"Flood" gets every generic hazard resource mixed in with flood resources, and Sal can't tell the two apart.

## Decision
A generic resource stores **blank values plus a stored gate** that says it is generic.

| Group | Gate (stored) | Generic | Specific | Not relevant |
|---|---|---|---|---|
| Use cases | `use_case_generic` (yes/no) | `yes`, all use-case fields blank | `no`, values chosen | — |
| Mission sectors | `mission_sector_generic` (yes/no) | `yes`, broad type and subsets blank | `no`, values chosen | — |
| Hazards | `hzrd_rlvnce` (`none`/`all`/`select_own`) | `all`, `hzrd_type` blank | `select_own` | `none` |
| DRM | `drm_rlvnce` (`none`/`all`/`select_own`) | `all`, `drm_phase` blank | `select_own` | `none` |

- The XLSForm no longer calculates "every code" for `all`. The values question has
  `relevant = select_own` (or `generic = no`) and is stored directly.
- The app's `buildFeature` blanks the values unless the gate says specific (`shared/gates.ts`), so a
  stale draft can't leak values into a generic record.
- SDGs, spatial analytics, data type and IM phase have **no gate**: blank means none applies.
- The `topic_relevance` and `generic_yn` labels and definitions explain the difference to contributors.

## Consequences
- Specific value filters return only resources chosen for that value. To include generic resources, a
  consumer adds the gate explicitly (`… OR hzrd_rlvnce = 'all'`).
- Sal can retrieve truly generic resources with the gate alone.
- When legacy records are retrofitted, records with every code written get blank values and keep `all`
  (see `docs/migration-v6.md` section 5).
- A missing gate and a blank value mean different things; validation requires the gate.
