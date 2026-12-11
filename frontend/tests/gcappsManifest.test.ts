import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// GC Apps validates the manifest server-side when main is deployed. The one documented limit we have hit
// is the 200-byte setting/secret description (deploy run 48818818573 failed on it); the other checks
// catch mistakes that would only surface in production.
const manifest = JSON.parse(readFileSync(new URL('../../gcapps.json', import.meta.url), 'utf8')) as {
  entrypoint: string;
  secrets: Array<{ name: string; description?: string; default?: unknown }>;
  settings: Array<{ name: string; description?: string; default?: unknown }>;
};
const server = readFileSync(new URL('../../api/server.ts', import.meta.url), 'utf8');
const entries = [...manifest.secrets, ...manifest.settings];

describe('gcapps.json', () => {
  it.each(entries.map((entry) => [entry.name, entry.description ?? '']))(
    '%s description is at most 200 bytes',
    (_name, description) => {
      expect(Buffer.byteLength(description, 'utf8')).toBeLessThanOrEqual(200);
    },
  );

  it('has unique, upper-snake-case names', () => {
    const names = entries.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });

  it('uses string defaults and keeps secrets without defaults', () => {
    for (const entry of manifest.settings) {
      if (entry.default !== undefined) expect(typeof entry.default).toBe('string');
    }
    for (const secret of manifest.secrets) expect(secret.default).toBeUndefined();
  });

  it('serves every ARCGIS_* setting to the browser config', () => {
    for (const { name } of manifest.settings.filter((entry) => entry.name.startsWith('ARCGIS_'))) {
      expect(server).toContain(`process.env.${name}`);
    }
  });
});
