import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { parseTcmb, rateOn, syncRates, tcmbUrl, type FxFetcher } from '../src/fx.js';

const xml = (date: string, usd: number, eur: number) => {
  const [y, m, d] = date.split('-');
  return `<?xml version="1.0" encoding="UTF-8"?><Tarih_Date Tarih="${d}.${m}.${y}" Date="${m}/${d}/${y}" Bulten_No="2026/1">
  <Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><Unit>1</Unit><Isim>ABD DOLARI</Isim><ForexBuying>${usd}</ForexBuying><ForexSelling>${usd + 0.1}</ForexSelling></Currency>
  <Currency CrossOrder="9" Kod="EUR" CurrencyCode="EUR"><Unit>1</Unit><Isim>EURO</Isim><ForexBuying>${eur}</ForexBuying><ForexSelling>${eur + 0.1}</ForexSelling></Currency>
  <Currency CrossOrder="12" Kod="JPY" CurrencyCode="JPY"><Unit>100</Unit><Isim>JAPON YENİ</Isim><ForexBuying>28.5</ForexBuying><ForexSelling>28.7</ForexSelling></Currency>
  </Tarih_Date>`;
};

describe('TCMB kurları', () => {
  it('XML okunur (birim, alış / satış)', () => {
    const d = parseTcmb(xml('2026-12-11', 42.5, 49.25))!;
    expect(d.date).toBe('2026-12-11');
    expect(d.rates.find((r) => r.currency === 'JPY')).toMatchObject({ unit: 100, buying: 28.5 });
    expect(tcmbUrl('2026-12-11')).toBe('https://www.tcmb.gov.tr/kurlar/202612/11122026.xml');
  });

  it('senkron: bugün + eksik iş günleri, hafta sonu önceki iş günü; ayarlar ekranı API', async () => {
    const db = await openDb();
    const days: Record<string, [number, number]> = { '2026-12-10': [42.4, 49.1], '2026-12-11': [42.5, 49.25] };
    const seen: string[] = [];
    const fetcher: FxFetcher = async (url) => {
      seen.push(url);
      if (url.endsWith('today.xml')) return { status: 200, text: xml('2026-12-11', 42.5, 49.25) };
      const m = /(\d{2})(\d{2})(\d{4})\.xml$/.exec(url)!;
      const d = `${m[3]}-${m[2]}-${m[1]}`;
      return days[d] ? { status: 200, text: xml(d, ...days[d]) } : { status: 404, text: '' };
    };
    const r = await syncRates(db, fetcher, { today: '2026-12-12', maxFetch: 40 });
    expect(r.stored).toBeGreaterThanOrEqual(2);
    expect(seen.some((u) => u.includes('12122026'))).toBe(false); // cumartesi istenmez
    expect(await rateOn(db, 'USD', '2026-12-13')).toEqual({ rate: 42.5, date: '2026-12-11' }); // pazar → cuma
    expect(await rateOn(db, 'EUR', '2026-12-10')).toEqual({ rate: 49.1, date: '2026-12-10' });
    expect(await rateOn(db, 'TRY', '2026-12-10')).toMatchObject({ rate: 1 });

    const app = buildApp({ db, sessionSecret: 'x'.repeat(32), fxFetcher: fetcher });
    const { ensureAdmin } = await import('../src/auth.js');
    await ensureAdmin(db, 'a@b.c', 'sifre1234');
    const login = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'a@b.c', password: 'sifre1234' } });
    const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const fx = (await app.inject({ method: 'GET', url: '/api/fx', headers: { cookie } })).json();
    expect(fx.currencies.map((c: any) => c.code)).toEqual(['TRY', 'USD', 'EUR']);
    expect(fx.currencies[1]).toMatchObject({ buying: 42.5, date: '2026-12-11', prevBuying: 42.4 });
    const put = await app.inject({ method: 'PUT', url: '/api/fx/currencies', headers: { cookie }, payload: { codes: ['USD', 'EUR', 'GBP', 'XXX'] } });
    expect(put.json().currencies).toEqual(['TRY', 'USD', 'EUR', 'GBP']);
    await app.close();
  });
});
