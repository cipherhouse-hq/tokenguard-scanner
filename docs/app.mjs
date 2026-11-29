import { ADDRESS, CHAINS, PRESETS, buildSnippets, findMarkets, getSecurity, risk } from './core.mjs';

const byId = id => document.getElementById(id);
const queryInput = byId('query');
const chainInput = byId('chain');
const status = byId('status');
const report = byId('report');
const candidatesNode = byId('candidates');
const money = Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const smallMoney = Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 5 });
const usd = (value, formatter = money) => value == null ? '—' : formatter.format(value);
let active;

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function startScan() {
  active?.abort();
  active = new AbortController();
  candidatesNode.hidden = true;
  candidatesNode.replaceChildren();
  report.hidden = true;
  return active.signal;
}

function render(selection, market, security, providerMessage, { updateHistory = true } = {}) {
  const result = risk(security);
  const network = CHAINS[selection.chain].name;
  const name = market?.symbol || 'Token contract';
  const score = result.score == null ? '—' : result.score + '/100';
  byId('token').textContent = name + ' · ' + network;
  byId('address').textContent = selection.address;
  byId('timestamp').textContent = 'Fetched ' + new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  byId('score').className = 'score ' + result.tone;
  byId('score-value').textContent = score;
  byId('score-label').textContent = result.label;
  byId('coverage').textContent = result.known + ' / ' + result.flags.length + ' signals available';

  const labels = [
    ['Price', usd(market?.price, smallMoney)], ['24h volume', usd(market?.volume)],
    ['Liquidity', usd(market?.liquidity)], ['FDV', usd(market?.fdv)],
    ['DEX / quote', market?.dex && market.quote ? market.dex + ' / ' + market.quote : '—']
  ];
  byId('market').replaceChildren(...labels.map(([label, value]) => {
    const metric = element('div', '', 'metric');
    metric.append(element('span', label, 'meta'), element('strong', value));
    return metric;
  }));
  byId('flags').replaceChildren(...result.flags.map(({ label, value, tone }) => {
    const row = element('li', '');
    row.append(element('span', label), element('strong', value, tone));
    return row;
  }));

  const dex = byId('dex-link');
  dex.hidden = !/^0x(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(market?.pairAddress ?? '');
  if (!dex.hidden) dex.href = 'https://dexscreener.com/' + selection.chain + '/' + market.pairAddress;

  const url = new URL('./', location.href);
  url.searchParams.set('chain', selection.chain);
  url.searchParams.set('address', selection.address);
  if (updateHistory) history.replaceState(null, '', url);
  const riskText = result.score == null ? 'score unavailable' : 'risk ' + score;
  const ticker = /^[A-Za-z0-9._-]{1,15}$/.test(market?.symbol ?? '') ? market.symbol : 'Token';
  const shareText = 'TokenGuard | ' + ticker + ' on ' + network + ' | ' + riskText +
    ' | Price ' + usd(market?.price, smallMoney) + ' | 24h volume ' + usd(market?.volume) +
    ' | Liquidity ' + usd(market?.liquidity);
  const share = new URL('https://x.com/intent/tweet');
  share.searchParams.set('text', shareText);
  share.searchParams.set('via', 'cipher__house');
  share.searchParams.set('url', url.href);
  byId('share').href = share.href;

  const snippets = buildSnippets(selection.chain, selection.address, ticker);
  byId('automate-title').textContent = 'Automate pre-trade guard for ' + ticker + ' (' + network + ')';
  byId('snippet-py').textContent = snippets.python;
  byId('snippet-curl').textContent = snippets.curl;
  byId('alerts-cta').href = snippets.alertsUrl;
  byId('alerts-card-cta').href = snippets.alertsUrl;
  byId('copy-py-status').textContent = '';
  byId('copy-curl-status').textContent = '';

  status.textContent = providerMessage || (result.score == null ? 'Scan complete with incomplete contract signals.' : 'Scan complete.');
  report.hidden = false;
}

async function inspect(selection, marketPromise, signal, options = {}) {
  status.textContent = 'Checking ' + CHAINS[selection.chain].name + ' contract signals…';
  const [market, security] = await Promise.allSettled([
    marketPromise,
    getSecurity(selection.chain, selection.address, signal)
  ]);
  if (signal.aborted) return;
  const messages = [];
  if (market.status === 'rejected') messages.push('DEX Screener unavailable.');
  else if (!market.value) messages.push('No matching base-token DEX pair was returned.');
  if (security.status === 'rejected') messages.push('Security providers unavailable. Retry to refresh contract data.');
  else if (!security.value) messages.push('No contract security record was returned.');
  render(selection, market.value, security.value, messages.join(' '), options);
}

async function scan(query, chain, options = {}) {
  const signal = startScan();
  if (!ADDRESS.test(query) && (query.toLowerCase().startsWith('0x') || !/^[\p{L}\p{N}.$_-]{1,32}$/u.test(query))) {
    status.textContent = 'Enter an EVM address (0x plus 40 hex characters) or an exact ticker.';
    return;
  }
  if (chain && ADDRESS.test(query)) {
    const selection = { chain, address: query.toLowerCase() };
    await inspect(selection, findMarkets(query, chain, signal).then(rows => rows[0]), signal, options);
    return;
  }

  status.textContent = 'Looking up DEX pairs…';
  try {
    const candidates = await findMarkets(query, chain, signal);
    if (signal.aborted) return;
    if (candidates.length === 0) {
      status.textContent = 'No exact base-token match. Try a contract address with its network.';
      return;
    }
    if (candidates.length === 1) {
      await inspect(candidates[0], candidates[0], signal, options);
      return;
    }
    status.textContent = 'Multiple matches. Verify the network and address before selecting a contract.';
    candidatesNode.replaceChildren(...candidates.map(candidate => {
      const button = element('button', candidate.symbol + ' · ' + CHAINS[candidate.chain].name +
        ' · ' + candidate.address + ' · Liquidity ' + usd(candidate.liquidity), 'candidate');
      button.type = 'button';
      button.addEventListener('click', () => {
        queryInput.value = candidate.address;
        chainInput.value = candidate.chain;
        inspect(candidate, candidate, startScan(), { updateHistory: true });
      });
      return button;
    }));
    candidatesNode.hidden = false;
  } catch {
    if (!signal.aborted) status.textContent = 'DEX Screener lookup failed. Try again or scan by address and network.';
  }
}

byId('search').addEventListener('submit', event => {
  event.preventDefault();
  scan(queryInput.value.trim(), chainInput.value);
});
for (const [label, chain, address] of PRESETS) {
  const button = element('button', label);
  button.type = 'button';
  button.addEventListener('click', () => {
    queryInput.value = address;
    chainInput.value = chain;
    scan(address, chain);
  });
  byId('presets').append(button);
}
async function copyText(text, statusNode, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    statusNode.textContent = okMessage;
  } catch {
    statusNode.textContent = 'Clipboard unavailable. Select the text to copy it manually.';
  }
}

byId('copy').addEventListener('click', () => {
  copyText(byId('recipient').textContent, byId('copy-status'), 'Receiving address copied.');
});
byId('copy-py').addEventListener('click', () => {
  copyText(byId('snippet-py').textContent, byId('copy-py-status'), 'Python guard snippet copied.');
});
byId('copy-curl').addEventListener('click', () => {
  copyText(byId('snippet-curl').textContent, byId('copy-curl-status'), 'x402 curl command copied.');
});

const params = new URLSearchParams(location.search);
const initialChain = params.get('chain');
const initialAddress = params.get('address');
if (Object.hasOwn(CHAINS, initialChain) && ADDRESS.test(initialAddress ?? '')) {
  queryInput.value = initialAddress;
  chainInput.value = initialChain;
  scan(initialAddress, initialChain, { updateHistory: true });
} else {
  const [, defaultChain, defaultAddress] = PRESETS[2];
  scan(defaultAddress, defaultChain, { updateHistory: false });
}
