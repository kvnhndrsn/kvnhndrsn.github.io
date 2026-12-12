// 11ty shortcodes for the cycling page (/cycling/).
// Keep these dependency-free so `npm run build:11ty` has no extra installs.

function rideTraceIcon(ride) {
  const pts = ride && ride.trace;
  if (!pts || pts.length < 2) return '<span class="ride-noicon">&mdash;</span>';

  const lats = pts.map((p) => p[0]);
  const lons = pts.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const spanLat = Math.max(maxLat - minLat, 1e-6);
  const spanLon = Math.max(maxLon - minLon, 1e-6);
  const scale = 100 / Math.max(spanLat, spanLon);
  const offset = (100 - Math.max(spanLat, spanLon) * scale) / 2;
  const px = pts.map((p) => offset + (p[1] - minLon) * scale);
  const py = pts.map((p) => 100 - offset - (p[0] - minLat) * scale);
  const d = px
    .map((x, i) => (i === 0 ? "M" : "L") + x.toFixed(1) + " " + py[i].toFixed(1))
    .join("");
  const first = { x: px[0].toFixed(1), y: py[0].toFixed(1) };
  const last = { x: px[px.length - 1].toFixed(1), y: py[py.length - 1].toFixed(1) };

  return (
    `<svg class="ride-icon" viewBox="0 0 100 100" aria-hidden="true">` +
    `<path d="${d}" />` +
    `<circle class="ride-start" cx="${first.x}" cy="${first.y}" r="4.5" />` +
    `<circle class="ride-end" cx="${last.x}" cy="${last.y}" r="4.5" />` +
    `</svg>`
  );
}

