interface GCAppsConfiguration {
  arcgisClientId: string;
  portalUrl: string;
  /** Submission (`_form`) view, layer 0. Falls back to DEFAULT_LAYER_URL when blank. */
  layerUrl: string;
  /** G4G Events hosted table, layer 0 (ADR-0005). Falls back to DEFAULT_EVENTS_URL when blank. */
  eventsUrl: string;
}

/** The `_form` view of the published v6 layer (docs/migration-v6.md section 4). Override with ARCGIS_LAYER_URL. */
export const DEFAULT_LAYER_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_form/FeatureServer/0';

/** The G4G_Events table created by scripts/events-table. Override with ARCGIS_EVENTS_URL. */
export const DEFAULT_EVENTS_URL =
  'https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Events/FeatureServer/0';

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
};
