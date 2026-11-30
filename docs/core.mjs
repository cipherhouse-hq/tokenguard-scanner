export const CHAINS = {
  ethereum: { id: 1, name: 'Ethereum' },
  base: { id: 8453, name: 'Base' },
  avalanche: { id: 43114, name: 'Avalanche C-Chain' },
  arbitrum: { id: 42161, name: 'Arbitrum' },
  bsc: { id: 56, name: 'BNB Chain' },
  polygon: { id: 137, name: 'Polygon' }
};
export const ADDRESS = /^0x[0-9a-f]{40}$/i;
export const PRESETS = [
  ['Base USDC', 'base', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
  ['AVAX USDC', 'avalanche', '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'],
  ['JOE (AVAX)', 'avalanche', '0x6e84a6216ea6dacc71ee8e6b0a5b7322eebc0fdd'],
  ['AERO', 'base', '0x940181a94a35a4569e4529a3cdfb74e38fd98631'],
  ['PEPE', 'ethereum', '0x6982508145454ce325ddbe47a25d4ec3d2311933'],
  ['WBTC', 'ethereum', '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599']
];
const DEX = 'https://api.dexscreener.com';
const SECURITY = 'https://api.gopluslabs.io/api/v1/token_security';
const HONEYPOT = 'https://api.honeypot.is/v2/IsHoneypot';
const HONEYPOT_CHAINS = new Set(['ethereum', 'base', 'bsc']);
export const X402_API_BASE = 'https://cipherhouse-x402-api.pages.dev';
export const ALERTS_PASS_BASE = 'https://cipherhouse-alerts.pages.dev';
export const GUMROAD_KIT_URL = 'https://quietstacklabs.gumroad.com/l/tokenguard-scanner?offer_code=CYBER40';

function number(value, max = Infinity) {
  if (typeof value !== 'number' &&
      (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value))) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? parsed : null;
}

function flag(value) {
  if (value === '1' || value === 1) return true;
  if (value === '0' || value === 0) return false;
  return null;
}

export async function getJson(url, signal, transport = fetch) {
  const response = await transport(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Provider returned HTTP ' + response.status);
  return response.json();
}

export function parseMarkets(rows, query, chain) {
  if (!Array.isArray(rows)) throw new Error('Invalid market response');
  const exactAddress = ADDRESS.test(query);
  const target = query.toLowerCase();
  const markets = new Map();
  for (const row of rows) {
    const base = row?.baseToken;
    if (!Object.hasOwn(CHAINS, row?.chainId) || (chain && row.chainId !== chain) ||
        !ADDRESS.test(base?.address ?? '')) continue;
    const address = base.address.toLowerCase();
    if (exactAddress ? address !== target : base.symbol?.toLowerCase?.() !== target) continue;
    const key = row.chainId + ':' + address;
    const liquidity = number(row.liquidity?.usd);
    if (markets.has(key) && (markets.get(key).liquidity ?? -1) >= (liquidity ?? -1)) continue;
    markets.set(key, {
      chain: row.chainId, address, symbol: String(base.symbol ?? '').slice(0, 32),
      dex: String(row.dexId ?? '').slice(0, 40), quote: String(row.quoteToken?.symbol ?? '').slice(0, 32),
      pairAddress: row.pairAddress, price: number(row.priceUsd), liquidity,
      volume: number(row.volume?.h24), fdv: number(row.fdv)
    });
  }
  return [...markets.values()].sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1));
}

export async function findMarkets(query, chain, signal, transport) {
  const address = ADDRESS.test(query);
  const path = address && chain
    ? '/token-pairs/v1/' + chain + '/' + query
    : '/latest/dex/search?q=' + encodeURIComponent(query);
  const data = await getJson(DEX + path, signal, transport);
  return parseMarkets(address && chain ? data : data?.pairs ?? [], query, chain);
}

