import { ImageResponse } from '@vercel/og';
import { buildOgText } from '../src/server/ogText';
import { createReportStore, isValidReportId, toPublicReport } from '../src/server/report';
import { createServerStoreFromEnv } from '../src/server/store';
import type { PublicReport } from '../src/engine/reportTypes';

/**
 * Dynamic Open Graph image (Day 5): GET /api/og?id=<reportId>
 *
 * Renders a 1200x630 PNG card — TokenTrim branding, current ->
 * optimised, monthly + annual saving — from the public report only
 * (toPublicReport; lead data can never reach the card). All text and
 * number formatting lives in src/server/ogText.ts and is unit-tested;
 * this file only lays it out.
 *
 * Honest limits: @vercel/og renders on Vercel's edge runtime, so the
 * pixels are only verifiable after the Day 5 deploy (locally we can
 * type-check and unit-test the text, not render). With the in-memory
 * storage fallback the edge instance cannot see reports saved by the
 * Node functions, so local cards fall back to the generic card —
 * production uses Upstash, which the edge reads over REST.
 */

export const config = { runtime: 'edge' };

async function loadReport(id: string | null): Promise<PublicReport | null> {
  if (!isValidReportId(id)) return null;
  try {
    const store = createServerStoreFromEnv(process.env);
    const stored = await createReportStore(store).get(id);
    return stored ? toPublicReport(stored) : null;
  } catch {
    // A storage hiccup must never break the card: generic fallback.
    return null;
  }
}

export default async function handler(request: Request): Promise<ImageResponse> {
  const id = new URL(request.url).searchParams.get('id');
  const text = buildOgText(await loadReport(id));

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          backgroundColor: '#0f2e2b',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              fontSize: '30px',
              fontWeight: 700,
              letterSpacing: '4px',
              textTransform: 'uppercase',
              color: '#7fe3c3',
            }}
          >
            {text.brand}
          </div>
          <div style={{ display: 'flex', fontSize: '84px', fontWeight: 800, marginTop: '36px', lineHeight: 1.05 }}>
            {text.headline}
          </div>
          <div style={{ display: 'flex', fontSize: '40px', marginTop: '28px', color: '#d7f5ea' }}>
            {text.subline}
          </div>
          {text.annualLine ? (
            <div style={{ display: 'flex', fontSize: '36px', marginTop: '16px', color: '#7fe3c3', fontWeight: 700 }}>
              {text.annualLine}
            </div>
          ) : null}
        </div>
        <div style={{ display: 'flex', fontSize: '26px', color: '#a9cbc2' }}>{text.footer}</div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
