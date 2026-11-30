import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHAINS, buildSnippets, findMarkets, getSecurity, mergeSecurity, parseHoneypot, parseMarkets, parseSecurity, risk } from '../docs/core.mjs';

const address = '0x' + 'a'.repeat(40);
const other = '0x' + 'b'.repeat(40);
const holder = '0x' + 'c'.repeat(40);
const flags = { is_honeypot: '0', cannot_sell_all: '0', buy_tax: '0', sell_tax: '0' };
const response = (row, key = address) => ({ code: 1, result: { [key]: row } });
const market = (overrides = {}) => ({
  chainId: 'base', baseToken: { symbol: 'ABC', address },
  quoteToken: { symbol: 'USDC', address: other }, dexId: 'uniswap',
  priceUsd: '0.03', volume: { h24: 5000 }, fdv: 8000, liquidity: { usd: 3000 }, ...overrides
});

test('ticker deduplicates contracts by best liquidity', () => {
  const rows = parseMarkets([
    market({ liquidity: { usd: 10 } }), market(),
    market({ chainId: 'ethereum', liquidity: { usd: 9000 }, baseToken: { symbol: 'ABC', address: other } }),
    market({ baseToken: { symbol: 'ABCD', address: other } }),
    market({ chainId: 'solana' })
  ], 'abc');
  assert.deepEqual(rows.map(row => [row.chain, row.liquidity]), [['ethereum', 9000], ['base', 3000]]);
  assert.equal(rows[1].price, 0.03);
  assert.equal(rows[1].volume, 5000);
  assert.equal(rows[1].fdv, 8000);
});

test('contract identity must match the base token and selected chain', () => {
  assert.equal(parseMarkets([market()], other, 'base').length, 0);
  assert.equal(parseMarkets([market()], address, 'ethereum').length, 0);
  assert.equal(parseMarkets([market()], address.toUpperCase(), 'base')[0].address, address);
});

test('invalid optional market values remain unknown while zero remains zero', () => {
  const [row] = parseMarkets([market({ priceUsd: '0', volume: { h24: '' }, fdv: -1 })], address);
  assert.equal(row.price, 0);
  assert.equal(row.volume, null);
  assert.equal(row.fdv, null);
});

test('invalid envelope and missing or mismatched security record stay unknown', () => {
  for (const data of [{}, { code: 0, result: response(flags).result }, response({}), response(flags, other)]) {
    assert.equal(parseSecurity(data, address), null);
  }
});

test('security parser accepts case-insensitive address keys and decimal fractions', () => {
  const parsed = parseSecurity(response({ ...flags, buy_tax: '0.051', is_proxy: '1', owner_change_balance: '1' }, address.toUpperCase()), address);
  assert.deepEqual([parsed.honeypot, parsed.buyTax, parsed.proxy, parsed.balances], [false, 0.051, true, true]);
});

test('holder concentration excludes burn balances and propagates missing values', () => {
  const rows = [{ address: '0x' + '0'.repeat(36) + 'dead', percent: '0.5' }, { address: holder, percent: '0.39', is_locked: 1 }];
  const parsed = holders => parseSecurity(response({ ...flags, holders }), address).concentration;
  assert.equal(parsed(rows), 0.39);
  assert.equal(parsed([...rows, { address: other }]), null);
  assert.equal(parsed([]), null);
});

test('detected honeypot or full-sell restriction overrides missing fields', () => {
  for (const row of [{ is_honeypot: '1' }, { cannot_sell_all: '1' }]) {
    assert.equal(risk(parseSecurity(response(row), address)).score, 100);
  }
});

test('missing or malformed critical values suppress the score', () => {
  for (const value of ['', true, 'unknown', '1.1', '-0.1', 'NaN']) {
    assert.equal(risk(parseSecurity(response({ ...flags, sell_tax: value }), address)).score, null);
  }
  assert.equal(risk(null).score, null);
});

test('score thresholds are deterministic and coverage is explicit', () => {
  const clean = risk(parseSecurity(response(flags), address));
  assert.deepEqual([clean.score, clean.known, clean.tone], [0, 4, 'green']);
  const elevated = risk(parseSecurity(response({ ...flags, buy_tax: '0.05', sell_tax: '0.05' }), address));
  assert.deepEqual([elevated.score, elevated.tone], [25, 'amber']);
  const severe = risk(parseSecurity(response({ ...flags, sell_tax: '0.15', owner_change_balance: '1' }), address));
  assert.deepEqual([severe.score, severe.tone], [55, 'red']);
});

test('provider routing uses network-aware endpoints and rejects HTTP errors', async () => {
  const transport = async url => {
    if (url === 'https://api.dexscreener.com/token-pairs/v1/base/' + address) return new Response(JSON.stringify([market()]));
    if (url === 'https://api.dexscreener.com/latest/dex/search?q=ABC') return new Response(JSON.stringify({ pairs: [market()] }));
    if (url === 'https://api.gopluslabs.io/api/v1/token_security/8453?contract_addresses=' + address) return new Response(JSON.stringify(response(flags)));
    return new Response('', { status: 429 });
  };
  assert.equal((await findMarkets(address, 'base', undefined, transport)).length, 1);
  assert.equal((await findMarkets('ABC', '', undefined, transport)).length, 1);
  assert.equal((await getSecurity('base', address, undefined, transport)).sellTax, 0);
  await assert.rejects(getSecurity('ethereum', address, undefined, transport), /HTTP 429/);
});

