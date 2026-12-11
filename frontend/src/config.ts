interface GCAppsConfiguration {
  arcgisClientId: string;
  portalUrl: string;
  layerUrl: string;
  /** G4G Events hosted table, layer 0 (ADR-0005). Falls back to DEFAULT_EVENTS_URL when blank. */
  eventsUrl: string;
}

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
  layerUrl: '',
  ...provided,
  eventsUrl: provided.eventsUrl?.trim() || DEFAULT_EVENTS_URL,
};
