// Voyager Vault – Plan tab maths: trip days, bookings on the timeline, next booking, map links.
// Pure functions (no DOM), so they can be tested in Node.
(function (root) {
  const TYPES = {
    flight: { ic: 'plane', label: 'Flight', s: 'Departs', e: 'Arrives', in: '', out: '' },
    hotel: { ic: 'bed-double', label: 'Hotel', s: 'Check-in', e: 'Check-out', in: 'Check in', out: 'Check out' },
    car: { ic: 'car', label: 'Car hire', s: 'Pick-up', e: 'Drop-off', in: 'Pick up car', out: 'Drop off car' },
    tour: { ic: 'ticket', label: 'Tour', s: 'Starts', e: 'Ends', in: '', out: '' },
    train: { ic: 'train-front', label: 'Train', s: 'Departs', e: 'Arrives', in: '', out: '' },
    other: { ic: 'file-text', label: 'Other', s: 'Starts', e: 'Ends', in: '', out: '' },
  };
  const KINDS = {
    sight: { ic: 'mountain', label: 'Sight' }, wildlife: { ic: 'binoculars', label: 'Wildlife' },
    food: { ic: 'utensils', label: 'Food' }, stay: { ic: 'bed-double', label: 'Stay' },
    shop: { ic: 'shopping-bag', label: 'Shop' }, other: { ic: 'map-pin', label: 'Other' },
  };
  const dn = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const ds = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const day = dt => (dt || '').slice(0, 10);
  const time = dt => (dt || '').slice(11, 16);
  const twoWay = b => b.type === 'hotel' || b.type === 'car';

  const P = {
    TYPES, KINDS, day, time,
    empty: () => ({ bookings: [], stops: [], places: [] }),
    count: p => p ? (p.bookings || []).length + (p.stops || []).length + (p.places || []).length : 0,
    /** Every date from start to end (max 120 days). */
    tripDays(start, end) {
      if (!start) return [];
      const a = dn(start), b = Math.min(end ? dn(end) : a, a + 119), out = [];
      for (let n = a; n <= b; n++) out.push(ds(n));
      return out;
    },
    /** Dates to show in "Day by day": the trip's dates plus any date that has something on it. */
    planDays(t, p) {
      const set = new Set(P.tripDays(t.start, t.end));
      (p.stops || []).forEach(s => s.day && set.add(s.day));
      (p.bookings || []).forEach(b => { if (day(b.start)) set.add(day(b.start)); if (twoWay(b) && day(b.end)) set.add(day(b.end)); });
      return [...set].sort();
    },
    /** Booking events (departures, check-ins, check-outs) as timeline entries. */
    events(p) {
      const out = [];
      for (const b of p.bookings || []) {
        const T = TYPES[b.type] || TYPES.other;
        if (day(b.start)) out.push({ kind: 'b', b, at: b.start, day: day(b.start), time: time(b.start), label: T.in ? `${T.in} · ${b.title}` : b.title, edge: 'start' });
        if (twoWay(b) && day(b.end)) out.push({ kind: 'b', b, at: b.end, day: day(b.end), time: time(b.end), label: `${T.out} · ${b.title}`, edge: 'end' });
      }
      return out;
    },
    /** Everything on one day, in time order (untimed stops last). */
    dayItems(p, d) {
      const items = P.events(p).filter(e => e.day === d)
        .concat((p.stops || []).filter(s => s.day === d).map(s => ({ kind: 's', s, time: s.time || '', label: s.title })));
      return items.sort((x, y) => (x.time ? 0 : 1) - (y.time ? 0 : 1) || x.time.localeCompare(y.time) || (x.kind === 'b' ? -1 : 1));
    },
    /** The next booking event at or after `now` ('YYYY-MM-DDTHH:MM', local). */
    nextEvent(p, now) {
      return P.events(p).filter(e => (e.time ? e.at : e.day + 'T23:59') >= now).sort((a, b) => a.at.localeCompare(b.at))[0] || null;
    },
    sortBookings: list => list.slice().sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999')),
    /** Google Maps link for a place or address (a pasted Maps link is used as it is). */
    mapsUrl(name, address, url) {
      if (url && /^https?:\/\//i.test(url.trim())) return url.trim();
      const q = [name, address].map(x => (x || '').trim()).filter(Boolean).join(', ');
      return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : null;
    },
    /** Plain-text plan for backups */
    summaryText(p, t) {
      const L = [`Plan – ${t.destination}`, ''];
      const bs = P.sortBookings(p.bookings || []);
      if (bs.length) {
        L.push('BOOKINGS');
        for (const b of bs) {
          const T = TYPES[b.type] || TYPES.other;
          L.push(`  ${T.label}: ${b.title}`);
          if (b.start) L.push(`    ${T.s} ${b.start.replace('T', ' ')}${b.end ? `  ·  ${T.e} ${b.end.replace('T', ' ')}` : ''}`);
          if (b.conf) L.push(`    Confirmation: ${b.conf}`);
          if (b.address) L.push(`    Address: ${b.address}`);
          if (b.phone) L.push(`    Phone: ${b.phone}`);
          if (b.notes) L.push(`    ${b.notes}`);
        }
        L.push('');
      }
      const days = P.planDays(t, p).filter(d => P.dayItems(p, d).length);
      if (days.length) {
        L.push('DAY BY DAY');
        const first = t.start ? dn(t.start) : null;
        for (const d of days) {
          const n = first != null ? dn(d) - first + 1 : 0;
          L.push(`  ${d}${n >= 1 ? `  (Day ${n})` : ''}`);
          for (const it of P.dayItems(p, d)) L.push(`    ${it.time || '--:--'}  ${it.label}${it.s && it.s.address ? `  @ ${it.s.address}` : ''}${it.s && it.s.notes ? `  – ${it.s.notes}` : ''}`);
        }
        L.push('');
      }
      if ((p.places || []).length) {
        L.push('PLACES TO VISIT');
        for (const pl of p.places) L.push(`  ${pl.name} (${(KINDS[pl.kind] || KINDS.other).label})${pl.address ? ' – ' + pl.address : ''}${pl.notes ? ' – ' + pl.notes : ''}`);
        L.push('');
      }
      return L.join('\n');
    },
  };
  root.PlanKit = P;
  if (typeof module !== 'undefined') module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
