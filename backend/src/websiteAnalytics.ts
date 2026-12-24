import { createSign } from 'node:crypto';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';

// GA4 property IDs are numeric, unlike the public measurement IDs.
const properties = [
  { key: 'sruti-website', label: 'Śruti Website', id: '571412269' },
  { key: 'sruti-sadhana', label: 'Śruti Sadhana', id: '571529333' },
  { key: 'raaga-website', label: 'Raaga Sudha Website', id: '571567205' },
  { key: 'raaga-sadhana', label: 'Raaga Sudha Sadhana', id: '571527802' },
] as const;

export const analyticsRanges = ['today', 'week', 'month', 'total'] as const;
export type AnalyticsRange = (typeof analyticsRanges)[number];
const starts: Record<AnalyticsRange, string> = {
  today: 'today',
  week: '6daysAgo',
  month: '29daysAgo',
  total: '2015-08-14',
};
const ssm = new SSMClient({});
let tokenCache: { token: string; expires: number } | undefined;
const reportCache = new Map<AnalyticsRange, { expires: number; report: AnalyticsReport }>();
export interface AnalyticsReport {
  range: AnalyticsRange;
  checkedAt: string;
  properties: Array<{
    key: string;
    label: string;
    views: number | null;
    status: 'ok' | 'unavailable';
  }>;
}
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

async function analyticsToken(): Promise<string> {
  if (tokenCache && tokenCache.expires > Date.now() + 120_000) return tokenCache.token;
  const stage = process.env.SADHANA_ENTITY_STAGE;
  const parameter =
    process.env.GOOGLE_ANALYTICS_CREDENTIAL_PARAMETER ||
    (stage === 'prod' || stage === 'dev' || stage === 'staging'
      ? `/sadhana/${stage}/google/analytics-reader`
      : '');
  if (!parameter) throw new Error('Analytics connection is not configured.');
  const result = await ssm.send(new GetParameterCommand({ Name: parameter, WithDecryption: true }));
  const account = JSON.parse(result.Parameter?.Value || '{}') as {
    type?: string;
    client_email?: string;
    private_key?: string;
  };
  if (account.type !== 'service_account' || !account.client_email || !account.private_key)
    throw new Error('Analytics connection is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const content = [
    encoded({ alg: 'RS256', typ: 'JWT' }),
    encoded({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/analytics.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  ].join('.');
  const signature = createSign('RSA-SHA256').update(content).sign(account.private_key, 'base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${content}.${signature}`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Analytics authentication is unavailable.');
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('Analytics authentication is unavailable.');
  tokenCache = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

export async function getWebsiteAnalytics(range: AnalyticsRange): Promise<AnalyticsReport> {
  if (!analyticsRanges.includes(range)) throw new Error('Invalid analytics range.');
  const cached = reportCache.get(range);
  if (cached && cached.expires > Date.now()) return cached.report;
  const token = await analyticsToken();
  const rows = await Promise.all(
    properties.map(async ({ key, label, id }) => {
      try {
        const response = await fetch(
          `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`,
          {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              dateRanges: [{ startDate: starts[range], endDate: 'today' }],
              metrics: [{ name: 'screenPageViews' }],
            }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok) throw new Error('Report unavailable.');
        const result = (await response.json()) as {
          rows?: Array<{ metricValues?: Array<{ value?: string }> }>;
        };
        const raw = result.rows?.[0]?.metricValues?.[0]?.value;
        const views = raw === undefined ? 0 : Number(raw);
        if (!Number.isSafeInteger(views) || views < 0) throw new Error('Invalid report.');
        return { key, label, views, status: 'ok' as const };
      } catch {
        return { key, label, views: null, status: 'unavailable' as const };
      }
    }),
  );
  const report: AnalyticsReport = { range, checkedAt: new Date().toISOString(), properties: rows };
  // Avoid caching transient errors for a full minute.
  if (rows.every((row) => row.status === 'ok'))
    reportCache.set(range, { expires: Date.now() + 60_000, report });
  return report;
}
