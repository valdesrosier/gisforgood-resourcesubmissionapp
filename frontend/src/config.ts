interface GCAppsConfiguration {
  arcgisClientId: string;
  portalUrl: string;
  layerUrl: string;
  /** G4G Events hosted table, layer 0 (ADR-0005). Blank until the table exists; DRP submissions are blocked meanwhile. */
  eventsUrl: string;
}

declare global {
  interface Window {
    __GCAPPS_CONFIG__?: GCAppsConfiguration;
  }
}

export const configuration: GCAppsConfiguration = {
  arcgisClientId: '',
  portalUrl: '',
  layerUrl: '',
  eventsUrl: '',
  ...window.__GCAPPS_CONFIG__,
};
