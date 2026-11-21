#!/usr/bin/env python3
"""Convert raw GPX ride files into _data/rides.json for the 11ty cycling page.

Usage:
    python scripts/gpx_to_rides.py --gpx-dir GPX_OUT --out _data/rides.json

Parses every GPX track with gpxpy, keeps the same moving-time/pause logic the
old pipeline used, and emits a small ride summary (metrics + a simplified
trace for inline SVG route icons).
"""

import argparse
import json
import math
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import gpxpy.gpx

LOCAL_TZ = ZoneInfo("America/Regina")
MAX_TRACE_POINTS = 400


def local_datetime(spot_time):
    """Return the ride's local start datetime (America/Regina, UTC-6, no DST)."""
    if spot_time is None:
        return None
    if spot_time.tzinfo is not None:
        return spot_time
    return spot_time.replace(tzinfo=timezone.utc).astimezone(LOCAL_TZ)


def all_points(gpx):
    return [p for t in gpx.tracks for s in t.segments for p in s.points
            if p.latitude is not None and p.longitude is not None]


def simplify(points, n=MAX_TRACE_POINTS):
    if len(points) <= n:
        return points
    step = (len(points) - 1) / (n - 1)
    return [points[int(i * step)] for i in range(n)]


def map_track(points, tol_m=12.0):
    """Douglas-Peucker track for the /cycling/ map, as [lon, lat] pairs.

    The table icons use a fixed-size trace; the map needs real geometry, so
    keep enough detail to follow streets at city zoom without shipping every
    raw GPS fix. Tolerance is in metres, so the result is zoom-independent.
    """
    if len(points) < 3:
        return [[round(p.longitude, 5), round(p.latitude, 5)] for p in points]

    kx = M_PER_DEG * math.cos(math.radians(points[0].latitude))
    xy = [(p.longitude * kx, p.latitude * M_PER_DEG) for p in points]

    keep = [False] * len(xy)
    keep[0] = keep[-1] = True
    stack = [(0, len(xy) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = xy[a]
        dx, dy = xy[b][0] - ax, xy[b][1] - ay
        seg2 = dx * dx + dy * dy
        best, best_i = 0.0, -1
        for i in range(a + 1, b):
            px, py = xy[i]
            if seg2 == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / seg2
                t = 0.0 if t < 0 else (1.0 if t > 1 else t)
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > best:
                best, best_i = d, i
        if best_i > -1 and best > tol_m:
            keep[best_i] = True
            stack.append((a, best_i))
            stack.append((best_i, b))

    return [[round(points[i].longitude, 5), round(points[i].latitude, 5)]
            for i, k in enumerate(keep) if k]


M_PER_DEG = 111320.0
R_EARTH_M = 6371000.0
STOPPED_KMH = 1.0
IGNORE_TOP_SPEED_PERCENTILES = 0.05


def haversine_m(p1, p2):
    """Great-circle distance between two GPX points in metres (2D)."""
    from math import asin, cos, radians, sin, sqrt
    la1, lo1, la2, lo2 = map(radians,
                             (p1.latitude, p1.longitude,
                              p2.latitude, p2.longitude))
    dla, dlo = la2 - la1, lo2 - lo1
    a = sin(dla / 2) ** 2 + cos(la1) * cos(la2) * sin(dlo / 2) ** 2
    return 2 * R_EARTH_M * asin(sqrt(a))


def max_speed_with_point(points):
    """Gpxpy-style top speed (95th percentile of per-segment speeds, with
    outlier distances filtered) plus the [lat, lon] where it happened.

    Gpxpy's max_speed is an extreme-tolerant statistic, not the raw maximum
    between two GPS fixes, so this replicates it instead of chasing jitter.
    Returns (speed_kmh, [lat, lon]) of the midpoint of the fastest segment.
    """
    segments = []
    for p1, p2 in zip(points, points[1:]):
        if p1.time is None or p2.time is None:
            continue
        secs = (p2.time - p1.time).total_seconds()
        if secs <= 0:
            continue
        d = haversine_m(p1, p2)
        if d is None or d <= 0:
            continue
        speed_kmh = d / secs * 3.6
        if speed_kmh <= STOPPED_KMH:
            continue
        segments.append((speed_kmh, d, p1, p2))
    if not segments:
        return None, None

    size = len(segments)
    distances = [s[1] for s in segments]
    avg_d = sum(distances) / size
    sd = math.sqrt(sum((d - avg_d) ** 2 for d in distances) / size)
    filtered = [s for s in segments if abs(s[1] - avg_d) <= sd * 1.5]
    if not filtered:
        return None, None
    speeds = sorted(s[0] for s in filtered)
    index = int(len(speeds) * (1 - IGNORE_TOP_SPEED_PERCENTILES))
    if index >= len(speeds):
        index = -1
    top = speeds[index]
    for speed_kmh, d, p1, p2 in filtered:
        if speed_kmh == top:
            return top, [(p1.latitude + p2.latitude) / 2,
                         (p1.longitude + p2.longitude) / 2]
    return top, None


def elevation_gain(points, win=15, min_delta=0.25, min_dx=2.0):
    """Sum positive elevation changes on a smoothed series.

    Phone GPS elevation is extremely noisy; a moving average plus a minimum
    horizontal step between samples keeps the totals in the tens-of-metres
    range for flat city riding instead of summing pure jitter.
    """
    n = len(points)
    smooth = [None] * n
    for i in range(n):
        lo, hi = max(0, i - win // 2), min(n, i + win // 2 + 1)
        es = [p.elevation for p in points[lo:hi] if p.elevation is not None]
        if es:
            smooth[i] = sum(es) / len(es)

    gain = 0.0
    prev_elev = prev_lat = prev_lon = None
    for p, e in zip(points, smooth):
        if e is None:
            prev_elev = prev_lat = prev_lon = None
            continue
        if prev_elev is not None:
            dlat = (p.latitude - prev_lat) * M_PER_DEG
            dlon = (p.longitude - prev_lon) * M_PER_DEG * 0.64
            dx = (dlat * dlat + dlon * dlon) ** 0.5
            d = e - prev_elev
            if dx > min_dx and min_delta < d <= 100:
                gain += d
        prev_elev, prev_lat, prev_lon = e, p.latitude, p.longitude
    return gain


def ride_name(gpx, fp):
    for t in gpx.tracks:
        if t.name:
            return t.name
    parts = fp.stem.split("_", 3)
    tail = parts[-1].replace("_", " ") if len(parts) > 3 else fp.stem
    if "T" in tail or tail.lstrip("-").replace(".", "", 1).replace(" ", "").isdigit():
        return None
    return tail


def ride_from_file(fp):
    gpx = gpxpy.parse(open(fp, encoding="utf-8", errors="ignore"))
    pts = all_points(gpx)
    if len(pts) < 2:
        return None, None

    start = local_datetime(pts[0].time)
    distance_km = gpx.length_2d() / 1000.0
    moving = gpx.get_moving_data()
    moving_time_s = moving.moving_time
    avg_speed_kmh = (distance_km / moving_time_s * 3600.0) if moving_time_s else None
    max_speed_kmh, max_speed_point = max_speed_with_point(pts)
    pace_min_km = (moving_time_s / 60.0 / distance_km) if (moving_time_s and distance_km) else None

    # Traces only feed the 100x100 route icons, so 1 m precision is plenty.
    trace = [[round(p.latitude, 5), round(p.longitude, 5)]
             for p in simplify(pts)]

    return {
        "date": start.date().isoformat() if start else None,
        "name": ride_name(gpx, fp),
        "distance_km": round(distance_km, 2),
        "moving_time_s": int(moving_time_s),
        "avg_speed_kmh": round(avg_speed_kmh, 1) if avg_speed_kmh else None,
        "max_speed_kmh": round(max_speed_kmh, 1) if max_speed_kmh else None,
        "max_speed_point": max_speed_point,
        "pace_min_km": round(pace_min_km, 1) if pace_min_km else None,
        "elevation_gain_m": round(elevation_gain(pts), 1),
        "trace": trace,
    }, map_track(pts)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--gpx-dir", type=Path, default=Path("GPX_OUT"))
    ap.add_argument("--out", type=Path, default=Path("_data/rides.json"))
    ap.add_argument("--map-out", type=Path,
                    default=Path("assets/rides-map.json"),
                    help="track geometry for the /cycling/ map")
    args = ap.parse_args()

    rides, tracks = [], []
    for fp in sorted(args.gpx_dir.glob("*.gpx")):
        try:
            ride, track = ride_from_file(fp)
        except Exception as e:
            print(f"  skipping {fp.name}: {e}")
            continue
        if ride:
            rides.append(ride)
            tracks.append(track)

    order = sorted(range(len(rides)), key=lambda i: rides[i]["date"] or "",
                   reverse=True)
    rides = [rides[i] for i in order]
    tracks = [tracks[i] for i in order]

    generated = datetime.now(LOCAL_TZ).strftime("%Y-%m-%d %H:%M")
    payload = {"generated": generated, "rides": rides}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2) + "\n")
    print(f"wrote {len(rides)} rides -> {args.out}")

    # Same order as _data/rides.json, so a table row's data-ride-idx and the
    # map feature's idx refer to the same ride.
    # Bright, high-chroma ride colours: they sit on top of a dark casing
    # layer so they stay legible over any basemap.
    RIDE_COLORS = [
        "#a78bfa", "#60a5fa", "#22d3ee", "#34d399", "#fbbf24",
        "#f87171", "#f472b6", "#c084fc", "#818cf8", "#2dd4bf",
        "#4ade80", "#facc15", "#fb7185", "#e879f9", "#8b5cf6",
    ]
    map_rides = []
    for idx, (ride, track) in enumerate(zip(rides, tracks)):
        map_rides.append({
            "idx": idx,
            "date": ride["date"],
            "distance_km": ride["distance_km"],
            "avg_speed_kmh": ride["avg_speed_kmh"],
            "elevation_gain_m": ride["elevation_gain_m"],
            "color": RIDE_COLORS[idx % len(RIDE_COLORS)],
            "coords": track,
        })
    args.map_out.parent.mkdir(parents=True, exist_ok=True)
    args.map_out.write_text(
        json.dumps({"generated": generated, "rides": map_rides},
                   separators=(",", ":")) + "\n"
    )
    print(f"wrote map tracks -> {args.map_out}")


if __name__ == "__main__":
    main()