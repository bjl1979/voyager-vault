/* Voyager Vault – Split: Splitwise-style shared costs, private to this phone.
 * People are just names; nobody is ever contacted. Money is kept in whole minor units per
 * currency (no floating-point drift); balances are per currency unless converted on request.
 * Logic adapted from Bobby's journal app (expenses.js). Pure functions only – no storage, no UI. */
(function (root) {
  'use strict';
  const ME = 'me';
  const CURRENCIES = ['CLP', 'ARS', 'USD', 'QAR', 'EUR', 'INR', 'GBP', 'AED', 'SGD', 'KES', 'THB', 'MYR', 'LKR', 'JPY',
    'AUD', 'NZD', 'CAD', 'CHF', 'TRY', 'ZAR', 'OMR', 'SAR', 'BHD', 'KWD'];
  const DEC = { CLP: 0, ARS: 0, INR: 0, JPY: 0, OMR: 3, BHD: 3, KWD: 3 };
  // trip country (ISO code) → its currency, used as the default for new expenses
  const COUNTRY_CUR = { CL: 'CLP', AR: 'ARS', QA: 'QAR', IN: 'INR', AE: 'AED', GB: 'GBP', US: 'USD', SG: 'SGD', KE: 'KES',
    TH: 'THB', MY: 'MYR', LK: 'LKR', JP: 'JPY', AU: 'AUD', NZ: 'NZD', CA: 'CAD', CH: 'CHF', TR: 'TRY', ZA: 'ZAR', OM: 'OMR',
    SA: 'SAR', BH: 'BHD', KW: 'KWD',
    FR: 'EUR', DE: 'EUR', IT: 'EUR', ES: 'EUR', PT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', GR: 'EUR', IE: 'EUR', FI: 'EUR',
    CY: 'EUR', MT: 'EUR', HR: 'EUR' };

  const S = {
    ME, CURRENCIES, COUNTRY_CUR,
    dec: c => DEC[c] ?? 2,
    toMinor(amount, c) { return Math.round(amount * 10 ** S.dec(c)); },
    fromMinor(minor, c) { return minor / 10 ** S.dec(c); },
    fmt(minor, c) {
      const d = S.dec(c), v = minor / 10 ** d;
      try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: c, minimumFractionDigits: d, maximumFractionDigits: d }).format(v); }
      catch (e) { return `${c} ${v.toFixed(d)}`; }
    },
    /** "1,234.5" / "1234,5" → number (accepts a comma as the decimal mark) */
    parseAmount(s) {
      s = String(s || '').trim().replace(/\s/g, '');
      if (/,\d{1,3}$/.test(s) && !/\.\d/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
      const v = parseFloat(s); return isFinite(v) ? v : 0;
    },

    /** Equal split in whole minor units; leftover cents go to the first people so the total always matches. */
    shares(total, ids) {
      const n = ids.length, out = {};
      if (!n) return out;
      const base = Math.floor(total / n), extra = total - base * n;
      ids.forEach((id, i) => { out[id] = base + (i < extra ? 1 : 0); });
      return out;
    },
    /** net[currency][person] > 0 → others owe them; < 0 → they owe */
    balances(sp) {
      const net = {};
      const add = (c, id, v) => { (net[c] = net[c] || {}); net[c][id] = (net[c][id] || 0) + v; };
      for (const e of sp.expenses || []) {
        add(e.currency, e.paidBy, e.amount);
        for (const [id, s] of Object.entries(S.shares(e.amount, e.split))) add(e.currency, id, -s);
      }
      for (const p of sp.payments || []) { add(p.currency, p.from, p.amount); add(p.currency, p.to, -p.amount); }
      return net;
    },
    /** Fewest payments to settle one currency: largest debtor pays largest creditor, repeat. */
    settle(netC) {
      const cred = [], debt = [];
      for (const [id, v] of Object.entries(netC || {})) { if (v > 0) cred.push([id, v]); else if (v < 0) debt.push([id, -v]); }
      const out = [];
      cred.sort((a, b) => b[1] - a[1]); debt.sort((a, b) => b[1] - a[1]);
      while (cred.length && debt.length) {
        const c = cred[0], d = debt[0], x = Math.min(c[1], d[1]);
        out.push({ from: d[0], to: c[0], amount: x });
        c[1] -= x; d[1] -= x;
        if (!c[1]) cred.shift();
        if (!d[1]) debt.shift();
        cred.sort((a, b) => b[1] - a[1]); debt.sort((a, b) => b[1] - a[1]);
      }
      return out;
    },

    /** Direct debts: everyone owes whoever paid for them; payments and opposite debts cancel within each pair. */
    pairwise(sp) {
      const m = {};   // currency → "a|b" (a < b) → amount a owes b (negative: b owes a)
      const owe = (c, from, to, v) => {
        if (from === to || !v) return;
        const [a, b, sg] = from < to ? [from, to, 1] : [to, from, -1], k = a + '|' + b;
        (m[c] = m[c] || {}); m[c][k] = (m[c][k] || 0) + sg * v;
      };
      for (const e of sp.expenses || []) for (const [id, v] of Object.entries(S.shares(e.amount, e.split))) owe(e.currency, id, e.paidBy, v);
      for (const p of sp.payments || []) owe(p.currency, p.to, p.from, p.amount);
      const out = {};
      for (const [c, pairs] of Object.entries(m)) for (const [k, v] of Object.entries(pairs)) {
        if (!v) continue;
        const [a, b] = k.split('|');
        (out[c] = out[c] || []).push(v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v });
      }
      return out;
    },
    /** Who pays whom: direct debts by default, or the fewest payments when simplify is on.
     *  to = 'asis' (each currency) or a currency code to show everything in. */
    plans(sp, { simplify = false, to = 'asis', fx = null, mine = {} } = {}) {
      const raw = S.balances(sp);
      let one = to !== 'asis' && !S.convertNet(raw, to, fx, mine).missing.length;
      if (simplify) {
        const net = one ? S.convertNet(raw, to, fx, mine).net : raw;
        return Object.keys(net).flatMap(c => S.settle(net[c]).map(s => ({ ...s, c })));
      }
      const pw = S.pairwise(sp);
      if (!one) return Object.entries(pw).flatMap(([c, list]) => list.map(s => ({ ...s, c })));
      const merged = {};
      for (const [c, list] of Object.entries(pw)) for (const s of list) {
        const [a, b, sg] = s.from < s.to ? [s.from, s.to, 1] : [s.to, s.from, -1], k = a + '|' + b;
        const r = c === to ? s.amount : s.amount / 10 ** S.dec(c) / S.rate(c, fx, mine) * S.rate(to, fx, mine) * 10 ** S.dec(to);
        merged[k] = (merged[k] || 0) + sg * r;
      }
      return Object.entries(merged).map(([k, v]) => { const [a, b] = k.split('|'), x = Math.round(v); return x > 0 ? { from: a, to: b, amount: x, c: to } : x < 0 ? { from: b, to: a, amount: -x, c: to } : null; }).filter(Boolean);
    },

    // ---------- currency conversion (rates = units of a currency per 1 USD) ----------
    rate(c, fx, mine) { return c === 'USD' ? 1 : ((mine || {})[c] || (fx && fx.rates && fx.rates[c]) || null); },
    conv(minor, from, to, fx, mine) {
      if (from === to) return minor;
      const a = S.rate(from, fx, mine), b = S.rate(to, fx, mine);
      if (!a || !b) return null;
      return Math.round(minor / 10 ** S.dec(from) / a * b * 10 ** S.dec(to));
    },
    /** Everything in one currency: convert each currency's balances, then make the totals add up to zero. */
    convertNet(net, to, fx, mine) {
      // Sum each person's exact (unrounded) value first, then round so the total stays exactly zero
      // (largest-remainder), so nobody is a cent off because of rounding order.
      const exact = {}, missing = new Set();
      for (const [c, byP] of Object.entries(net)) for (const [id, v] of Object.entries(byP)) {
        if (!v) continue;
        const a = S.rate(c, fx, mine), b = S.rate(to, fx, mine);
        if (c !== to && (!a || !b)) { missing.add(c); continue; }
        exact[id] = (exact[id] || 0) + (c === to ? v : v / 10 ** S.dec(c) / a * b * 10 ** S.dec(to));
      }
      const ids = Object.keys(exact), out = {};
      for (const id of ids) out[id] = Math.round(exact[id]);
      let diff = ids.reduce((s, id) => s + out[id], 0);
      const order = ids.slice().sort((x, y) => diff > 0 ? (out[x] - exact[x]) - (out[y] - exact[y]) : (out[y] - exact[y]) - (out[x] - exact[x])).reverse();
      for (let i = 0; diff && ids.length; i = (i + 1) % order.length) { out[order[i]] -= Math.sign(diff); diff -= Math.sign(diff); }
      return { net: { [to]: out }, missing: [...missing] };
    },
    /** Read either rates API answer into { rates, updated, source } */
    parseRates(j, which) {
      if (which === 'er' && j && j.result === 'success' && j.rates) return { rates: j.rates, updated: (j.time_last_update_unix || 0) * 1000 || Date.now(), source: 'ExchangeRate-API' };
      if (which === 'fawaz' && j && j.usd) return { rates: Object.fromEntries(Object.entries(j.usd).map(([k, v]) => [k.toUpperCase(), v])), updated: Date.parse(j.date) || Date.now(), source: 'fawazahmed0 currency-api' };
      return null;
    },

    /** Plain-text summary for backups */
    summaryText(sp, title) {
      const name = id => id === ME ? 'You' : ((sp.people || []).find(p => p.id === id) || {}).name || 'Someone';
      const date = at => new Date(at).toISOString().slice(0, 10);
      const L = [`SplitPal – ${title}`, '', 'PEOPLE', ...(sp.people || []).map(p => `  ${name(p.id)}`), '', 'EXPENSES'];
      for (const e of [...(sp.expenses || [])].sort((a, b) => a.at - b.at))
        L.push(`  ${date(e.at)}  ${e.desc}  ${S.fmt(e.amount, e.currency)}  paid by ${name(e.paidBy)}  split with ${e.split.map(name).join(', ')}`);
      if ((sp.payments || []).length) { L.push('', 'PAYMENTS'); for (const p of sp.payments) L.push(`  ${date(p.at)}  ${name(p.from)} paid ${name(p.to)}  ${S.fmt(p.amount, p.currency)}`); }
      const plan = S.plans(sp, { simplify: !!sp.simplify }).map(s => `  ${name(s.from)} → ${name(s.to)}  ${S.fmt(s.amount, s.c)}`);
      L.push('', 'TO SETTLE UP', ...(plan.length ? plan : ['  All settled up']));
      return L.join('\n') + '\n';
    },
  };
  root.SplitMath = S;
  if (typeof module !== 'undefined') module.exports = S;
})(typeof window !== 'undefined' ? window : globalThis);