export function parseSecurity(payload, address) {
  if (payload?.code !== 1 || !payload.result || typeof payload.result !== 'object') return null;
  const key = Object.keys(payload.result).find(key => key.toLowerCase() === address.toLowerCase());
  const token = payload.result[key];
  if (!token || typeof token !== 'object' || Array.isArray(token) || !Object.keys(token).length) return null;

  // Include contracts and locked balances, but exclude canonical burn addresses.
  const holders = Array.isArray(token.holders) ? token.holders.slice(0, 10) : [];
  const shares = holders.map(holder => {
    const holderAddress = holder?.address;
    if (!ADDRESS.test(holderAddress ?? '')) return null;
    if (/^0x0{36}(0000|dead)$/i.test(holderAddress)) return 0;
    return number(holder.percent, 1);
  });
  const concentration = shares.reduce((total, share) => total + share, 0);

  return {
    honeypot: flag(token.is_honeypot), cannotSell: flag(token.cannot_sell_all),
    buyTax: number(token.buy_tax, 1), sellTax: number(token.sell_tax, 1),
    mintable: flag(token.is_mintable), proxy: flag(token.is_proxy), openSource: flag(token.is_open_source),
    balances: flag(token.owner_change_balance), reclaim: flag(token.can_take_back_ownership),
    blacklist: flag(token.is_blacklisted), pause: flag(token.transfer_pausable),
    taxControl: flag(token.slippage_modifiable),
    concentration: shares.length && shares.every(share => share !== null) && concentration <= 1.000000001
      ? Math.min(concentration, 1) : null
  };
}

export function parseHoneypot(payload, address) {
  if (!payload || typeof payload !== 'object') return null;
  const returned = payload.token?.address;
  if (typeof returned === 'string' && returned.toLowerCase() !== address.toLowerCase()) return null;

  const isHoneypot = typeof payload.honeypotResult?.isHoneypot === 'boolean' ? payload.honeypotResult.isHoneypot : null;
  const simOk = typeof payload.simulationSuccess === 'boolean' ? payload.simulationSuccess : null;
  const buyPct = number(payload.simulationResult?.buyTax, 100);
  const sellPct = number(payload.simulationResult?.sellTax, 100);
  const openSource = typeof payload.contractCode?.openSource === 'boolean' ? payload.contractCode.openSource : null;
  const proxy = typeof payload.contractCode?.isProxy === 'boolean' ? payload.contractCode.isProxy : null;

  const parsed = {
    honeypot: isHoneypot,
    cannotSell: simOk === true ? false : (simOk === false && isHoneypot === true ? true : null),
    buyTax: buyPct == null ? null : Math.min(buyPct / 100, 1),
    sellTax: sellPct == null ? null : Math.min(sellPct / 100, 1),
    mintable: null, proxy, openSource,
    balances: null, reclaim: null, blacklist: null, pause: null, taxControl: null, concentration: null
  };
  return Object.values(parsed).some(value => value !== null) ? parsed : null;
}

export function mergeSecurity(primary, fallback) {
  if (!primary) return fallback ?? null;
  if (!fallback) return primary;
  const merged = { ...primary };
  for (const key of Object.keys(merged)) {
    if (merged[key] == null && fallback[key] != null) merged[key] = fallback[key];
  }
  return merged;
}

function hasCoreSignals(security) {
  return Boolean(security && [security.honeypot, security.buyTax, security.sellTax].every(value => value != null));
}

export async function getSecurity(chain, address, signal, transport) {
  const chainId = CHAINS[chain].id;
  const goPlusUrl = SECURITY + '/' + chainId + '?contract_addresses=' + address;
  let primary = null;
  let primaryError = null;
  try {
    primary = parseSecurity(await getJson(goPlusUrl, signal, transport), address);
  } catch (error) {
    primaryError = error;
  }
  if (hasCoreSignals(primary) || !HONEYPOT_CHAINS.has(chain)) {
    if (primaryError && !primary) throw primaryError;
    return primary;
  }
  try {
    const fallbackUrl = HONEYPOT + '?address=' + address + '&chainID=' + chainId;
    const fallback = parseHoneypot(await getJson(fallbackUrl, signal, transport), address);
    const merged = mergeSecurity(primary, fallback);
    if (merged) return merged;
  } catch {
    // Fallback failure preserves primary result or original GoPlus error.
  }
  if (primaryError && !primary) throw primaryError;
  return primary;
}

