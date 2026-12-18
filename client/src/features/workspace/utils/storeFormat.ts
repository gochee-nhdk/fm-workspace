import type { StoreItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';

/**
 * Formats a store record into a single crisp line ready to paste into Zalo or Email:
 * "[FM01] — 99 Hoàng Hoa Thám, ... — https://maps.google.com/..."
 */
export function formatStoreSummary(item: Pick<StoreItem, 'storeCode' | 'address' | 'googleMaps'>): string {
  const parts: string[] = [];
  const code = item.storeCode?.trim();
  const address = item.address?.trim();
  const maps = sanitizeUrl(item.googleMaps);

  if (code) parts.push(`[${code}]`);
  if (address) parts.push(address);
  if (maps) parts.push(maps);

  return parts.join(' — ');
}
