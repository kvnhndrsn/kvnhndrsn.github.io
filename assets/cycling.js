/* Cycling page — tiny vanilla JS: table sorting + year filter + heatmap clicks. */
(function () {
  var table = document.getElementById("ride-table");
  var heatmap = document.querySelector(".heatmap");
  var yearFilter = document.getElementById("year-filter");

  function initSort() {
    if (!table) return;

    function sortBy(th) {
      var key = th.dataset.sort;
      var dir;
      if (th.classList.contains("sorted-asc")) dir = "desc";
      else if (th.classList.contains("sorted-desc")) dir = "asc";
      else dir = th.dataset.default || "asc";

      table.querySelectorAll("th.sortable").forEach(function (h) {
        h.classList.remove("sorted-asc", "sorted-desc");
        h.setAttribute("aria-sort", "none");
      });
      th.classList.add("sorted-" + dir);
      th.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");

      var rows = Array.prototype.slice.call(table.tBodies[0].rows);
      var idx = th.cellIndex;
      rows.sort(function (a, b) {
        var av = a.cells[idx].dataset.value || "";
        var bv = b.cells[idx].dataset.value || "";
        var cmp =
          key === "date"
            ? av.localeCompare(bv)
            : parseFloat(av) - parseFloat(bv);
        return dir === "desc" ? -cmp : cmp;
      });
      rows.forEach(function (r) {
        table.tBodies[0].appendChild(r);
      });
    }

    table.querySelectorAll("th.sortable").forEach(function (th) {
      th.addEventListener("click", function () {
        sortBy(th);
      });
      th.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        sortBy(th);
      });
    });
  }

  /* The table's footer total follows whatever the year filter is showing,
     so the numbers never claim more than the rows above them. */
  function updateTotals() {
    if (!table || !table.tFoot) return;
    var km = 0;
    var sec = 0;
    var elev = 0;
    var top = 0;
    var n = 0;
    Array.prototype.forEach.call(table.tBodies[0].rows, function (r) {
      if (r.style.display === "none") return;
      n++;
      km += parseFloat(r.cells[1].dataset.value) || 0;
      elev += parseFloat(r.cells[2].dataset.value) || 0;
      top = Math.max(top, parseFloat(r.cells[4].dataset.value) || 0);
      sec += parseFloat(r.cells[7].dataset.value) || 0;
    });

    function set(key, value) {
      var el = table.tFoot.querySelector('[data-total="' + key + '"]');
      if (el) el.textContent = value;
    }
    set("dist", Math.round(km).toLocaleString());
    set("elev", Math.round(elev).toLocaleString());
    set("speed", sec ? (km / (sec / 3600)).toFixed(1) : "\u2014");
    set("maxspeed", top ? top.toFixed(1) : "\u2014");
    set("pace", km ? (sec / 60 / km).toFixed(1) : "\u2014");
    set("time", (sec / 3600).toFixed(1));

    var label = table.tFoot.querySelector(".c-total");
    if (label) {
      var active = yearFilter && yearFilter.querySelector(".year-btn.active");
      var scope = !active || active.dataset.year === "Total" ? "Total" : active.dataset.year;
      label.textContent = scope + " \u00b7 " + n + " ride" + (n === 1 ? "" : "s");
    }
  }

  function initYearFilter() {
    if (!yearFilter || !table) return;
    /* Chips carry their own totals, so a quick look never needs the table. */
    yearFilter.addEventListener("click", function (e) {
      var btn = e.target.closest(".year-btn");
      if (!btn) return;
      yearFilter
        .querySelectorAll(".year-btn")
        .forEach(function (b) {
          b.classList.remove("active");
        });
      btn.classList.add("active");
      var year = btn.dataset.year;
      Array.prototype.forEach.call(table.tBodies[0].rows, function (r) {
        r.style.display =
          year === "Total" || r.dataset.year === year ? "" : "none";
      });
      updateTotals();
    });
  }

  function initHeatmap() {
    if (!heatmap || !table) return;
    heatmap.addEventListener("click", function (e) {
      var rect = e.target.closest("rect[data-date]");
      if (!rect || !rect.dataset.date) return;
      var date = rect.dataset.date;
      var already = heatmap.dataset.active === date;
      heatmap.dataset.active = already ? "" : date;
      Array.prototype.forEach.call(table.tBodies[0].rows, function (r) {
        r.classList.toggle("highlight", !already && r.dataset.date === date);
      });
    });
  }

  initSort();
  initYearFilter();
  initHeatmap();
  updateTotals();

  /* The map's year chips filter the same rows, so it announces them too. */
  document.addEventListener("rides:filter", updateTotals);
})();