function formatTime(seconds) {
  if (!seconds || seconds <= 0) return "&mdash;";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}min`;
}

function rideTable(rides) {
  const cols = [
    ["Date", "date"],
    ["Dist", "dist"],
    ["Elev", "elev"],
    ["Speed", "speed"],
    ["Max", "maxspeed"],
    ["Pace", "pace"],
    ["Route", null],
    ["Time", "time"],
  ];
  const head = cols
    .map(([label, key]) =>
      key
        ? `<th scope="col" class="sortable" data-sort="${key}" aria-sort="none" tabindex="0"${
            key === "date" ? ' data-default="desc"' : ""
          }>${label}</th>`
        : `<th scope="col" class="sort-none">${label}</th>`
    )
    .join("");

  if (!rides.length) {
    return (
      `<div class="ride-table-wrap">` +
      `<table class="ride-table" id="ride-table" aria-label="Rides"><thead><tr>${head}</tr></thead>` +
      `<tbody><tr><td colspan="8" class="ride-empty">No rides yet &mdash; drop GPX files into GPX_OUT/.</td></tr></tbody></table>` +
      `</div>`
    );
  }

  const body = rides
    .map((r, idx) => {
      const date = r.date || "";
      const speed =
        r.avg_speed_kmh != null ? r.avg_speed_kmh.toFixed(1) : "&mdash;";
      const maxSpeed =
        r.max_speed_kmh != null ? r.max_speed_kmh.toFixed(1) : "&mdash;";
      const pace =
        r.pace_min_km != null ? r.pace_min_km.toFixed(1) : "&mdash;";
      return (
        `<tr data-date="${date}" data-year="${date.slice(0, 4)}" data-ride-idx="${idx}">` +
        `<td class="c-date" data-value="${date}">${date}</td>` +
        `<td data-value="${r.distance_km}">${r.distance_km.toFixed(2)}<span class="u">km</span></td>` +
        `<td data-value="${r.elevation_gain_m}">${r.elevation_gain_m.toFixed(1)}<span class="u">m</span></td>` +
        `<td data-value="${r.avg_speed_kmh ?? 0}">${speed}<span class="u">km/h</span></td>` +
        `<td data-value="${r.max_speed_kmh ?? 0}">${maxSpeed}<span class="u">km/h</span></td>` +
        `<td data-value="${r.pace_min_km ?? 0}">${pace}<span class="u">min/km</span></td>` +
        `<td class="c-route">${rideTraceIcon(r)}</td>` +
        `<td data-value="${r.moving_time_s}">${formatTime(r.moving_time_s)}</td>` +
        `</tr>`
      );
    })
    .join("");
  /* Eight columns never fit a phone, so the table scrolls on its own instead
     of widening the whole page. */
  return (
    `<div class="ride-table-wrap">` +
    `<table class="ride-table" id="ride-table" aria-label="Rides"><thead><tr>${head}</tr></thead>` +
    `<tbody>${body}</tbody>${rideTotals(rides)}</table>` +
    `</div>`
  );
}

function rideTotals(rides) {
  const t = rides.reduce(
    (acc, r) => ({
      km: acc.km + r.distance_km,
      sec: acc.sec + r.moving_time_s,
      elev: acc.elev + r.elevation_gain_m,
      max: Math.max(acc.max, r.max_speed_kmh || 0),
    }),
    { km: 0, sec: 0, elev: 0, max: 0 }
  );
  const n = rides.length;
  const speed = t.sec ? (t.km / (t.sec / 3600)).toFixed(1) : "&mdash;";
  const pace = t.km ? (t.sec / 60 / t.km).toFixed(1) : "&mdash;";
  return (
    `<tfoot><tr class="ride-totals">` +
    `<td class="c-total">Total &middot; ${n} ride${n === 1 ? "" : "s"}</td>` +
    `<td><span data-total="dist">${Math.round(t.km)}</span><span class="u">km</span></td>` +
    `<td><span data-total="elev">${Math.round(t.elev)}</span><span class="u">m</span></td>` +
    `<td><span data-total="speed">${speed}</span><span class="u">km/h</span></td>` +
    `<td><span data-total="maxspeed">${t.max ? t.max.toFixed(1) : "&mdash;"}</span><span class="u">km/h</span></td>` +
    `<td><span data-total="pace">${pace}</span><span class="u">min/km</span></td>` +
    `<td class="c-route"></td>` +
    `<td><span data-total="time">${(t.sec / 3600).toFixed(1)}</span><span class="u">hr</span></td>` +
    `</tr></tfoot>`
  );
}

function yearFilter(rides) {
  const years = [
    ...new Set(rides.map((r) => (r.date || "").slice(0, 4))),
  ]
    .filter(Boolean)
    .sort()
    .reverse();

  /* Each chip is the year plus what that year added up to, so the per-year
     breakdown sits on the control that selects the year. */
  const summary = (list) => {
    const km = list.reduce((a, r) => a + r.distance_km, 0);
    return `${Math.round(km).toLocaleString("en-US")} km &middot; ${list.length} ride${list.length === 1 ? "" : "s"}`;
  };
  const buttons = [
    ["Total", rides],
    ...years.map((y) => [
      y,
      rides.filter((r) => (r.date || "").slice(0, 4) === y),
    ]),
  ]
    .map(
      ([label, list]) =>
        `<button type="button" class="year-btn${label === "Total" ? " active" : ""}" data-year="${label}">` +
        `<span class="year-btn-year">${label}</span>` +
        `<span class="year-btn-stats">${summary(list)}</span>` +
        `</button>`
    )
    .join("");
  return `<div class="year-filter" id="year-filter">${buttons}</div>`;
}

function heatmap(rides) {
  const counts = new Map();
  for (const r of rides) {
    counts.set(r.date, (counts.get(r.date) || 0) + 1);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - 371); // ~53 weeks back
  start.setDate(start.getDate() - start.getDay()); // rewind to Sunday
  const iso = (d) => {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  };

  const dayMs = 86400000;
  const weeks = Math.ceil((today - start) / dayMs / 7) + 1;
  const CELL = 10;
  const GAP = 2;
  const STEP = CELL + GAP;
  const width = weeks * STEP - GAP;
  const height = 7 * STEP - GAP;

  const level = (c) => (c >= 8 ? 4 : c >= 4 ? 3 : c >= 2 ? 2 : 1);
  let cells = "";
  for (let i = 0; i < weeks * 7; i++) {
    const day = new Date(+start + i * dayMs);
    const x = Math.floor(i / 7) * STEP;
    const y = (i % 7) * STEP;
    const key = iso(day);
    const future = day > today;
    const c = counts.get(key) || 0;
    const cls = future ? "heat-empty" : c ? `heat-${level(c)}` : "heat-0";
    const title = future ? "" : `${key}: ${c} ride${c === 1 ? "" : "s"}`;
    cells +=
      `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" class="${cls}"` +
      ` data-date="${future ? "" : key}"><title>${title}</title></rect>`;
  }

  return (
    `<figure class="heatmap-wrap">` +
    `<svg class="heatmap" viewBox="0 0 ${width} ${height}" role="img" aria-label="Ride activity heatmap">${cells}</svg>` +
    `</figure>`
  );
}

module.exports = {
  rideTraceIcon,
  rideTable,
  yearFilter,
  heatmap,
};