test('parseHoneypot normalizes percentage taxes and rejects mismatched contract address', () => {
  const payload = {
    token: { address: address.toUpperCase() },
    simulationSuccess: true,
    honeypotResult: { isHoneypot: false },
    simulationResult: { buyTax: 2.5, sellTax: 6 },
    contractCode: { openSource: true, isProxy: false }
  };
  const parsed = parseHoneypot(payload, address);
  assert.deepEqual([parsed.honeypot, parsed.cannotSell, parsed.buyTax, parsed.sellTax, parsed.openSource, parsed.proxy], [false, false, 0.025, 0.06, true, false]);
  assert.equal(parseHoneypot({ ...payload, token: { address: other } }, address), null);
});

test('getSecurity falls back to Honeypot.is v2 when GoPlus fails or misses core signals', async () => {
  const hpPayload = {
    token: { address },
    simulationSuccess: true,
    honeypotResult: { isHoneypot: false },
    simulationResult: { buyTax: 0, sellTax: 1 },
    contractCode: { openSource: true, isProxy: false }
  };
  const transport429 = async url => {
    if (url.startsWith('https://api.gopluslabs.io/')) return new Response('', { status: 429 });
    if (url === 'https://api.honeypot.is/v2/IsHoneypot?address=' + address + '&chainID=8453') return new Response(JSON.stringify(hpPayload));
    return new Response('', { status: 404 });
  };
  const recovered = await getSecurity('base', address, undefined, transport429);
  assert.deepEqual([recovered.honeypot, recovered.sellTax, recovered.openSource], [false, 0.01, true]);

  const transportPartial = async url => {
    if (url.startsWith('https://api.gopluslabs.io/')) return new Response(JSON.stringify(response({ is_mintable: '1', is_proxy: '1' })));
    if (url.startsWith('https://api.honeypot.is/v2/IsHoneypot')) return new Response(JSON.stringify(hpPayload));
    return new Response('', { status: 404 });
  };
  const merged = await getSecurity('base', address, undefined, transportPartial);
  assert.deepEqual([merged.mintable, merged.proxy, merged.honeypot, merged.sellTax], [true, true, false, 0.01]);
  assert.equal(mergeSecurity(null, merged), merged);
});

test('buildSnippets generates contract-tailored Python, x402 curl and Alert Pass URL', () => {
  const out = buildSnippets('base', address.toUpperCase(), 'AERO');
  assert.match(out.python, /chain="base"/);
  assert.match(out.python, new RegExp(address));
  assert.equal(out.curl, `curl -s "https://cipherhouse-x402-api.pages.dev/v1/pro/tokenguard?chain=base&address=${address}"`);
  assert.equal(out.alertsUrl, `https://cipherhouse-alerts.pages.dev/?chain=base&token=${address}`);
});

test('Avalanche C-Chain (43114) supported in CHAINS, PRESETS, parseMarkets, getSecurity and buildSnippets', async () => {
  const avaxUsdc = '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e';
  const rows = [
    {
      chainId: 'avalanche',
      dexId: 'traderjoe',
      url: 'https://dexscreener.com/avalanche/0xpair',
      baseToken: { address: avaxUsdc, symbol: 'USDC', name: 'USD Coin' },
      quoteToken: { symbol: 'WAVAX' },
      priceUsd: '1.0001',
      liquidity: { usd: 42000000 },
      volume: { h24: 18500000 },
      fdv: 1200000000
    }
  ];
  const parsed = parseMarkets(rows, avaxUsdc, 'avalanche');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].chain, 'avalanche');
  assert.equal(CHAINS[parsed[0].chain].id, 43114);
  assert.equal(CHAINS[parsed[0].chain].name, 'Avalanche C-Chain');

  let calledUrl = '';
  const mockTransport = async (url) => {
    calledUrl = url;
    return new Response(JSON.stringify({
      code: 1,
      result: {
        [avaxUsdc]: {
          is_honeypot: '0',
          cannot_sell_all: '0',
          buy_tax: '0',
          sell_tax: '0',
          is_open_source: '1',
          is_mintable: '0',
          is_proxy: '1'
        }
      }
    }));
  };
  const sec = await getSecurity('avalanche', avaxUsdc, undefined, mockTransport);
  assert.equal(calledUrl, `https://api.gopluslabs.io/api/v1/token_security/43114?contract_addresses=${avaxUsdc}`);
  assert.equal(sec.honeypot, false);
  assert.equal(sec.openSource, true);

  const snip = buildSnippets('avalanche', avaxUsdc.toUpperCase(), 'USDC');
  assert.match(snip.python, /Avalanche C-Chain/);
  assert.match(snip.python, /chain="avalanche"/);
  assert.equal(snip.curl, `curl -s "https://cipherhouse-x402-api.pages.dev/v1/pro/tokenguard?chain=avalanche&address=${avaxUsdc}"`);
});
