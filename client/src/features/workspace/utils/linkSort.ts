import type { LinkItem } from '@/types/workspace';

/**
 * Sort links so favorite (starred) links are always pinned to the top,
 * while preserving relative orderIndex / stt ordering within each group.
 */
export function sortLinksWithFavorites<T extends Pick<LinkItem, 'favorite' | 'stt'>>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const favDiff = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    if (favDiff !== 0) return favDiff;
    const sttA = typeof a.stt === 'number' && Number.isFinite(a.stt) ? a.stt : Number.MAX_SAFE_INTEGER;
    const sttB = typeof b.stt === 'number' && Number.isFinite(b.stt) ? b.stt : Number.MAX_SAFE_INTEGER;
    if (sttA !== sttB) return sttA - sttB;
    return 0;
  });
}
