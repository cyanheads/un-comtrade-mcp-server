/**
 * @fileoverview Metadata classification defaults and release date mapping regressions.
 * @module tests/services/comtrade-meta-service.test
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComtradeMetaService } from '@/services/comtrade-meta/comtrade-meta-service.js';
import { initComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-meta');
const readFixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

const config = {} as ConstructorParameters<typeof ComtradeMetaService>[0];
const storage = {} as ConstructorParameters<typeof ComtradeMetaService>[1];
beforeEach(() => {
  initComtradeReferenceService(config, storage);
});
afterEach(() => vi.unstubAllGlobals());
it('requests all four SITC revisions without reporter filters and never serves a partial union', async () => {
  const urls: URL[] = [];
  let malformed = false;
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    urls.push(url);
    const classificationCode = url.pathname.split('/').at(-1);
    if (malformed && classificationCode === 'S3') return Response.json({ data: null });
    return Response.json({ data: [{ classificationCode, period: 2006, reporterCode: 368 }] });
  });
  const svc = new ComtradeMetaService(config, storage);
  const params = { classificationCode: 'SS', period: ['1985', '2006', '1985'] };
  const rows = await svc.getDataAvailability(params);
  expect(rows.map((r) => r.classificationCode)).toEqual(['S1', 'S2', 'S3', 'S4']);
  expect(urls.map((url) => url.searchParams.get('period'))).toEqual(Array(4).fill('1985,2006'));
  malformed = true;
  await expect(svc.getDataAvailability({ classificationCode: 'SS' })).rejects.toMatchObject({
    data: { reason: 'invalid_upstream_response' },
  });
});
it('keeps sparse explicit SITC edition responses and does not split SS metadata reads', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ data: [{ reporterCode: 842, period: 1985 }] }));
  vi.stubGlobal('fetch', fetchMock);
  const svc = new ComtradeMetaService(config, storage);
  expect(await svc.getDataAvailability({ classificationCode: 'S1' })).toMatchObject([
    { classificationCode: 'S1', reporterCode: 842 },
  ]);
  expect(await svc.getMetadata({ classificationCode: 'SS' })).toMatchObject([
    { reporterCode: 842, period: '1985' },
  ]);
  expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/public/v1/getDA/C/A/S1',
    '/public/v1/getMetadata/C/A/SS',
  ]);
});
it('does not assign unidentified metadata to World or infer SITC from a mixed response', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ data: [{ period: 2022 }] }));
  const service = new ComtradeMetaService(config, storage);
  const [entry] = await service.getMetadata({ reporterCode: [0, 276] });
  expect(entry).not.toHaveProperty('reporterCode');
  await expect(
    service.getDataAvailability({ classificationCode: 'SS', reporterCode: 276 }),
  ).rejects.toMatchObject({
    data: { reason: 'invalid_upstream_response' },
  });
});

it('characterizes explicit classification forwarding and sparse metadata', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ data: [{ period: 2022 }] }));
  vi.stubGlobal('fetch', fetchMock);
  const service = new ComtradeMetaService(config, storage);
  const selection = {
    typeCode: 'S',
    classificationCode: 'EB02',
  } as const;
  await expect(service.getDataAvailability(selection)).rejects.toMatchObject({
    data: { reason: 'invalid_upstream_response' },
  });
  const rows = await service.getDataAvailability({ ...selection, reporterCode: 276 });
  expect(String(fetchMock.mock.calls[0]![0])).toContain('/S/A/EB02');
  expect(rows[0]).toMatchObject({
    reporterCode: 276,
    period: '2022',
    classificationCode: 'EB02',
    typeCode: 'S',
  });
});
it.each([
  ['C', undefined, 'HS'],
  ['C', '', 'HS'],
  ['S', undefined, 'EB'],
  ['S', '', 'EB'],
  ['S', '  ', 'EB'],
] as const)('defaults %s/%s to %s', async (typeCode, classificationCode, expected) => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [] }));
  vi.stubGlobal('fetch', fetchMock);
  await new ComtradeMetaService(config, storage).getDataAvailability({
    typeCode,
    ...(classificationCode !== undefined && { classificationCode }),
  });
  expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(
    `/public/v1/getDA/${typeCode}/A/${expected}`,
  );
});
it('preserves independent release dates and omits absent dates', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [
          { firstReleased: '2023-03-09T19:23:39.45', lastReleased: '2024-04-01' },
          { firstReleased: '2023-03-09' },
          { lastReleased: '2024-04-01' },
          {},
        ],
      }),
    ),
  );
  const rows = await new ComtradeMetaService(config, storage).getDataAvailability({
    reporterCode: 276,
    period: '2022',
  });
  expect(rows.every((row) => row.reporterCode === 276 && row.period === '2022')).toBe(true);
  expect(rows[0]).toMatchObject({
    firstReleased: '2023-03-09T19:23:39.45',
    lastReleased: '2024-04-01',
  });
  expect(rows[1]).not.toHaveProperty('lastReleased');
  expect(rows[1]?.firstReleased).toBe('2023-03-09');
  expect(rows[2]).not.toHaveProperty('firstReleased');
  expect(rows[2]?.lastReleased).toBe('2024-04-01');
  expect(rows[3]).not.toHaveProperty('firstReleased');
  expect(rows[3]).not.toHaveProperty('lastReleased');
  expect(rows[0]).not.toHaveProperty('publicationDate');
});

it('renders upstream validation detail without retaining the raw response', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      {
        message: 'For annual frequency, all periods must be in YYYY format.',
        debug: 'subscription-key=private-value',
      },
      { status: 400 },
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  const request = new ComtradeMetaService(config, storage).getDataAvailability({
    period: '202503',
  });
  await expect(request).rejects.toMatchObject({
    data: {
      reason: 'upstream_validation',
      upstreamDetail: 'For annual frequency, all periods must be in YYYY format.',
    },
    message: expect.stringContaining('YYYY format'),
  });
  await request.catch((error: unknown) => {
    expect(JSON.stringify(error)).not.toContain('private-value');
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([{ message: 'not a data envelope' }, { data: [{ totalRecords: 'invalid' }] }])(
  'rejects malformed metadata instead of claiming empty availability',
  async (body) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new ComtradeMetaService(config, storage).getDataAvailability({}),
    ).rejects.toMatchObject({ data: { reason: 'invalid_upstream_response' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

it('deduplicates multi-reporter getDA requests and preserves 17-digit datasetCode precision as strings', async () => {
  const precisionJson =
    '{"count":2,"data":[{"datasetCode":20152202301202101,"reporterCode":152,"reporterDesc":"Chile","period":2023,"typeCode":"C","freqCode":"A","classificationCode":"H6"},{"datasetCode":20152202301202102,"reporterCode":32,"reporterDesc":"Argentina","period":2023,"typeCode":"C","freqCode":"A","classificationCode":"H6"}]}';
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(precisionJson, { headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetchMock);

  const rows = await new ComtradeMetaService(config, storage).getDataAvailability({
    reporterCode: [152, 32, 152, 156, 704],
    period: '2025',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/public/v1/getDA/C/A/HS');
  expect(url.searchParams.get('reporterCode')).toBe('152,32,156,704');
  expect(url.searchParams.get('period')).toBe('2025');
  expect(rows.map((r) => r.datasetCode)).toEqual(['20152202301202101', '20152202301202102']);
});

it('fails fast with retry_deadline_exceeded before sending any request when deadlineAt has elapsed, while caller cancellation wins', async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
  const svc = new ComtradeMetaService(config, storage);

  await expect(
    svc.getDataAvailability({ reporterCode: 152 }, undefined, Date.now()),
  ).rejects.toMatchObject({
    code: JsonRpcErrorCode.Timeout,
    data: { reason: 'retry_deadline_exceeded' },
  });
  expect(fetchMock).not.toHaveBeenCalled();

  const controller = new AbortController();
  const abortReason = new DOMException('Caller cancelled', 'AbortError');
  controller.abort(abortReason);
  await expect(
    svc.getDataAvailability({ reporterCode: 152 }, controller.signal, Date.now() - 100),
  ).rejects.toBe(abortReason);
  expect(fetchMock).not.toHaveBeenCalled();

  await expect(
    svc.getMetadata({ classificationCode: 'HS' }, undefined, Date.now()),
  ).rejects.toMatchObject({
    code: JsonRpcErrorCode.Timeout,
    data: { reason: 'retry_deadline_exceeded' },
  });
  await expect(
    svc.getMetadata({ classificationCode: 'HS' }, controller.signal, Date.now() - 100),
  ).rejects.toBe(abortReason);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('parses getMetadata fixtures with 17-digit datasetCode, full publicationDate sorting, trimming, and N/A omission', async () => {
  const fixtureText = readFixture('getMetadata-C-A-HS-152-156-2019-2023.json');
  // Reverse notes in Chile 2020 to verify sorting uses full publicationDate, not input order or publicationDateShort.
  const raw = JSON.parse(fixtureText) as {
    data: Array<{ reporterCode: number; period: number; notes: unknown[] }>;
  };
  const chile2020 = raw.data.find((d) => d.reporterCode === 152 && d.period === 2020);
  chile2020?.notes.reverse();
  const shuffledText = JSON.stringify(raw).replaceAll(
    '"datasetCode":20152202001182100',
    '"datasetCode":20152202001182101',
  );

  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(shuffledText, { headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetchMock);

  const entries = await new ComtradeMetaService(config, storage).getMetadata({
    typeCode: 'C',
    freqCode: 'A',
    classificationCode: 'HS',
    reporterCode: [152, 156, 152],
    period: ['2019', '2020', '2020'],
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/public/v1/getMetadata/C/A/HS');
  expect(url.searchParams.get('reporterCode')).toBe('152,156');
  expect(url.searchParams.get('period')).toBe('2019,2020');

  const ch2020 = entries.find((e) => e.reporterCode === 152 && e.period === '2020');
  expect(ch2020?.datasetCode).toBe('20152202001182101');
  expect(ch2020?.reportingBasis).toMatchObject({
    tradeSystem: 'General',
    importValuation: 'CIF',
    exportValuation: 'CIF/FOB',
    importPartnerAttribution: 'Consignment',
    exportPartnerAttribution: 'Last Known Destination',
  });
  expect(ch2020?.reportingBasis?.publications).toHaveLength(3);
  expect(ch2020?.reportingBasis?.publications?.[0]?.date).toBe('2022-09-09');
  expect(ch2020?.reportingBasis?.publications?.[2]?.date).toBe('2026-04-15');
  expect(ch2020?.reportingBasis?.publications?.[2]?.note).toContain('Specific revision:');
});

it('trims trailing whitespace, omits N/A and blank values, keeps optional publication notes, and omits all-empty reportingBasis', async () => {
  const payload = JSON.stringify({
    count: 3,
    data: [
      {
        reporterCode: 826,
        period: 2023,
        datasetCode: 20826202301202100,
        notes: [
          {
            tradeSystem: ' General ',
            importValuation: 'CIF',
            exportValuation: 'FOB',
            importPartnerCountry: 'Origin/Consignment for Intra EU ',
            exportPartnerCountry: 'Last Known Destination ',
            publicationNote: 'N/A',
            publicationDate: '2024-08-24T18:22:27.3093245',
            publicationDateShort: '2024-08-24',
          },
        ],
      },
      {
        reporterCode: 100,
        period: 2023,
        datasetCode: 20100202301202100,
        notes: [
          {
            tradeSystem: 'N/A',
            importValuation: '  ',
            exportValuation: 'N/A',
            importPartnerCountry: '',
            exportPartnerCountry: 'N/A',
            publicationNote: 'N/A',
            publicationDate: '',
            publicationDateShort: '',
          },
        ],
      },
      {
        reporterCode: 101,
        period: 2023,
        datasetCode: 20101202301202100,
        notes: [],
      },
    ],
  });
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(payload, { headers: { 'content-type': 'application/json' } }),
      ),
  );

  const entries = await new ComtradeMetaService(config, storage).getMetadata({
    classificationCode: 'HS',
  });
  expect(entries[0]?.reportingBasis).toEqual({
    tradeSystem: 'General',
    importValuation: 'CIF',
    exportValuation: 'FOB',
    importPartnerAttribution: 'Origin/Consignment for Intra EU',
    exportPartnerAttribution: 'Last Known Destination',
    publications: [{ date: '2024-08-24' }],
  });
  expect(entries[0]?.reportingBasis?.publications?.[0]).not.toHaveProperty('note');
  expect(entries[1]?.reportingBasis).toBeUndefined();
  expect(entries[2]?.reportingBasis).toBeUndefined();
});

it('rejects malformed getMetadata responses with invalid_upstream_response without retrying', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ message: 'bad' }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    new ComtradeMetaService(config, storage).getMetadata({ classificationCode: 'HS' }),
  ).rejects.toMatchObject({
    code: JsonRpcErrorCode.SerializationError,
    data: { reason: 'invalid_upstream_response' },
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('batches multi-reporter and multi-period annual and monthly getDA requests into one deduplicated call (#89)', async () => {
  const annualFixture = readFixture('getDA-C-A-HS-156-842-704-2021-2022-2024.json');
  const monthlyFixture = readFixture('getDA-C-M-HS-156-842-202201-202202.json');
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(annualFixture, { headers: { 'content-type': 'application/json' } }),
    )
    .mockResolvedValueOnce(
      new Response(monthlyFixture, { headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetchMock);
  const svc = new ComtradeMetaService(config, storage);

  const annual = await svc.getDataAvailability({
    typeCode: 'C',
    freqCode: 'A',
    classificationCode: 'HS',
    reporterCode: [156, 842, 704, 156],
    period: ['2021', '2022', '2024', '2022'],
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const annualUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
  expect(annualUrl.pathname).toBe('/public/v1/getDA/C/A/HS');
  expect(annualUrl.searchParams.get('reporterCode')).toBe('156,842,704');
  expect(annualUrl.searchParams.get('period')).toBe('2021,2022,2024');
  expect(annual).toHaveLength(8);
  expect(
    annual.find((r) => r.reporterCode === 156 && r.period === '2021')?.classificationCode,
  ).toBe('H5');
  expect(
    annual.find((r) => r.reporterCode === 156 && r.period === '2022')?.classificationCode,
  ).toBe('H6');

  const monthly = await svc.getDataAvailability({
    typeCode: 'C',
    freqCode: 'M',
    classificationCode: 'HS',
    reporterCode: [156, 842],
    period: ['202201', '202202', '202201'],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const monthlyUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
  expect(monthlyUrl.pathname).toBe('/public/v1/getDA/C/M/HS');
  expect(monthlyUrl.searchParams.get('reporterCode')).toBe('156,842');
  expect(monthlyUrl.searchParams.get('period')).toBe('202201,202202');
  expect(monthly).toHaveLength(4);
  expect(monthly.every((r) => r.freqCode === 'M' && r.classificationCode === 'H6')).toBe(true);
});
