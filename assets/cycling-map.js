/* Ride map for /cycling/ — every GPX track on one MapLibre map.
 *
 * No external geo pipeline: the track geometry is generated at build time by
 * scripts/gpx_to_rides.py into /assets/rides-map.json.
 *
 * Views:
 *   All rides        every track at once, fitted to their full extent
 *   2026 / 2025 ...  only that year's tracks, fitted to that year's extent
 *   one ride         picked from a map line, a table row or a heatmap day
 */
(function () {
  "use strict";

  var container = document.getElementById("rides-map");
  if (!container) return;
  if (!window.maplibregl) {
    setStatus("Map library failed to load.");
    return;
  }

  /* Free basemaps — no API key required. dark / light / bright are
     OpenFreeMap vector styles; osm / satellite are raster tile servers. */
  var BASEMAPS = [
    {
      key: "dark",
      name: "Dark",
      vector: "https://tiles.openfreemap.org/styles/dark",
    },
    {
      key: "light",
      name: "Light",
      vector: "https://tiles.openfreemap.org/styles/positron",
    },
    {
      key: "bright",
      name: "Bright",
      vector: "https://tiles.openfreemap.org/styles/bright",
    },
    {
      key: "osm",
      name: "OSM",
      tiles: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      maxzoom: 18,
      attribution: "&copy; OpenStreetMap contributors",
    },
    {
      key: "satellite",
      name: "Satellite",
      tiles:
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      maxzoom: 19,
      attribution: "Tiles &copy; Esri",
    },
  ];

  var DIM_COLOR = "#5b6472";
  var CASING_COLOR = "#000";

  var LINE_WIDTH = [
    "interpolate", ["linear"], ["zoom"],
    10, 1.8,
    14, 3.4,
    17, 5.2
  ];
  var CASING_WIDTH = [
    "interpolate", ["linear"], ["zoom"],
    10, 3.4,
    14, 6.4,
    17, 9.6
  ];
  var SELECTED_WIDTH = [
    "interpolate", ["linear"], ["zoom"],
    10, 2.6,
    14, 4.8,
    17, 6.6
  ];
  var SELECTED_CASING = [
    "interpolate", ["linear"], ["zoom"],
    10, 4.6,
    14, 7.8,
    17, 11
  ];

  var map = null;
  var rides = [];
  var selected = null;
  var year = "all";
  var basemap = "dark";
  var styleToken = 0;
  var styleReady = false;
  var dataReady = false;

  function setStatus(text) {
    var el = document.getElementById("map-status");
    if (el) el.textContent = text;
  }

  function start() {
    try {
      map = new maplibregl.Map({
        container: container,
        style: styleSpecFor(BASEMAPS[0]),
        center: [-104.62, 50.45],
        zoom: 11,
        maxZoom: 18,
        attributionControl: true,
      });
    } catch (e) {
      setStatus("Map could not start.");
      return;
    }

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "top-right"
    );
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    map.on("load", function () {
      styleReady = true;
      maybeAddRides();
    });

    /* Map-level handlers (rather than layer-scoped ones) so they survive a
       basemap swap, which throws every source and layer away. */
    map.on("click", function (e) {
      if (!map.getLayer("rides")) return;
      var hit = map.queryRenderedFeatures(e.point, { layers: ["rides"] });
      if (hit.length) select(parseInt(hit[0].properties.idx, 10));
    });
    map.on("mousemove", function (e) {
      if (!map.getLayer("rides")) return;
      var over = map.queryRenderedFeatures(e.point, { layers: ["rides"] });
      map.getCanvas().style.cursor = over.length ? "pointer" : "";
    });

    fetch("/assets/rides-map.json")
      .then(function (res) {
        if (!res.ok) throw new Error(res.status);
        return res.json();
      })
      .then(function (data) {
        rides = (data && data.rides) || [];
        dataReady = true;
        maybeAddRides();
      })
      .catch(function () {
        setStatus("Ride map data unavailable.");
      });

    buildStyleMenu();
    bindUi();
  }

  function maybeAddRides() {
    if (!styleReady || !dataReady) return;
    if (!rides.length) {
      setStatus("No rides yet.");
      return;
    }

    addRideLayers();
    buildYearChips();
    applyYear();
    fitAll();
    syncChips();
    refreshStatus();
  }

  function addRideLayers(attempt) {
    if (!map) return;
    try {
      installRideLayers();
    } catch (err) {
      /* The new style may still be settling; try again shortly. */
      if ((attempt || 0) < 20) {
        window.setTimeout(function () {
          addRideLayers((attempt || 0) + 1);
        }, 150);
      }
    }
  }

  /* A dark casing under every line makes the ride colours read crisply on
     any basemap and keeps overlapping rides from merging into one blob. */
  function installRideLayers() {
    if (!map) return;

    ["rides", "rides-casing"].forEach(function (id) {
      if (map.getLayer(id)) map.removeLayer(id);
    });
    if (map.getSource("rides")) map.removeSource("rides");

    map.addSource("rides", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: rides.map(function (r) {
          return {
            type: "Feature",
            properties: {
              idx: r.idx,
              color: r.color,
              year: (r.date || "").slice(0, 4),
            },
            geometry: { type: "LineString", coordinates: r.coords },
          };
        }),
      },
    });

    map.addLayer({
      id: "rides-casing",
      type: "line",
      source: "rides",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": CASING_COLOR,
        "line-width": CASING_WIDTH,
        "line-opacity": 0.55,
      },
    });

    map.addLayer({
      id: "rides",
      type: "line",
      source: "rides",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": LINE_WIDTH,
        "line-opacity": 0.96,
      },
    });

    /* If the new style was still installing its own layers when we added
       ours, we can end up underneath a solid background layer. Force the
       rides to the top of the stack. */
    map.moveLayer("rides-casing");
    map.moveLayer("rides");

    applyYear();
    paintSelection();
  }

  /* ── Basemap styles ─────────────────────────────────────── */

  function styleSpecFor(bm) {
    if (bm.vector) return bm.vector;
    return {
      version: 8,
      sources: {
        "basemap-raster": {
          type: "raster",
          tiles: [bm.tiles],
          tileSize: 256,
          maxzoom: bm.maxzoom,
          attribution: bm.attribution,
        },
      },
      layers: [
        { id: "basemap-raster", type: "raster", source: "basemap-raster" },
      ],
    };
  }

  function setBasemap(key) {
    var bm = null;
    for (var i = 0; i < BASEMAPS.length; i++) {
      if (BASEMAPS[i].key === key) bm = BASEMAPS[i];
    }
    if (!bm || !map) return;

    basemap = bm.key;
    syncStyleMenu();

    /* A newer pick supersedes any style load still in flight. */
    var token = ++styleToken;
    map.setStyle(styleSpecFor(bm));
    waitForStyle(bm, function () {
      if (token === styleToken) addRideLayers();
    });
  }

  /* setStyle() replaces the whole style. Redraw only once the new style has
     finished loading, otherwise our layers land underneath the basemap's own
     layers. `style.load` is the reliable signal; the poll covers the case
     where it has already fired or never arrives. */
  function waitForStyle(bm, cb) {
    var sentinel = bm.vector ? "openmaptiles" : "basemap-raster";
    var done = false;

    function run() {
      if (done) return;
      done = true;
      cb();
    }

    map.once("style.load", run);

    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var style = map.getStyle();
      if (map.isStyleLoaded() && style && style.sources && style.sources[sentinel]) {
        clearInterval(timer);
        run();
      } else if (tries > 400) {
        clearInterval(timer); /* ~20s safety timeout */
      }
    }, 50);
  }

  function buildStyleMenu() {
    var wrap = document.getElementById("map-style");
    var btn = document.getElementById("map-style-btn");
    var menu = document.getElementById("map-style-menu");
    if (!wrap || !btn || !menu) return;

    BASEMAPS.forEach(function (bm) {
      var li = document.createElement("li");
      var item = document.createElement("button");
      item.type = "button";
      item.className = "map-style-item";
      item.dataset.key = bm.key;
      item.setAttribute("role", "option");
      item.textContent = bm.name;
      item.addEventListener("click", function () {
        closeStyleMenu();
        setBasemap(bm.key);
      });
      li.appendChild(item);
      menu.appendChild(li);
    });

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (menu.classList.contains("open")) closeStyleMenu();
      else openStyleMenu();
    });

    document.addEventListener("click", function (e) {
      if (!wrap.contains(e.target)) closeStyleMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeStyleMenu();
    });

    syncStyleMenu();
  }

  function openStyleMenu() {
    var menu = document.getElementById("map-style-menu");
    var btn = document.getElementById("map-style-btn");
    if (!menu || !btn) return;
    menu.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
  }

  function closeStyleMenu() {
    var menu = document.getElementById("map-style-menu");
    var btn = document.getElementById("map-style-btn");
    if (!menu || !btn) return;
    menu.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
  }

  function syncStyleMenu() {
    var label = document.getElementById("map-style-label");
    if (label) {
      for (var i = 0; i < BASEMAPS.length; i++) {
        if (BASEMAPS[i].key === basemap) label.textContent = BASEMAPS[i].name;
      }
    }
    Array.prototype.forEach.call(
      document.querySelectorAll("#map-style-menu .map-style-item"),
      function (item) {
        item.classList.toggle("active", item.dataset.key === basemap);
      }
    );
  }

  /* ── Year filtering ─────────────────────────────────────── */

  /* Buttons are built from the track data, so they always match the rides
     that are actually on the map. */
  function buildYearChips() {
    var bar = document.getElementById("map-years");
    var status = document.getElementById("map-status");
    var anchor = document.getElementById("map-style") || status;
    if (!bar) return;

    years().forEach(function (y) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "year-btn map-year";
      btn.dataset.year = y;
      btn.textContent = y;
      btn.addEventListener("click", function () {
        setYear(y);
      });
      bar.insertBefore(btn, anchor);
    });
  }

  function years() {
    var seen = {};
    rides.forEach(function (r) {
      if (r.date) seen[r.date.slice(0, 4)] = true;
    });
    return Object.keys(seen).sort().reverse();
  }

  function setYear(next) {
    /* The table's reset button is labelled "Total", not "all". */
    year = !next || next === "Total" ? "all" : next;

    applyYear();
    if (selected !== null) {
      var r = byIdx(selected);
      if (year !== "all" && r && (r.date || "").slice(0, 4) !== year) {
        selected = null;
        paintSelection();
      }
    }
    /* Fit to whatever the new view contains: the whole year, or everything. */
    fitAll();
    syncChips();
    syncTableRows();
    syncTableHighlight();
    refreshStatus();
  }

  function applyYear() {
    if (!map || !map.getLayer("rides")) return;
    map.setFilter(
      "rides",
      year === "all" ? null : ["==", ["get", "year"], year]
    );
  }

  function visibleRides() {
    return rides.filter(function (r) {
      return year === "all" || (r.date || "").slice(0, 4) === year;
    });
  }

  /* ── Selection ──────────────────────────────────────────── */

  function select(idx, opts) {
    opts = opts || {};
    var wasSelected = selected === idx;
    selected = wasSelected ? null : idx;

    /* Coming from the table or the heatmap, bring the map back into view. */
    if (!wasSelected && opts.scroll) scrollToMap();

    var ride = selected === null ? null : byIdx(selected);

    /* A ride picked from further down the page may be filtered out up here. */
    if (ride && year !== "all" && (ride.date || "").slice(0, 4) !== year) {
      setYear("all");
    }

    paintSelection();
    syncTableHighlight();
    refreshStatus();

    if (selected === null) {
      fitAll();
      return;
    }
    if (ride) {
      map.fitBounds(boundsOf(ride.coords), {
        padding: 48,
        maxZoom: 14,
        duration: 600,
      });
    }
  }

  function clearSelection() {
    if (selected === null) return;
    selected = null;
    paintSelection();
    syncTableHighlight();
    refreshStatus();
    fitAll();
  }

  function byIdx(idx) {
    for (var i = 0; i < rides.length; i++) {
      if (rides[i].idx === idx) return rides[i];
    }
    return null;
  }

  function paintSelection() {
    if (!map || !map.getLayer("rides")) return;
    if (selected === null) {
      map.setPaintProperty("rides", "line-color", ["get", "color"]);
      map.setPaintProperty("rides", "line-opacity", 0.96);
      map.setPaintProperty("rides", "line-width", LINE_WIDTH);
      map.setPaintProperty("rides-casing", "line-opacity", 0.55);
      map.setPaintProperty("rides-casing", "line-width", CASING_WIDTH);
      return;
    }
    var isSel = ["==", ["get", "idx"], selected];
    map.setPaintProperty("rides", "line-color", [
      "case", isSel, ["get", "color"], DIM_COLOR
    ]);
    map.setPaintProperty("rides", "line-opacity", ["case", isSel, 1, 0.14]);
    map.setPaintProperty("rides", "line-width", [
      "case", isSel, SELECTED_WIDTH, 1.3
    ]);
    map.setPaintProperty("rides-casing", "line-opacity", [
      "case", isSel, 0.6, 0.05
    ]);
    map.setPaintProperty("rides-casing", "line-width", [
      "case", isSel, SELECTED_CASING, 1.9
    ]);
  }

  /* ── Helpers ────────────────────────────────────────────── */

  function boundsOf(coords) {
    var b = new maplibregl.LngLatBounds(coords[0], coords[0]);
    for (var i = 1; i < coords.length; i++) b.extend(coords[i]);
    return b;
  }

  function fitAll() {
    var list = visibleRides();
    if (!map || !list.length) return;
    var b = boundsOf(list[0].coords);
    for (var i = 1; i < list.length; i++) {
      var c = list[i].coords;
      for (var j = 0; j < c.length; j++) b.extend(c[j]);
    }
    map.fitBounds(b, { padding: 36, maxZoom: 14, duration: 500 });
  }

  function scrollToMap() {
    var title = document.getElementById("map") || container;
    if (title && title.scrollIntoView) {
      title.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function syncChips() {
    Array.prototype.forEach.call(
      document.querySelectorAll("#map-years .map-year"),
      function (btn) {
        btn.classList.toggle("active", btn.dataset.year === year);
      }
    );
    var allBtn = document.getElementById("map-all");
    if (allBtn) allBtn.classList.toggle("active", year === "all");

    Array.prototype.forEach.call(
      document.querySelectorAll("#year-filter .year-btn"),
      function (btn) {
        var value = btn.dataset.year === "Total" ? "all" : btn.dataset.year;
        btn.classList.toggle("active", value === year);
      }
    );
  }

  function syncTableRows() {
    var rows = document.querySelectorAll("#ride-table tbody tr[data-ride-idx]");
    Array.prototype.forEach.call(rows, function (tr) {
      var y = (tr.dataset.date || "").slice(0, 4);
      tr.style.display = year === "all" || y === year ? "" : "none";
    });
  }

  function syncTableHighlight() {
    var rows = document.querySelectorAll("#ride-table tbody tr[data-ride-idx]");
    Array.prototype.forEach.call(rows, function (tr) {
      tr.classList.toggle(
        "highlight",
        selected !== null && parseInt(tr.dataset.rideIdx, 10) === selected
      );
    });
  }

  function refreshStatus() {
    var n = visibleRides().length;
    var scope = year === "all" ? "" : " in " + year;

    var r = selected === null ? null : byIdx(selected);
    if (!r) {
      setStatus(n + " ride" + (n === 1 ? "" : "s") + scope);
      return;
    }
    var bits = [r.date];
    if (r.distance_km != null) bits.push(r.distance_km.toFixed(1) + " km");
    if (r.avg_speed_kmh != null) bits.push(r.avg_speed_kmh.toFixed(1) + " km/h");
    if (r.elevation_gain_m != null) bits.push(Math.round(r.elevation_gain_m) + " m");
    setStatus(bits.join(" · "));
  }

  /* ── UI wiring ──────────────────────────────────────────── */

  function bindUi() {
    var allBtn = document.getElementById("map-all");
    if (allBtn) {
      allBtn.addEventListener("click", function () {
        setYear("all");
        clearSelection();
      });
    }

    var table = document.getElementById("ride-table");
    if (table) {
      table.addEventListener("click", function (e) {
        var tr = e.target.closest("tr[data-ride-idx]");
        if (!tr) return;
        select(parseInt(tr.dataset.rideIdx, 10), { scroll: true });
      });
    }

    /* Days in the heatmap pick that day's ride. */
    var heat = document.querySelector(".heatmap");
    if (heat) {
      heat.addEventListener("click", function (e) {
        var rect = e.target.closest("rect[data-date]");
        if (!rect || !rect.dataset.date) return;
        var match = rides.filter(function (r) {
          return r.date === rect.dataset.date;
        })[0];
        if (!match) return; /* rest day — leave the table highlight alone */
        select(match.idx, { scroll: true });
      });
    }

    /* The table has its own year chips; keep both views on the same year. */
    var yf = document.getElementById("year-filter");
    if (yf) {
      yf.addEventListener("click", function () {
        var active = yf.querySelector(".year-btn.active");
        setYear(active ? active.dataset.year : "all");
      });
    }

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") clearSelection();
    });
  }

  start();
})();
