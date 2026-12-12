/* Ride map for /cycling/ — every GPX track on one MapLibre map.
 *
 * No external geo pipeline: the track geometry is generated at build time by
 * scripts/gpx_to_rides.py into /assets/rides-map.json.
 *
 * Views:
 *   All rides        every track at once, fitted to their full extent
 *   2026 / 2025 ...  only that year's tracks, fitted to that year's extent
 *   one ride         only that track is drawn, picked from a map line, a
 *                    table row or a heatmap day
 */
(function () {
  "use strict";

  var container = document.getElementById("rides-map");
  /* The map is the page's centrepiece; keep it in reach when a link points
     at a ride from further down the page. */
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

  /* Every track is the same colour and a single thin stroke, no casing. The
     selected ride is the only one drawn, so it just reads slightly bolder. */
  var RIDE_COLOR = "#38bdf8";

  var LINE_WIDTH = [
    "interpolate", ["linear"], ["zoom"],
    10, 1.2,
    14, 2.2,
    17, 3.4
  ];
  var SELECTED_WIDTH = [
    "interpolate", ["linear"], ["zoom"],
    10, 1.9,
    14, 3.4,
    17, 4.8
  ];

  var map = null;
  var rides = [];
  var selected = null;
  var year = "all";
  var basemap = "dark";
  var dataReady = false;
  var fitted = false;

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

    /* A basemap swap throws every source and layer away. Re-install the rides
       when the new style finishes loading, and again on idle to cover a swap
       that was still in flight when style.load fired. */
    map.on("style.load", ensureRides);
    map.on("idle", ensureRides);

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
        buildYearChips();
        ensureRides();
      })
      .catch(function () {
        setStatus("Ride map data unavailable.");
      });

    buildStyleMenu();
    bindUi();
  }

  /* Safe to call at any time: it repairs the ride layers when they are
     missing (which is what a basemap swap leaves behind) and otherwise just
     re-applies the current view. */
  function ensureRides() {
    if (!map || !dataReady) return;
    if (!rides.length) {
      setStatus("No rides yet.");
      return;
    }

    if (map.getSource("rides") && map.getLayer("rides")) {
      applyFilter();
      paintSelection();
      return;
    }

    addRideLayers();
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

  function installRideLayers() {
    if (!map) return;

    if (map.getLayer("rides")) map.removeLayer("rides");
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
              year: (r.date || "").slice(0, 4),
            },
            geometry: { type: "LineString", coordinates: r.coords },
          };
        }),
      },
    });

    map.addLayer({
      id: "rides",
      type: "line",
      source: "rides",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": RIDE_COLOR,
        "line-width": LINE_WIDTH,
        "line-opacity": 0.9,
      },
    });

    /* If the new style was still installing its own layers when we added
       ours, we can end up underneath a solid background layer. Force the
       rides to the top of the stack. */
    map.moveLayer("rides");

    applyFilter();
    paintSelection();

    /* Frame the rides once, on the first successful install. */
    if (!fitted) {
      fitted = true;
      fitAll();
    }
    syncChips();
    refreshStatus();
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

    /* setStyle() replaces the whole style; the rides come back from the
       style.load/idle handlers in start(). Guessing here at whether the new
       style was ready yet is what used to leave the tracks invisible on the
       light and OSM basemaps until you swapped back and forth. */
    map.setStyle(styleSpecFor(bm));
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

    /* Drop a selection the new year no longer contains. */
    var r = selected === null ? null : byIdx(selected);
    if (
      selected !== null &&
      year !== "all" &&
      r &&
      (r.date || "").slice(0, 4) !== year
    ) {
      selected = null;
    }

    applyFilter();
    paintSelection();
    /* Fit to whatever the new view contains: the whole year, or everything. */
    fitAll();
    syncChips();
    syncTableRows();
    syncTableHighlight();
    refreshStatus();
  }

  /* One filter for both ride layers: the selected ride on its own, or the
     chosen year, or everything. Keeping the other rides out of the render
     entirely is what makes the picked track easy to follow. */
  function applyFilter() {
    if (!map) return;
    var filter;
    if (selected !== null) {
      filter = ["==", ["get", "idx"], selected];
    } else if (year === "all") {
      filter = null;
    } else {
      filter = ["==", ["get", "year"], year];
    }
    if (map.getLayer("rides")) map.setFilter("rides", filter);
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

    applyFilter();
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
    applyFilter();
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

  /* Only the selected ride is drawn (see applyFilter), so it just needs to
     read as the focus: full opacity and a slightly wider stroke. */
  function paintSelection() {
    if (!map || !map.getLayer("rides")) return;
    var on = selected !== null;

    map.setPaintProperty("rides", "line-color", RIDE_COLOR);
    map.setPaintProperty("rides", "line-opacity", on ? 1 : 0.9);
    map.setPaintProperty("rides", "line-width", on ? SELECTED_WIDTH : LINE_WIDTH);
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
    container.scrollIntoView({ behavior: "smooth", block: "start" });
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
    /* cycling.js keeps the table footer totals in sync with the visible rows. */
    document.dispatchEvent(new CustomEvent("rides:filter"));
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
