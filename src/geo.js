// Region eligibility for paid play. NEEDS LEGAL REVIEW before mainnet: the default lists below are a conservative
// starting point, not legal advice. Configure with env:
//   GEO_MODE=off|monitor|enforce   (testnet default monitor = report only; mainnet must be enforce)
//   GEO_LOOKUP=none|ipwho          (free keyless HTTPS IP lookup, used only when no trusted country header is present)
//   GEO_BLOCKED_COUNTRIES=CU,IR,…  GEO_BLOCKED_REGIONS=US-WA,…   (replace the defaults)
//   GEO_FAIL_CLOSED=1              (unknown location = blocked; default on when GEO_MODE=enforce)
//   GEO_COUNTRY_HEADERS=cf-ipcountry,…  (default: none trusted. Set ONLY behind a CDN that overwrites the header, e.g. Cloudflare;
//                                       through the Pinggy tunnel a client could send its own header and dodge the block)
'use strict';
// OFAC-sanctioned / comprehensively embargoed jurisdictions + countries that broadly ban online real-money games or crypto payments.
const DEFAULT_BLOCKED_COUNTRIES = ['CU', 'IR', 'KP', 'SY', 'RU', 'BY', 'MM', 'VE', 'AF', 'IQ', 'LY', 'SD', 'SS', 'YE', 'SO', 'CF', 'CD', 'ZW', 'CN', 'DZ', 'BD', 'NP', 'MA', 'EG', 'QA', 'SA', 'KW', 'AE', 'PK', 'TR', 'ID'];
// US states that commonly restrict or prohibit paid-entry skill contests with cash prizes (varies by statute and game type), plus WA (strict on online games for value).
const DEFAULT_BLOCKED_REGIONS = ['US-AZ', 'US-AR', 'US-CT', 'US-DE', 'US-LA', 'US-MT', 'US-SC', 'US-SD', 'US-TN', 'US-WA', 'US-IN', 'US-ME',
  'UA-43', 'UA-14', 'UA-09']; // Crimea, Donetsk, Luhansk (sanctioned regions)
const KNOWN_CDN_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code', 'x-appengine-country'];
const REGION_HEADERS = ['cf-region-code', 'x-vercel-ip-country-region', 'cloudfront-viewer-country-region', 'x-region-code', 'x-appengine-region'];
const list = (v, d) => v ? String(v).split(',').map(x => x.trim().toUpperCase()).filter(Boolean) : d;

function createGeo(opts = {}) {
  const mode = opts.mode || process.env.GEO_MODE || 'monitor';
  const lookup = opts.lookup || process.env.GEO_LOOKUP || 'none';
  const countries = new Set(list(opts.blockedCountries || process.env.GEO_BLOCKED_COUNTRIES, DEFAULT_BLOCKED_COUNTRIES));
  const regions = new Set(list(opts.blockedRegions || process.env.GEO_BLOCKED_REGIONS, DEFAULT_BLOCKED_REGIONS));
  const failClosed = opts.failClosed ?? (process.env.GEO_FAIL_CLOSED ? process.env.GEO_FAIL_CLOSED === '1' : mode === 'enforce');
  const headers = list(opts.headers || process.env.GEO_COUNTRY_HEADERS, []).map(h => h.toLowerCase());
  const fetchImpl = opts.fetch || ((...a) => fetch(...a));
  const cache = new Map(); const TTL = 6 * 3600 * 1000;
  async function locate(req) {
    const h = n => (req.headers && req.headers[n]) || '';
    for (const n of headers) { const c = String(h(n)).trim().toUpperCase(); if (/^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1') {
      const rh = REGION_HEADERS.map(x => String(h(x)).trim().toUpperCase()).find(x => /^[A-Z0-9]{1,3}$/.test(x));
      return { country: c, region: rh ? c + '-' + rh : null, source: 'header:' + n }; } }
    if (lookup !== 'ipwho') return { country: null, region: null, source: 'none' };
    const ip = String(req.ip || '').replace(/^::ffff:/, '');
    if (!ip || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd|fe80)/i.test(ip)) return { country: null, region: null, source: 'private-ip' };
    const c = cache.get(ip); if (c && Date.now() - c.at < TTL) return c.v;
    try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
      const j = await fetchImpl('https://ipwho.is/' + encodeURIComponent(ip) + '?fields=success,country_code,region_code', { signal: ac.signal }).then(r => r.json()).finally(() => clearTimeout(t));
      if (!j || !j.success) return { country: null, region: null, source: 'ipwho:fail' };
      const v = { country: String(j.country_code || '').toUpperCase() || null, region: j.country_code && j.region_code ? (j.country_code + '-' + j.region_code).toUpperCase() : null, source: 'ipwho' };
      cache.set(ip, { at: Date.now(), v }); if (cache.size > 5000) cache.delete(cache.keys().next().value);
      return v;
    } catch { return { country: null, region: null, source: 'ipwho:error' }; }
  }
  /** -> { allowed, blocked, enforced, mode, country, region, source, reason } ; allowed=false only when enforced */
  async function check(req) {
    if (mode === 'off') return { allowed: true, blocked: false, enforced: false, mode, country: null, region: null, source: 'off' };
    const loc = await locate(req);
    let blocked = false, reason = null;
    if (loc.country && countries.has(loc.country)) { blocked = true; reason = 'country'; }
    else if (loc.region && regions.has(loc.region)) { blocked = true; reason = 'region'; }
    else if (!loc.country && failClosed) { blocked = true; reason = 'unknown_location'; }
    const enforced = mode === 'enforce';
    return { allowed: !(blocked && enforced), blocked, enforced, mode, reason, ...loc };
  }
  return { check, locate, mode, lookup, blockedCountries: [...countries], blockedRegions: [...regions], failClosed };
}
module.exports = { createGeo, KNOWN_CDN_HEADERS, DEFAULT_BLOCKED_COUNTRIES, DEFAULT_BLOCKED_REGIONS };
