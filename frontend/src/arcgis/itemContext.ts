import {
  fitBundle, gatherArcgisItem, isAllowedArcgisApiUrl, isArcgisOnlineRef, isPublicSharingItemUrl,
  resolveArcgisRef, thumbnailUrlFor, type ArcgisBundle, type FetchJson,
} from '@shared/arcgisItem';

export interface ArcgisPrep {
  itemId: string;
  /** ArcGIS item type, e.g. "Dashboard" (ranks past corrections). */
  itemType: string | null;
  /** Gathered in the browser because the item is not public; posted to /api/extract. */
  bundle: ArcgisBundle | null;
  thumbnailUrl: string | null;
  /** The thumbnail needs the user's token. */
  thumbnailNeedsToken: boolean;
}

/** A URL the browser may read: with a token, ArcGIS Online sharing only; anonymously, any portal's public item URLs. */
function mayFetch(target: string, token?: string): boolean {
  return isAllowedArcgisApiUrl(target) || (!token && isPublicSharingItemUrl(target));
}

/**
 * Read ArcGIS requests from the browser. The token is sent only to https *.arcgis.com sharing
 * URLs, as a header so it never lands in a URL, and never to our own API or an Enterprise portal.
 */
function arcgisFetch(token?: string): FetchJson {
  return async (target) => {
    if (!mayFetch(target, token)) throw new Error('not an ArcGIS sharing URL');
    const res = await fetch(target, {
      headers: token ? { 'X-Esri-Authorization': `Bearer ${token}` } : undefined,
      credentials: 'omit',
    });
    if (!res.ok) throw new Error(`arcgis ${res.status}`);
    return res.json();
  };
}

/**
 * For ArcGIS item and app URLs, probe the item anonymously. Public items are left to the API
 * (which reads them itself); for non-public ArcGIS Online items, gather the item context here with
 * the signed-in user's token (never for Enterprise portals, which the token does not belong to).
 * Returns null for other URLs or when the item can't be read.
 */
export async function prepareArcgis(url: string, token?: string): Promise<ArcgisPrep | null> {
  const ref = resolveArcgisRef(url);
  if (!ref) return null;
  try {
    const item = await arcgisFetch()(`${ref.sharingUrl}/content/items/${ref.itemId}?f=json`);
    if (!item?.error) {
      return {
        itemId: ref.itemId,
        itemType: typeof item?.type === 'string' ? item.type : null,
        bundle: null,
        thumbnailUrl: thumbnailUrlFor({ ...ref, thumbnail: item?.thumbnail ?? null }),
        thumbnailNeedsToken: false,
      };
    }
    if (!token || !isArcgisOnlineRef(ref)) return null;
    if (![401, 403, 498, 499].includes(item.error.code) || /^SB_/.test(String(item.error.messageCode ?? ''))) return null;
    const result = await gatherArcgisItem(ref, arcgisFetch(token));
    if (result.status !== 'ok') return null;
    return {
      itemId: ref.itemId,
      itemType: result.bundle.type ?? null,
      bundle: fitBundle(result.bundle),
      thumbnailUrl: thumbnailUrlFor(result.bundle),
      thumbnailNeedsToken: true,
    };
  } catch {
    return null;
  }
}

/** Download an item thumbnail; null on any failure so the caller can fall back to a screenshot. */
export async function fetchItemThumbnail(
  thumbnailUrl: string,
  token?: string,
): Promise<{ blob: Blob; filename: string } | null> {
  if (!mayFetch(thumbnailUrl, token)) return null;
  try {
    const res = await fetch(thumbnailUrl, {
      headers: token ? { 'X-Esri-Authorization': `Bearer ${token}` } : undefined,
      credentials: 'omit',
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) return null;
    const blob = await res.blob();
    if (blob.size < 200) return null;
    const ext = type.includes('png') ? 'png' : type.includes('gif') ? 'gif' : type.includes('webp') ? 'webp' : 'jpg';
    return { blob, filename: `thumbnail.${ext}` };
  } catch {
    return null;
  }
}
