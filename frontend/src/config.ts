interface GCAppsConfiguration {
  arcgisClientId: string;
  portalUrl: string;
  /** Submission (`_form`) view, layer 0. Falls back to DEFAULT_LAYER_URL when blank. */
  layerUrl: string;
  /** DRP Events hosted table, layer 0 (ADR-0005). Falls back to DEFAULT_EVENTS_URL when blank. */
  eventsUrl: string;
  /** Readable catalog view, layer 0, for the duplicate check after a scan. Falls back to DEFAULT_CATALOG_URL when blank. */
  catalogUrl: string;
  /** G4G_AIFeedback hosted table, layer 0 ("Learn from my changes", ADR-0007). Falls back to DEFAULT_FEEDBACK_URL when blank. */
  feedbackUrl: string;
}

/** The `_form` view of the published v6 layer (docs/migration-v6.md section 4). Override with ARCGIS_LAYER_URL. */
export const DEFAULT_LAYER_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_form/FeatureServer/0';

/** The DRP_Events table created by scripts/events-table. Override with ARCGIS_EVENTS_URL. */
export const DEFAULT_EVENTS_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/DRP_Events/FeatureServer/0';

/**
 * Catalog view read by the duplicate check (docs/migration-v6.md section 2). Interim default: the
 * `_results` view, which only its owner and admins can read; for everyone else the check is skipped.
 * Set ARCGIS_CATALOG_URL to the public catalog view once it exists.
 */
export const DEFAULT_CATALOG_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_results/FeatureServer/0';

/** The G4G_AIFeedback table created by scripts/feedback-table. Override with ARCGIS_FEEDBACK_URL. */
export const DEFAULT_FEEDBACK_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_AIFeedback/FeatureServer/0';

declare global {
  interface Window {
    __GCAPPS_CONFIG__?: GCAppsConfiguration;
  }
}

const provided: Partial<GCAppsConfiguration> = window.__GCAPPS_CONFIG__ ?? {};

export const configuration: GCAppsConfiguration = {
  arcgisClientId: '',
  portalUrl: '',
  ...provided,
  layerUrl: provided.layerUrl?.trim() || DEFAULT_LAYER_URL,
  eventsUrl: provided.eventsUrl?.trim() || DEFAULT_EVENTS_URL,
  catalogUrl: provided.catalogUrl?.trim() || DEFAULT_CATALOG_URL,
  feedbackUrl: provided.feedbackUrl?.trim() || DEFAULT_FEEDBACK_URL,
};