export function buildSnippets(chain, address, symbol = 'TOKEN') {
  const safeChain = Object.hasOwn(CHAINS, chain) ? chain : 'base';
  const safeAddress = ADDRESS.test(address ?? '') ? address.toLowerCase() : PRESETS[2][2];
  const safeSymbol = /^[A-Za-z0-9._-]{1,16}$/.test(symbol ?? '') ? symbol : 'TOKEN';
  return {
    python: [
      `# Guard ${safeSymbol} (${CHAINS[safeChain].name}) before signing a swap`,
      `decision = check_swap(`,
      `    Swap(chain="${safeChain}", token_in=USDC, token_out="${safeAddress}"),`,
      `    max_tax_bps=500,  # fails closed on honeypot or >5% tax`,
      `)`,
      `if not decision.allowed: raise SwapBlockedError(decision)`
    ].join('\n'),
    curl: `curl -s "${X402_API_BASE}/v1/pro/tokenguard?chain=${safeChain}&address=${safeAddress}"`,
    alertsUrl: `${ALERTS_PASS_BASE}/?chain=${encodeURIComponent(safeChain)}&token=${encodeURIComponent(safeAddress)}`,
    gumroadUrl: GUMROAD_KIT_URL,
    x402Url: `${X402_API_BASE}/`
  };
}

export function risk(security) {
  const s = security ?? {};
  const percent = value => value == null ? 'Unknown' : (value * 100).toFixed(2) + '%';
  const binary = (label, value, points, high = false) => ({
    label, value: value == null ? 'Unknown' : value ? 'Detected' : 'Clear',
    tone: value == null ? 'unknown' : value ? (high ? 'red' : 'amber') : 'green',
    points: value ? points : 0
  });
  const ratio = (label, value, low, high, moderate, severe) => ({
    label, value: percent(value), tone: value == null ? 'unknown' : value >= high ? 'red' : value >= low ? 'amber' : 'green',
    points: value >= high ? severe : value >= low ? moderate : 0
  });
  const flags = [
    binary('Honeypot', s.honeypot, 100, true),
    binary('Cannot sell full balance', s.cannotSell, 100, true),
    ratio('Buy tax', s.buyTax, 0.05, 0.15, 10, 25),
    ratio('Sell tax', s.sellTax, 0.05, 0.15, 15, 30),
    binary('Closed source', s.openSource == null ? null : !s.openSource, 20, true),
    binary('Mint function', s.mintable, 12),
    binary('Upgradeable proxy', s.proxy, 8),
    binary('Owner can change balances', s.balances, 25, true),
    binary('Ownership can be reclaimed', s.reclaim, 12),
    binary('Blacklist capability', s.blacklist, 12),
    binary('Transfers can be paused', s.pause, 12),
    binary('Tax can be changed', s.taxControl, 15),
    ratio('Top holder concentration', s.concentration, 0.35, 0.60, 8, 15)
  ];
  const decisive = s.honeypot === true || s.cannotSell === true;
  const hasCore = [s.honeypot, s.buyTax, s.sellTax].every(value => value != null);
  const total = Math.min(100, flags.reduce((sum, item) => sum + item.points, 0));
  const score = decisive || hasCore ? total : null;
  return {
    score, flags, known: flags.filter(item => item.tone !== 'unknown').length,
    tone: score == null ? 'unknown' : score >= 50 ? 'red' : score >= 20 ? 'amber' : 'green',
    label: score == null ? 'Insufficient data' : score >= 50 ? 'High risk' : score >= 20 ? 'Elevated risk' : 'Fewer detected flags'
  };
}
