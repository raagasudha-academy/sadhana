import { isSuperAdmin, httpError } from '../model.ts';
import { analyticsRanges, getWebsiteAnalytics } from '../websiteAnalytics.ts';
import type { AnalyticsRange } from '../websiteAnalytics.ts';
import { json } from './http.ts';
import type { DomainRoute } from './http.ts';

export function makeWebsiteAnalyticsRoutes(
  load: typeof getWebsiteAnalytics = getWebsiteAnalytics,
): DomainRoute {
  return async ({ parts, method, query, claims }) => {
    if (parts[0] !== 'website-analytics') return undefined;
    if (!isSuperAdmin(claims)) throw httpError(403, 'Super administrator access required.');
    if (method !== 'GET' || parts.length !== 1)
      return json(405, { error: 'Only analytics report reads are supported.' });
    const range = (query.range || 'total') as AnalyticsRange;
    if (!analyticsRanges.includes(range)) throw httpError(400, 'Invalid analytics date range.');
    try {
      return json(200, await load(range));
    } catch {
      return json(503, { error: 'Google Analytics is unavailable or has not been configured.' });
    }
  };
}
export const websiteAnalyticsRoutes = makeWebsiteAnalyticsRoutes();
