import { httpError, isSuperAdmin } from '../model.ts';
import { incrementPortalUsage, portalAcademies, readPortalUsage } from '../portalUsage.ts';
import { analyticsRanges } from '../websiteAnalytics.ts';
import type { AnalyticsRange } from '../websiteAnalytics.ts';
import type { PortalAcademy } from '../portalUsage.ts';
import { json, readJSON } from './http.ts';
import type { DomainRoute } from './http.ts';

// Called only after the JWT authorizer and the authenticated-subject check.
export function makePortalUsageRoutes(
  increment = incrementPortalUsage,
  read = readPortalUsage,
): DomainRoute {
  return async ({ parts, method, event, claims, query }) => {
    if (parts.join('/') === 'website-analytics/portal-usage') {
      if (!isSuperAdmin(claims)) throw httpError(403, 'Super administrator access required.');
      if (method !== 'GET') return json(405, { error: 'Only count reads are supported.' });
      const range = (query.range || 'total') as AnalyticsRange;
      if (!analyticsRanges.includes(range)) throw httpError(400, 'Invalid analytics date range.');
      const counts = await Promise.all(
        portalAcademies.map(async (academy) => ({
          academy,
          views: await read(academy, range),
        })),
      );
      return json(200, { range, checkedAt: new Date().toISOString(), counts });
    }
    if (parts.join('/') !== 'me/usage-count') return undefined;
    if (!claims.sub) throw httpError(401, 'Authentication required.');
    if (method !== 'POST') return json(405, { error: 'Only count submissions are supported.' });
    const raw = event.body || '{}';
    const body = readJSON(
      event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw,
    );
    if (!body || Object.keys(body).length !== 1 || !portalAcademies.includes(body.academy))
      throw httpError(400, 'Invalid portal usage count.');
    await increment(body.academy as PortalAcademy);
    return json(200, { ok: true });
  };
}
export const portalUsageRoutes = makePortalUsageRoutes();
