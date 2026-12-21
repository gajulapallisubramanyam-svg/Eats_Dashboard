#!/usr/bin/env python3
"""Eats Delivery Ops dashboard — Flask API + UI."""

from __future__ import annotations

import csv
import os
from collections import defaultdict
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

try:
    from dotenv import load_dotenv
except ImportError:
    # Fall back to a minimal .env reader when python-dotenv is not installed.
    def load_dotenv(path):
        try:
            text = Path(path).read_text(encoding="utf-8")
        except OSError:
            return
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            os.environ.setdefault(key.strip(), value.strip().strip("'\""))


load_dotenv(Path(__file__).resolve().parent / ".env")

DATA_DIR = Path(__file__).resolve().parent
DAY_ORDER = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]
MEAL_KEYS = (
    ("breakfast", "orders_breakfast", "atd_breakfast"),
    ("lunch", "orders_lunch", "atd_lunch"),
    ("dinner", "orders_dinner", "atd_dinner"),
    ("late_night", "orders_late_night", "atd_late_night"),
)

app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)
# Without debug, Flask caches templates and static files for the life of the
# process. Pick up edits without a restart.
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0

ROWS: list[dict] = []
META: dict = {}
SAMPLE_RESTAURANTS: list[dict] = []


def _f(value, default=0.0) -> float:
    if value is None or value == "":
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _load_csv(name: str) -> list[dict]:
    with open(DATA_DIR / name, newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def load_data() -> None:
    global ROWS, META
    courier = {
        (r["date"], r["city_id"]): r for r in _load_csv("courier_daily.csv")
    }
    restaurants = {
        (r["date"], r["city_id"]): r
        for r in _load_csv("restaurant_daily.csv")
    }
    rows = []
    for trip in _load_csv("orders_daily.csv"):
        key = (trip["date"], trip["city_id"])
        c = courier.get(key, {})
        r = restaurants.get(key, {})
        rows.append(
            {
                "date": trip["date"],
                "day_of_week": trip["day_of_week"],
                "city_id": trip["city_id"],
                "city_name": trip["city_name"],
                "country": trip["country"],
                "mega_region": trip["mega_region"],
                "orders": _f(trip.get("completed_orders")),
                "atd": _f(trip.get("avg_delivery_time_minutes")),
                "gmv": _f(trip.get("gross_bookings_usd")),
                "aov": _f(trip.get("avg_order_value_usd")),
                "orders_breakfast": _f(trip.get("orders_breakfast")),
                "orders_lunch": _f(trip.get("orders_lunch")),
                "orders_dinner": _f(trip.get("orders_dinner")),
                "orders_late_night": _f(trip.get("orders_late_night")),
                "atd_breakfast": _f(trip.get("atd_breakfast_minutes")),
                "atd_lunch": _f(trip.get("atd_lunch_minutes")),
                "atd_dinner": _f(trip.get("atd_dinner_minutes")),
                "atd_late_night": _f(trip.get("atd_late_night_minutes")),
                "pct_atd_gt_45": _f(trip.get("pct_orders_atd_gt_45min")),
                "pct_late": _f(trip.get("pct_orders_delivered_late")),
                "utilization": _f(c.get("courier_utilization")),
                "online_couriers": _f(c.get("online_couriers")),
                "supply_hours": _f(c.get("courier_supply_hours")),
                "on_trip_hours": _f(c.get("courier_on_trip_hours")),
                "trips_per_hour": _f(c.get("trips_per_online_hour")),
                "online_restaurants": _f(r.get("online_restaurants")),
                "active_merchants": _f(r.get("active_merchants_with_order")),
                "orders_per_restaurant": _f(r.get("avg_orders_per_restaurant")),
                "restaurant_online_ratio": _f(r.get("restaurant_online_ratio")),
                "pct_zero_orders": _f(r.get("pct_restaurants_with_zero_orders")),
            }
        )

    ROWS = rows
    dates = sorted({r["date"] for r in rows})
    countries_by_mega: dict[str, set] = defaultdict(set)
    cities_by_mega: dict[str, set] = defaultdict(set)
    cities_by_country: dict[str, set] = defaultdict(set)
    city_country = {}
    city_mega = {}
    for r in rows:
        countries_by_mega[r["mega_region"]].add(r["country"])
        cities_by_mega[r["mega_region"]].add(r["city_name"])
        cities_by_country[r["country"]].add(r["city_name"])
        city_country[r["city_name"]] = r["country"]
        city_mega[r["city_name"]] = r["mega_region"]

    city_orders: dict[str, float] = defaultdict(float)
    for r in rows:
        city_orders[r["city_name"]] += r["orders"]
    top_cities = [name for name, _ in sorted(city_orders.items(), key=lambda kv: kv[1], reverse=True)]

    META = {
        "min_date": dates[0] if dates else "",
        "max_date": dates[-1] if dates else "",
        "mega_regions": sorted({r["mega_region"] for r in rows}),
        "countries": sorted({r["country"] for r in rows}),
        "cities": sorted({r["city_name"] for r in rows}),
        "top_cities": top_cities,
        "days": DAY_ORDER,
        "countries_by_mega": {k: sorted(v) for k, v in countries_by_mega.items()},
        "cities_by_mega": {k: sorted(v) for k, v in cities_by_mega.items()},
        "cities_by_country": {k: sorted(v) for k, v in cities_by_country.items()},
        "city_country": city_country,
        "city_mega": city_mega,
        "row_count": len(rows),
    }
    _load_sample_restaurants()


def _load_sample_restaurants() -> None:
    global SAMPLE_RESTAURANTS
    path = DATA_DIR / "static" / "data" / "sample_restaurants.csv"
    SAMPLE_RESTAURANTS = []
    if not path.exists():
        return
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            SAMPLE_RESTAURANTS.append(
                {
                    "city": row.get("city") or "",
                    "country": row.get("country") or "",
                    "mega_region": row.get("mega_region") or "",
                    "restaurant_name": row.get("restaurant_name") or "",
                    "cuisine": row.get("cuisine") or "",
                    "is_open": int(_f(row.get("is_open"), 1)),
                    "orders": _f(row.get("orders")),
                    "gmv_usd": _f(row.get("gmv_usd")),
                    "aov_usd": _f(row.get("aov_usd")),
                    "atd_min": _f(row.get("atd_min")),
                    "sla_pct": _f(row.get("sla_pct")),
                    "cancel_pct": _f(row.get("cancel_pct")),
                    "rating": _f(row.get("rating")),
                    "idle_flag": int(_f(row.get("idle_flag"))),
                    "segment": row.get("segment") or "Watch",
                }
            )


def _filter_sample_restaurants() -> list[dict]:
    mega = request.args.get("mega_region") or "All"
    country = request.args.get("country") or "All"
    city = request.args.get("city") or "All"
    rows = []
    for r in SAMPLE_RESTAURANTS:
        if mega != "All" and r["mega_region"] != mega:
            continue
        if country != "All" and r["country"] != country:
            continue
        if city != "All" and r["city"] != city:
            continue
        rows.append(r)
    if city != "All" or not rows:
        rows.sort(key=lambda x: (x["segment"] != "Fix", x["segment"] != "Invest", -x["orders"]))
        return rows
    invest = sorted(
        [r for r in rows if r["segment"] == "Invest"],
        key=lambda x: -x["orders"],
    )[:8]
    fix = sorted(
        [r for r in rows if r["segment"] == "Fix"],
        key=lambda x: (-x["sla_pct"], -x["idle_flag"], x["orders"]),
    )[:8]
    seen = set()
    out = []
    for r in invest + fix:
        key = (r["city"], r["restaurant_name"])
        if key in seen:
            continue
        seen.add(key)
        out.append(r)
    return out


def _compact_money(value: float) -> str:
    if value >= 1_000_000_000:
        return f"${value / 1_000_000_000:.2f}B"
    if value >= 1_000_000:
        return f"${value / 1_000_000:.0f}M"
    if value >= 1_000:
        return f"${value / 1_000:.0f}K"
    return f"${value:,.0f}"


def _loc(city: dict) -> str:
    name = city.get("city") or ""
    country = city.get("country") or ""
    if name and country:
        return f"{name}, {country}"
    return name or country


def _shot(
    id: str,
    title: str,
    issue: str,
    where: str,
    fix: str,
    tone: str,
    number: str = "",
    country: str = "",
    number_label: str = "",
) -> dict:
    severity = {"alert": 3, "watch": 2, "info": 1, "good": 0}.get(tone, 1)
    return {
        "id": id,
        "title": title,
        "question": title,
        "issue": issue,
        "where": where,
        "country": country,
        "fix": fix,
        "action": fix,
        "metric": number or where,
        "number": number,
        "number_label": number_label,
        "detail": issue,
        "tone": tone,
        "severity": severity,
    }


def _objectives(
    kpis: dict,
    cities: list[dict],
    meals: dict,
    compare: dict,
    samples: list[dict] | None = None,
) -> list[dict]:
    if not cities:
        return []
    recovery = sorted(
        cities,
        key=lambda c: (c["gmv"] * (c["sla_breach"] + 0.01) * (c["atd"] / 30)),
        reverse=True,
    )[0]
    waste = max(cities, key=lambda c: c.get("pct_zero_orders", 0))
    richest = max(cities, key=lambda c: c["aov"])
    slowest = max(cities, key=lambda c: c["atd"])
    aovs = sorted(c["aov"] for c in cities)
    median_aov = aovs[len(aovs) // 2]
    volume_pool = [c for c in cities if c["aov"] <= median_aov] or cities
    volume = max(volume_pool, key=lambda c: c["gmv"])
    peak_meal = max(meals["mix"], key=meals["mix"].get) if meals.get("mix") else "dinner"
    sla = kpis.get("sla_breach", 0)
    util = kpis.get("utilization", 0)
    we = compare.get("weekend") or {}
    wd = compare.get("weekday") or {}
    samples = samples or []
    tight3 = _tightest_cities(cities)[:3]
    promo_hot = [
        c
        for c in cities
        if c.get("sla_breach", 0) >= 0.05 and c.get("utilization", 0) >= 0.78
    ]

    idle = waste.get("pct_zero_orders", 0)
    peak_label = peak_meal.replace("_", " ").title()
    we_atd = we.get("atd", 0)
    wd_atd = wd.get("atd", 0)

    late_gb = recovery["gmv"] * recovery["sla_breach"]
    network_late_gb = kpis.get("gmv", 0) * sla
    recover_num = _compact_money(late_gb)
    recover_label = (
        f"est. GB on trips over 45 min · network {_compact_money(network_late_gb)}"
    )
    recover_place = _loc(recovery)
    if recovery["sla_breach"] >= 0.05:
        recover = _shot(
            "recover",
            "GMV at risk",
            f"Trips are late on a large book ({recovery['sla_breach'] * 100:.1f}% over 45 min, {recovery['atd']:.0f} min).",
            recover_place,
            f"Staff {recovery['city']} at dinner and weekend before growing bookings.",
            "alert",
            recover_num,
            recovery.get("country") or "",
            recover_label,
        )
    else:
        recover = _shot(
            "recover",
            "GMV at risk",
            "No issue — this city is the biggest book, not the latest.",
            recover_place,
            f"Watch {recovery['city']}. Do not treat it as a recovery city this week.",
            "watch",
            recover_num,
            recovery.get("country") or "",
            recover_label,
        )

    slow_num = f"{slowest['atd']:.0f} min"
    slow_place = _loc(slowest)
    if slowest["atd"] >= 38:
        slow = _shot(
            "slowest",
            "Slowest city",
            f"Eaters wait too long ({slowest['atd']:.0f} min average).",
            slow_place,
            f"Kitchen and rider handoff in {slowest['city']} at dinner.",
            "alert" if slowest["atd"] >= 42 else "watch",
            slow_num,
            slowest.get("country") or "",
        )
    else:
        slow = _shot(
            "slowest",
            "Slowest city",
            "No issue — slowest city is still in an acceptable range.",
            slow_place,
            f"Keep {slowest['city']} on watch. Do not add all-day hiring.",
            "good",
            slow_num,
            slowest.get("country") or "",
        )

    value_num = f"${richest['aov']:.2f}"
    if promo_hot:
        names = ", ".join(_loc(c) for c in promo_hot[:3])
        countries = ", ".join(dict.fromkeys(c.get("country") or "" for c in promo_hot[:3] if c.get("country")))
        value = _shot(
            "value",
            "Price / value",
            "Do not promo. Trips are late and riders are already busy.",
            names,
            f"Freeze promos in {', '.join(c['city'] for c in promo_hot[:3])} this week. Grow {richest['city']} (high-value basket ${richest['aov']:.2f}). Volume sits in {volume['city']}.",
            "alert",
            value_num,
            countries,
        )
    else:
        value = _shot(
            "value",
            "Price / value",
            "No promo freeze — on-time still holds.",
            f"{_loc(richest)} vs {_loc(volume)}",
            f"Grow high-value {richest['city']} this week (${richest['aov']:.2f} basket). Treat {volume['city']} as volume, not a promo dump.",
            "info",
            value_num,
            f"{richest.get('country') or ''} / {volume.get('country') or ''}".strip(" /"),
        )

    peak_num = f"{meals['mix'].get(peak_meal, 0) * 100:.0f}%"
    weekend_num = f"{we_atd:.0f} vs {wd_atd:.0f} min"
    if we_atd > wd_atd + 1:
        peak = _shot(
            "peak",
            "Peak window",
            f"{peak_label} is the peak and weekend is slower than weekday.",
            f"{peak_label} + weekend",
            f"Staff {peak_label.lower()} and weekend this week. Peak playbook, not all-day hiring.",
            "watch",
            peak_num,
        )
        weekend = _shot(
            "weekend",
            "Weekend vs weekday",
            f"Weekend trips are slower ({we_atd:.0f} min vs weekday {wd_atd:.0f} min).",
            "Weekend",
            "Staff weekend like dinner peak this week. Do not run a weekday roster on Saturday.",
            "alert",
            weekend_num,
        )
    else:
        peak = _shot(
            "peak",
            "Peak window",
            f"No weekend slowdown. {peak_label} still takes {meals['mix'].get(peak_meal, 0) * 100:.0f}% of orders.",
            peak_label,
            f"Staff {peak_label.lower()} first this week. Weekday and weekend speed are similar.",
            "info",
            peak_num,
        )
        weekend = _shot(
            "weekend",
            "Weekend vs weekday",
            "No issue — weekend speed matches weekday.",
            "Weekend",
            "Keep the same playbook this week. Do not add a separate weekend hiring wave.",
            "good",
            weekend_num,
        )

    courier_num = f"{util * 100:.0f}% util"
    if util >= 0.78 and sla >= 0.04:
        courier = _shot(
            "courier",
            "Courier supply",
            f"Riders are busy ({util * 100:.0f}%) and trips are late ({sla * 100:.1f}% over 45 min).",
            "Dinner and weekend, network-wide",
            "Add dinner and weekend hours this week. Do not cut supply.",
            "alert",
            courier_num,
        )
    elif sla >= 0.05 and util < 0.70:
        courier = _shot(
            "courier",
            "Courier supply",
            "Trips are late but riders are not fully used — not a rider problem.",
            "Kitchens / ETA, not headcount",
            "Do not add rider hours this week. Kitchen wait and ETA come first.",
            "watch",
            courier_num,
        )
    else:
        courier = _shot(
            "courier",
            "Courier supply",
            "No issue — riders are not the bottleneck this week.",
            "Dinner",
            "Hold supply this week. Shift hours toward dinner if trips get later.",
            "good",
            courier_num,
        )

    if tight3:
        where_tight = ", ".join(_loc(c) for c in tight3)
        bits = []
        hot_tight = False
        for c in tight3:
            late = c.get("sla_breach", 0) >= 0.04 and c.get("utilization", 0) >= 0.78
            if late:
                hot_tight = True
                bits.append(f"{c['city']}: add dinner/weekend hours")
            elif c.get("sla_breach", 0) >= 0.05:
                bits.append(f"{c['city']}: not a rider problem — check kitchens")
            else:
                bits.append(f"{c['city']}: hold hours")
        tight = _shot(
            "tight",
            "Tightest 3 cities",
            "Riders are stretched in the busiest markets." if hot_tight else "These cities are the busiest. No late-trip emergency.",
            where_tight,
            "; ".join(bits) + " this week.",
            "alert" if hot_tight else "watch",
            f"{tight3[0].get('utilization', 0) * 100:.0f}% busy",
            ", ".join(dict.fromkeys(c.get("country") or "" for c in tight3 if c.get("country"))),
        )
    else:
        tight = _shot(
            "tight",
            "Tightest 3 cities",
            "No issue — not enough city data.",
            "This filter",
            "Widen the city filter.",
            "info",
            "—",
        )

    merchant_num = f"{idle * 100:.0f}% idle"
    merchant_place = _loc(waste)
    if idle >= 0.25:
        merchant = _shot(
            "merchant",
            "Coverage waste",
            f"{idle * 100:.0f}% of open kitchens got zero orders.",
            merchant_place,
            f"Clean idle coverage in {waste['city']} this week. Do not add more of the same mix.",
            "watch" if idle < 0.35 else "alert",
            merchant_num,
            waste.get("country") or "",
        )
    else:
        merchant = _shot(
            "merchant",
            "Coverage waste",
            "No issue — open kitchens are converting.",
            merchant_place,
            "Grow selection carefully this week. Choose, don’t spray.",
            "good",
            merchant_num,
            waste.get("country") or "",
        )

    invest = next((r for r in samples if r.get("segment") == "Invest"), None)
    fix_row = next((r for r in samples if r.get("segment") == "Fix"), None)
    if invest and fix_row:
        choose = _shot(
            "choose",
            "Restaurant choice",
            f"Sample only — {fix_row['restaurant_name']} is lacking; {invest['restaurant_name']} is good.",
            f"{fix_row['city']}, {fix_row.get('country') or ''} / {invest['city']}, {invest.get('country') or ''}".replace(" ,", ",").strip(" /"),
            f"{fix_row['restaurant_name']} is lacking; {invest['restaurant_name']} is worth growing. Not from the production extract.",
            "watch",
            "Sample",
            f"{fix_row.get('country') or ''} / {invest.get('country') or ''}".strip(" /"),
        )
    elif samples:
        first = samples[0]
        choose = _shot(
            "choose",
            "Restaurant choice",
            "Sample restaurants only — not from the production extract.",
            first.get("city") or "Sample cities",
            "Open Restaurants and use Invest / Watch / Review. Do not treat names as production.",
            "info",
            "Sample",
        )
    else:
        choose = _shot(
            "choose",
            "Restaurant choice",
            "No sample stores in this city filter.",
            "Sample list",
            "Set city to All, Mumbai, New York, London, São Paulo, or Tokyo.",
            "info",
            "Sample",
        )

    return [recover, slow, value, peak, weekend, courier, tight, merchant, choose]


def _tightest_cities(cities: list[dict]) -> list[dict]:
    ranked = sorted(cities, key=lambda c: (-c.get("utilization", 0), c.get("supply_per_1k_orders", 0)))
    out = []
    for c in ranked[:5]:
        out.append(
            {
                "city": c["city"],
                "country": c.get("country") or "",
                "utilization": c.get("utilization", 0),
                "supply_per_1k_orders": c.get("supply_per_1k_orders", 0),
                "sla_breach": c.get("sla_breach", 0),
                "atd": c.get("atd", 0),
            }
        )
    return out


def _filter_rows(*, geo: bool = True) -> list[dict]:
    start = request.args.get("start") or META["min_date"]
    end = request.args.get("end") or META["max_date"]
    mega = request.args.get("mega_region") or "All"
    country = request.args.get("country") or "All"
    city = request.args.get("city") or "All"
    dow = request.args.get("day_of_week") or "All"

    out = []
    for r in ROWS:
        if r["date"] < start or r["date"] > end:
            continue
        if dow != "All" and r["day_of_week"] != dow:
            continue
        if geo:
            if mega != "All" and r["mega_region"] != mega:
                continue
            if country != "All" and r["country"] != country:
                continue
            if city != "All" and r["city_name"] != city:
                continue
        out.append(r)
    return out


def _weighted(rows: list[dict], value_key: str, weight_key: str) -> float:
    num = sum(r[value_key] * r[weight_key] for r in rows)
    den = sum(r[weight_key] for r in rows)
    return num / den if den else 0.0


def _ratio(rows: list[dict], num_key: str, den_key: str) -> float:
    num = sum(r[num_key] for r in rows)
    den = sum(r[den_key] for r in rows)
    return num / den if den else 0.0


def _kpis(rows: list[dict]) -> dict:
    if not rows:
        return {
            "orders": 0,
            "gmv": 0,
            "atd": 0,
            "utilization": 0,
            "aov": 0,
            "gb_per_order": 0,
            "active_merchants": 0,
            "online_couriers": 0,
            "trips_per_hour": 0,
            "pct_late": 0,
            "sla_breach": 0,
            "restaurant_util": 0,
            "orders_per_restaurant": 0,
            "supply_hours": 0,
            "idle_hours": 0,
            "supply_per_1k_orders": 0,
            "cities": 0,
            "days": 0,
        }

    daily_merchants: dict[str, float] = defaultdict(float)
    daily_couriers: dict[str, float] = defaultdict(float)
    daily_supply: dict[str, float] = defaultdict(float)
    daily_idle: dict[str, float] = defaultdict(float)
    for r in rows:
        daily_merchants[r["date"]] += r["active_merchants"]
        daily_couriers[r["date"]] += r["online_couriers"]
        daily_supply[r["date"]] += r["supply_hours"]
        daily_idle[r["date"]] += max(r["supply_hours"] - r["on_trip_hours"], 0)

    orders = sum(r["orders"] for r in rows)
    supply_hours = sum(r["supply_hours"] for r in rows)
    return {
        "orders": orders,
        "gmv": sum(r["gmv"] for r in rows),
        "atd": _weighted(rows, "atd", "orders"),
        "utilization": _ratio(rows, "on_trip_hours", "supply_hours"),
        "aov": _weighted(rows, "aov", "orders"),
        "gb_per_order": _ratio(rows, "gmv", "orders"),
        "active_merchants": (
            sum(daily_merchants.values()) / len(daily_merchants) if daily_merchants else 0
        ),
        "online_couriers": (
            sum(daily_couriers.values()) / len(daily_couriers) if daily_couriers else 0
        ),
        "trips_per_hour": _weighted(rows, "trips_per_hour", "supply_hours"),
        "pct_late": _weighted(rows, "pct_late", "orders"),
        "sla_breach": _weighted(rows, "pct_atd_gt_45", "orders"),
        "restaurant_util": _ratio(rows, "active_merchants", "online_restaurants"),
        "orders_per_restaurant": _weighted(rows, "orders_per_restaurant", "online_restaurants"),
        "supply_hours": (
            sum(daily_supply.values()) / len(daily_supply) if daily_supply else 0
        ),
        "idle_hours": sum(daily_idle.values()) / len(daily_idle) if daily_idle else 0,
        "supply_per_1k_orders": (supply_hours / orders * 1000) if orders else 0,
        "cities": len({r["city_name"] for r in rows}),
        "days": len({r["date"] for r in rows}),
    }


def _timeseries(rows: list[dict]) -> dict:
    buckets: dict[str, list] = defaultdict(list)
    for r in rows:
        buckets[r["date"]].append(r)

    dates = sorted(buckets)
    series = {
        "dates": dates,
        "orders": [],
        "gmv": [],
        "atd": [],
        "utilization": [],
        "pct_late": [],
        "online_couriers": [],
        "active_merchants": [],
        "aov": [],
        "trips_per_hour": [],
        "online_restaurants": [],
        "pct_zero_orders": [],
        "sla_breach": [],
        "restaurant_util": [],
        "orders_per_restaurant": [],
        "supply_hours": [],
        "on_trip_hours": [],
        "idle_hours": [],
        "supply_per_1k_orders": [],
        "gb_per_order": [],
        "orders_breakfast": [],
        "orders_lunch": [],
        "orders_dinner": [],
        "orders_late_night": [],
    }
    for d in dates:
        group = buckets[d]
        orders = sum(r["orders"] for r in group)
        supply = sum(r["supply_hours"] for r in group)
        on_trip = sum(r["on_trip_hours"] for r in group)
        series["orders"].append(round(orders, 1))
        series["gmv"].append(round(sum(r["gmv"] for r in group), 2))
        series["atd"].append(round(_weighted(group, "atd", "orders"), 2))
        series["utilization"].append(round(_ratio(group, "on_trip_hours", "supply_hours"), 4))
        series["pct_late"].append(round(_weighted(group, "pct_late", "orders"), 4))
        series["online_couriers"].append(round(sum(r["online_couriers"] for r in group), 1))
        series["active_merchants"].append(round(sum(r["active_merchants"] for r in group), 1))
        series["aov"].append(round(_weighted(group, "aov", "orders"), 2))
        series["trips_per_hour"].append(
            round(_weighted(group, "trips_per_hour", "supply_hours"), 2)
        )
        series["online_restaurants"].append(
            round(sum(r["online_restaurants"] for r in group), 1)
        )
        series["pct_zero_orders"].append(
            round(_weighted(group, "pct_zero_orders", "online_restaurants"), 4)
        )
        series["sla_breach"].append(round(_weighted(group, "pct_atd_gt_45", "orders"), 4))
        series["restaurant_util"].append(
            round(_ratio(group, "active_merchants", "online_restaurants"), 4)
        )
        series["orders_per_restaurant"].append(
            round(_weighted(group, "orders_per_restaurant", "online_restaurants"), 2)
        )
        series["supply_hours"].append(round(supply, 1))
        series["on_trip_hours"].append(round(on_trip, 1))
        series["idle_hours"].append(round(max(supply - on_trip, 0), 1))
        series["supply_per_1k_orders"].append(
            round((supply / orders * 1000) if orders else 0, 2)
        )
        series["gb_per_order"].append(round(_ratio(group, "gmv", "orders"), 2))
        series["orders_breakfast"].append(round(sum(r["orders_breakfast"] for r in group), 0))
        series["orders_lunch"].append(round(sum(r["orders_lunch"] for r in group), 0))
        series["orders_dinner"].append(round(sum(r["orders_dinner"] for r in group), 0))
        series["orders_late_night"].append(round(sum(r["orders_late_night"] for r in group), 0))
    return series


def _by_city(rows: list[dict]) -> list[dict]:
    buckets: dict[str, list] = defaultdict(list)
    for r in rows:
        buckets[r["city_name"]].append(r)

    out = []
    for city, group in buckets.items():
        out.append(
            {
                "city": city,
                "country": group[0]["country"],
                "mega_region": group[0]["mega_region"],
                "orders": round(sum(r["orders"] for r in group), 0),
                "gmv": round(sum(r["gmv"] for r in group), 2),
                "atd": round(_weighted(group, "atd", "orders"), 2),
                "utilization": round(_ratio(group, "on_trip_hours", "supply_hours"), 4),
                "aov": round(_ratio(group, "gmv", "orders"), 2),
                "pct_late": round(_weighted(group, "pct_late", "orders"), 4),
                "sla_breach": round(_weighted(group, "pct_atd_gt_45", "orders"), 4),
                "restaurant_util": round(
                    _ratio(group, "active_merchants", "online_restaurants"), 4
                ),
                "orders_per_restaurant": round(
                    _weighted(group, "orders_per_restaurant", "online_restaurants"), 2
                ),
                "supply_per_1k_orders": round(
                    (
                        sum(r["supply_hours"] for r in group)
                        / max(sum(r["orders"] for r in group), 1)
                        * 1000
                    ),
                    2,
                ),
                "gb_per_order": round(_ratio(group, "gmv", "orders"), 2),
                "trips_per_hour": round(_weighted(group, "trips_per_hour", "supply_hours"), 2),
                "pct_zero_orders": round(
                    _weighted(group, "pct_zero_orders", "online_restaurants"), 4
                ),
                "active_merchants": round(
                    sum(r["active_merchants"] for r in group) / max(len({x["date"] for x in group}), 1),
                    1,
                ),
            }
        )
    out.sort(key=lambda x: x["orders"], reverse=True)
    return out


def _by_dow(rows: list[dict]) -> list[dict]:
    buckets: dict[str, list] = defaultdict(list)
    for r in rows:
        buckets[r["day_of_week"]].append(r)
    out = []
    for day in DAY_ORDER:
        group = buckets.get(day, [])
        if not group:
            out.append(
                {
                    "day": day,
                    "orders": 0,
                    "gmv": 0,
                    "atd": 0,
                    "utilization": 0,
                    "sla_breach": 0,
                    "breakfast": 0,
                    "lunch": 0,
                    "dinner": 0,
                    "late_night": 0,
                }
            )
            continue
        out.append(
            {
                "day": day,
                "orders": round(sum(r["orders"] for r in group), 0),
                "gmv": round(sum(r["gmv"] for r in group), 2),
                "atd": round(_weighted(group, "atd", "orders"), 2),
                "utilization": round(_ratio(group, "on_trip_hours", "supply_hours"), 4),
                "sla_breach": round(_weighted(group, "pct_atd_gt_45", "orders"), 4),
                "breakfast": round(sum(r["orders_breakfast"] for r in group), 0),
                "lunch": round(sum(r["orders_lunch"] for r in group), 0),
                "dinner": round(sum(r["orders_dinner"] for r in group), 0),
                "late_night": round(sum(r["orders_late_night"] for r in group), 0),
            }
        )
    return out


def _meals(rows: list[dict]) -> dict:
    orders = {}
    atd = {}
    for label, order_key, atd_key in MEAL_KEYS:
        orders[label] = round(sum(r[order_key] for r in rows), 0)
        atd[label] = round(_weighted(rows, atd_key, order_key), 2)
    total = sum(orders.values())
    mix = {k: round((v / total) if total else 0, 4) for k, v in orders.items()}
    gmv = sum(r["gmv"] for r in rows)
    return {
        "orders": orders,
        "atd": atd,
        "mix": mix,
        "gmv": {k: round(gmv * mix[k], 2) for k in orders},
    }


def _summarize(rows: list[dict]) -> dict:
    if not rows:
        return _kpis([])
    return _kpis(rows)


def _by_region(rows: list[dict]) -> list[dict]:
    buckets: dict[str, list] = defaultdict(list)
    for r in rows:
        buckets[r["mega_region"]].append(r)
    out = []
    for region, group in buckets.items():
        out.append(
            {
                "region": region,
                "orders": round(sum(r["orders"] for r in group), 0),
                "gmv": round(sum(r["gmv"] for r in group), 2),
                "atd": round(_weighted(group, "atd", "orders"), 2),
                "sla_breach": round(_weighted(group, "pct_atd_gt_45", "orders"), 4),
                "utilization": round(_ratio(group, "on_trip_hours", "supply_hours"), 4),
                "aov": round(_ratio(group, "gmv", "orders"), 2),
                "cities": len({r["city_name"] for r in group}),
            }
        )
    out.sort(key=lambda x: x["gmv"], reverse=True)
    return out


def _split_compare(rows: list[dict]) -> dict:
    empty = {"orders": 0, "gmv": 0, "atd": 0, "sla_breach": 0, "utilization": 0, "aov": 0}
    if not rows:
        return {"first_half": empty, "second_half": empty, "weekday": empty, "weekend": empty}

    dates = sorted({r["date"] for r in rows})
    mid = dates[len(dates) // 2]
    first = [r for r in rows if r["date"] < mid]
    second = [r for r in rows if r["date"] >= mid]
    weekday = [r for r in rows if r["day_of_week"] not in ("Saturday", "Sunday")]
    weekend = [r for r in rows if r["day_of_week"] in ("Saturday", "Sunday")]

    def pack(group):
        kpi = _summarize(group)
        return {
            "orders": kpi["orders"],
            "gmv": kpi["gmv"],
            "atd": kpi["atd"],
            "sla_breach": kpi["sla_breach"],
            "utilization": kpi["utilization"],
            "aov": kpi["aov"],
            "days": kpi["days"],
            "daily_orders": kpi["orders"] / kpi["days"] if kpi["days"] else 0,
        }

    return {
        "split_date": mid,
        "first_half": pack(first),
        "second_half": pack(second),
        "weekday": pack(weekday),
        "weekend": pack(weekend),
    }


def _pulse(compare: dict) -> dict:
    """Second half vs first half of the selected window. No new metrics."""
    fh = compare.get("first_half") or {}
    sh = compare.get("second_half") or {}
    if not fh.get("days") or not sh.get("days"):
        return {}

    fh_daily = fh.get("daily_orders", 0)
    order_delta = (sh.get("daily_orders", 0) / fh_daily - 1) if fh_daily else 0.0
    atd_delta = sh.get("atd", 0) - fh.get("atd", 0)
    sla_delta = sh.get("sla_breach", 0) - fh.get("sla_breach", 0)

    def read(delta: float, flat: float, lower_is_better: bool) -> str:
        if abs(delta) < flat:
            return "flat"
        improved = delta < 0 if lower_is_better else delta > 0
        return "better" if improved else "worse"

    reads = [
        read(order_delta, 0.01, False),
        read(atd_delta, 0.3, True),
        read(sla_delta, 0.002, True),
    ]
    better, worse = reads.count("better"), reads.count("worse")
    return {
        "split_date": compare.get("split_date", ""),
        "tone": "better" if better > worse else "worse" if worse > better else "flat",
        "orders": {"delta": order_delta, "read": reads[0]},
        "atd": {"delta": atd_delta, "read": reads[1]},
        "sla": {"delta": sla_delta, "read": reads[2]},
    }


def _scorecard(cities: list[dict]) -> list[dict]:
    if not cities:
        return []
    atds = [c["atd"] for c in cities]
    slas = [c["sla_breach"] for c in cities]
    utils = [c["utilization"] for c in cities]
    aovs = [c["aov"] for c in cities]

    def norm(value, values, invert=False):
        lo, hi = min(values), max(values)
        if hi == lo:
            return 70.0
        score = (value - lo) / (hi - lo)
        return 100 * (1 - score if invert else score)

    out = []
    for c in cities:
        health = round(
            0.35 * norm(c["atd"], atds, invert=True)
            + 0.30 * norm(c["sla_breach"], slas, invert=True)
            + 0.20 * norm(c["utilization"], utils)
            + 0.15 * norm(c["aov"], aovs),
            1,
        )
        item = dict(c)
        item["health"] = health
        if health >= 70:
            item["band"] = "strong"
        elif health >= 50:
            item["band"] = "watch"
        else:
            item["band"] = "risk"
        out.append(item)
    out.sort(key=lambda x: x["health"], reverse=True)
    return out


def _pct_change(old: float, new: float) -> float:
    if not old:
        return 0.0
    return (new - old) / old


def _insights(kpis: dict, cities: list[dict], meals: dict, dow: list[dict], compare: dict, regions: list[dict]) -> list[dict]:
    cards = []
    if not cities:
        return cards

    fastest = min(cities, key=lambda c: c["atd"])
    slowest = max(cities, key=lambda c: c["atd"])
    worst_sla = max(cities, key=lambda c: c["sla_breach"])
    best_sla = min(cities, key=lambda c: c["sla_breach"])
    top_gmv = max(cities, key=lambda c: c["gmv"])
    tight_supply = min(cities, key=lambda c: c["supply_per_1k_orders"])
    richest = max(cities, key=lambda c: c["aov"])
    busiest_util = max(cities, key=lambda c: c["utilization"])
    idle_city = min(cities, key=lambda c: c["utilization"])
    waste = max(cities, key=lambda c: c.get("pct_zero_orders", 0))

    peak_meal = max(meals["mix"], key=meals["mix"].get) if meals.get("mix") else "dinner"
    slow_meal = max(meals["atd"], key=meals["atd"].get) if meals.get("atd") else "late_night"
    peak_day = max(dow, key=lambda d: d["orders"]) if dow else None
    sla_day = max(dow, key=lambda d: d["sla_breach"]) if dow else None

    fh, sh = compare["first_half"], compare["second_half"]
    wd, we = compare["weekday"], compare["weekend"]
    order_trend = _pct_change(fh["orders"], sh["orders"])
    atd_trend = sh["atd"] - fh["atd"]
    sla_trend = sh["sla_breach"] - fh["sla_breach"]

    cards.append(
        {
            "tone": "alert" if kpis["sla_breach"] >= 0.05 else "watch" if kpis["sla_breach"] >= 0.03 else "good",
            "title": "Network SLA",
            "metric": f"{kpis['sla_breach'] * 100:.2f}%",
            "detail": (
                f"{worst_sla['city']} is the weakest city at {worst_sla['sla_breach'] * 100:.2f}% ATD>45, "
                f"while {best_sla['city']} holds {best_sla['sla_breach'] * 100:.2f}%."
            ),
        }
    )
    cards.append(
        {
            "tone": "alert" if slowest["atd"] - fastest["atd"] > 8 else "info",
            "title": "Speed gap",
            "metric": f"{slowest['atd'] - fastest['atd']:.1f} min",
            "detail": (
                f"{slowest['city']} averages {slowest['atd']:.1f} min ATD versus "
                f"{fastest['city']} at {fastest['atd']:.1f} min."
            ),
        }
    )
    cards.append(
        {
            "tone": "info",
            "title": f"{peak_meal.replace('_', ' ').title()} demand",
            "metric": f"{meals['mix'].get(peak_meal, 0) * 100:.1f}%",
            "detail": (
                f"{peak_meal.replace('_', ' ').title()} is the largest daypart. "
                f"{slow_meal.replace('_', ' ').title()} is the slowest at {meals['atd'].get(slow_meal, 0):.1f} min ATD."
            ),
        }
    )
    cards.append(
        {
            "tone": "good" if order_trend >= 0 else "watch",
            "title": "Second-half volume",
            "metric": f"{order_trend * 100:+.1f}%",
            "detail": (
                f"Orders moved from {fh['orders']:,.0f} in the first half to {sh['orders']:,.0f} after "
                f"{compare.get('split_date', '')}. ATD changed {atd_trend:+.1f} min."
            ),
        }
    )
    cards.append(
        {
            "tone": "alert" if sla_trend > 0.005 else "good" if sla_trend < -0.002 else "watch",
            "title": "SLA trend",
            "metric": f"{sla_trend * 100:+.2f} pp",
            "detail": (
                f"Breach rate went from {fh['sla_breach'] * 100:.2f}% to {sh['sla_breach'] * 100:.2f}% "
                "in the second half of the selected window."
            ),
        }
    )
    if we.get("daily_orders") and wd.get("daily_orders"):
        lift = we["daily_orders"] / wd["daily_orders"] - 1
        cards.append(
            {
                "tone": "watch" if we["sla_breach"] > wd["sla_breach"] else "good",
                "title": "Weekend effect",
                "metric": f"{lift * 100:+.1f}% daily orders",
                "detail": (
                    f"Weekend ATD is {we['atd']:.1f} min vs weekday {wd['atd']:.1f} min. "
                    f"Weekend SLA is {we['sla_breach'] * 100:.2f}% vs {wd['sla_breach'] * 100:.2f}%."
                ),
            }
        )
    cards.append(
        {
            "tone": "watch" if tight_supply["sla_breach"] > kpis["sla_breach"] else "info",
            "title": "Tightest supply",
            "metric": f"{tight_supply['supply_per_1k_orders']:.0f} hrs/1k",
            "detail": (
                f"{tight_supply['city']} has the thinnest courier depth and "
                f"{tight_supply['sla_breach'] * 100:.2f}% SLA breach."
            ),
        }
    )
    cards.append(
        {
            "tone": "info",
            "title": "Highest-value basket",
            "metric": f"${richest['aov']:.2f}",
            "detail": (
                f"{richest['city']} leads AOV. {top_gmv['city']} still drives the most GB "
                f"at ${top_gmv['gmv']:,.0f}."
            ),
        }
    )
    cards.append(
        {
            "tone": "watch" if busiest_util["utilization"] > 0.8 else "good",
            "title": "Courier pressure",
            "metric": f"{busiest_util['utilization'] * 100:.1f}%",
            "detail": (
                f"{busiest_util['city']} is the most utilized. {idle_city['city']} is lightest "
                f"at {idle_city['utilization'] * 100:.1f}%."
            ),
        }
    )
    cards.append(
        {
            "tone": "watch",
            "title": "Idle restaurant share",
            "metric": f"{waste.get('pct_zero_orders', 0) * 100:.1f}%",
            "detail": (
                f"{waste['city']} has the highest share of online restaurants with zero orders."
            ),
        }
    )
    if peak_day and sla_day:
        cards.append(
            {
                "tone": "info",
                "title": "Peak weekday",
                "metric": peak_day["day"],
                "detail": (
                    f"{peak_day['day']} has the most orders ({peak_day['orders']:,.0f}). "
                    f"{sla_day['day']} has the worst SLA at {sla_day['sla_breach'] * 100:.2f}%."
                ),
            }
        )
    if regions:
        top_region = regions[0]
        slow_region = max(regions, key=lambda r: r["atd"])
        cards.append(
            {
                "tone": "info",
                "title": "Region leader",
                "metric": top_region["region"],
                "detail": (
                    f"{top_region['region']} leads GB. {slow_region['region']} is slowest "
                    f"at {slow_region['atd']:.1f} min ATD."
                ),
            }
        )

    opportunity = sorted(
        cities,
        key=lambda c: (c["gmv"] * (c["sla_breach"] + 0.01) * (c["atd"] / 30)),
        reverse=True,
    )[0]
    cards.append(
        {
            "tone": "alert",
            "title": "Biggest recovery city",
            "metric": opportunity["city"],
            "detail": (
                f"{opportunity['city']} combines ${opportunity['gmv']:,.0f} GB with "
                f"{opportunity['atd']:.1f} min ATD and {opportunity['sla_breach'] * 100:.2f}% SLA breach."
            ),
        }
    )
    return cards[:12]


def _alerts(scorecard: list[dict], kpis: dict) -> list[dict]:
    alerts = []
    if kpis.get("sla_breach", 0) >= 0.05:
        alerts.append(
            {
                "level": "high",
                "domain": "delivery",
                "title": "Network SLA is elevated",
                "detail": f"ATD>45 min is {kpis['sla_breach'] * 100:.2f}% across the current filters.",
            }
        )
    if kpis.get("utilization", 0) >= 0.78:
        alerts.append(
            {
                "level": "medium",
                "domain": "courier",
                "title": "Courier network is tight",
                "detail": f"Utilization is {kpis['utilization'] * 100:.1f}%. Watch dinner and weekend depth.",
            }
        )
    for city in scorecard:
        if city["band"] == "risk":
            alerts.append(
                {
                    "level": "high",
                    "domain": "delivery",
                    "title": f"{city['city']} is a health risk",
                    "detail": (
                        f"Health {city['health']}. ATD {city['atd']:.1f} min, "
                        f"SLA {city['sla_breach'] * 100:.2f}%."
                    ),
                }
            )
        elif city["sla_breach"] >= 0.08:
            alerts.append(
                {
                    "level": "medium",
                    "domain": "delivery",
                    "title": f"{city['city']} SLA is hot",
                    "detail": f"SLA breach {city['sla_breach'] * 100:.2f}% with ATD {city['atd']:.1f} min.",
                }
            )
        if city.get("pct_zero_orders", 0) >= 0.29:
            alerts.append(
                {
                    "level": "low",
                    "domain": "restaurant",
                    "title": f"{city['city']} has idle restaurants",
                    "detail": f"{city['pct_zero_orders'] * 100:.1f}% of online restaurants had zero orders.",
                }
            )
        if city.get("utilization", 0) >= 0.78 and city.get("sla_breach", 0) >= 0.04:
            alerts.append(
                {
                    "level": "medium",
                    "domain": "courier",
                    "title": f"{city['city']} needs peak hours",
                    "detail": (
                        f"Util {city['utilization'] * 100:.1f}% with SLA "
                        f"{city['sla_breach'] * 100:.2f}%. Add dinner and weekend hours."
                    ),
                }
            )
    return alerts[:12]


def _scope_rows(question: str, rows: list[dict]) -> tuple[list[dict], str]:
    q = (question or "").lower()
    cities = sorted({r["city_name"] for r in rows}, key=len, reverse=True)
    countries = sorted({r["country"] for r in rows}, key=len, reverse=True)
    regions = sorted({r["mega_region"] for r in rows}, key=len, reverse=True)
    for city in cities:
        if city.lower() in q:
            return [r for r in rows if r["city_name"] == city], city
    for country in countries:
        if country.lower() in q:
            return [r for r in rows if r["country"] == country], country
    for region in regions:
        if region.lower() in q:
            return [r for r in rows if r["mega_region"] == region], region
    return rows, ""


def _blend_followup(question: str, history: list | None) -> str:
    q = (question or "").strip()
    if not history:
        return q
    prior = [
        (item.get("content") or "").strip()
        for item in history
        if item.get("role") == "user" and (item.get("content") or "").strip()
    ]
    prior = [item for item in prior if item.lower() != q.lower()]
    if not prior:
        return q
    low = q.lower()
    follow = (
        len(q.split()) <= 6
        or low.startswith(("and ", "what about", "also ", "those", "that ", "how about"))
        or any(w in low for w in ("city name", "names of", "same", "there", "it "))
    )
    if follow:
        return f"{prior[-1]} {q}"
    return q


def _decision_lines(objectives: list[dict], limit: int = 5) -> list[str]:
    ranked = sorted(objectives, key=lambda s: -s.get("severity", 0))
    return [
        f"{s['title']} ({s.get('number') or s.get('metric')}) — {s['where']}: {s['issue']}"
        for s in ranked[:limit]
    ]


def _chat_answer(question: str, rows: list[dict], history: list | None = None) -> str:
    blended = _blend_followup(question, history)
    q = blended.lower()
    scoped, place = _scope_rows(q, rows)
    kpis = _kpis(scoped)
    cities = _by_city(scoped)
    meals = _meals(scoped)
    compare = _split_compare(scoped)
    scorecard = _scorecard(cities)
    insights = _insights(kpis, cities, meals, _by_dow(scoped), compare, _by_region(scoped))
    objectives = _objectives(kpis, cities, meals, compare, _filter_sample_restaurants())
    shots = {s["id"]: s for s in objectives}
    where = f" for {place}" if place else ""

    if not q or q in {"hi", "hello", "hey", "help"}:
        return (
            "I am the Eats ops helper. I read the current filters and tell you this week's decisions. "
            "Try: 'what should we do this week', 'where is GMV at risk', 'should we promo', "
            "'where to add hours', 'slowest city', or 'weekend'."
        )

    if any(
        w in q
        for w in (
            "what should we do",
            "should we do",
            "what do we do",
            "this week",
            "decision",
            "priorit",
            "top 3",
            "top three",
            "brief me",
        )
    ):
        lines = _decision_lines(objectives)
        if not lines:
            return f"No decisions{where} — widen the filters."
        return f"This week{where}:\n" + "\n".join(f"{i + 1}. {line}" for i, line in enumerate(lines))

    if any(w in q for w in ("at risk", "money at risk", "gmv risk", "gb at risk")):
        shot = shots.get("recover")
        if not shot:
            return f"No city data{where} to size GMV at risk."
        return (
            f"{shot['number']} {shot['number_label']}. {shot['where']}: {shot['issue']}"
        )

    if any(w in q for w in ("promo", "discount", "should we price")):
        shot = shots.get("value")
        if not shot:
            return f"No city data{where} for a price call."
        return f"{shot['issue']} {shot['where']}."

    if any(
        w in q
        for w in ("add hours", "put hours", "more hours", "where to add", "staff", "roster", "headcount")
    ):
        courier_shot = shots.get("courier")
        tight_shot = shots.get("tight")
        if not courier_shot:
            return f"No courier data{where}."
        extra = f" Tightest: {tight_shot['where']}." if tight_shot else ""
        return f"{courier_shot['issue']}{extra}"

    if any(
        w in q
        for w in (
            "city name",
            "city names",
            "names of city",
            "names of cities",
            "list of city",
            "list cities",
            "all cities",
            "which cities",
        )
    ):
        names = ", ".join(c["city"] for c in cities) or "none in this slice"
        return f"Cities{where}: {names}."

    if any(w in q for w in ("what is this", "what does", "how do i", "how to use", "doing", "purpose")):
        return (
            "This dashboard joins courier, trip, and restaurant CSVs by date and city. "
            "Overview is this week's decisions: issue, where, fix. Insights is the proof. "
            "Courier / Delivery / Restaurants go deeper. Filters apply immediately to every tab. "
            f"Right now{where} you have {kpis['cities']} cities, {kpis['days']} days, "
            f"{kpis['orders']:,.0f} orders, and ${kpis['gmv']:,.0f} GB."
        )

    if "filter" in q or "apply" in q or "reset" in q:
        return (
            "Set mega region, country, city, day, and dates in Filters. They apply immediately — there is no Apply button. "
            "Quick city and Quick region pills on the left apply the same way. Reset restores the full window."
        )

    if "flip" in q or "scorecard" in q or "kpi" in q:
        return (
            "KPI scorecards show the current totals. Click the i on a card to see the definition. "
            f"Now{where}: {kpis['orders']:,.0f} orders, ${kpis['gmv']:,.0f} GB, "
            f"ATD {kpis['atd']:.1f} min, SLA breach {kpis['sla_breach'] * 100:.2f}%, "
            f"courier util {kpis['utilization'] * 100:.1f}%."
        )

    if any(w in q for w in ("sla", "late", "breach", "45")):
        worst = max(cities, key=lambda c: c["sla_breach"]) if cities else None
        best = min(cities, key=lambda c: c["sla_breach"]) if cities else None
        extra = (
            f" {worst['city']} is weakest at {worst['sla_breach'] * 100:.2f}%; "
            f"{best['city']} is best at {best['sla_breach'] * 100:.2f}%."
            if worst and best
            else ""
        )
        return (
            f"SLA breach{where} is the share of orders with ATD over 45 minutes: {kpis['sla_breach'] * 100:.2f}%. "
            f"Delivered late is {kpis['pct_late'] * 100:.2f}%.{extra}"
        )

    if any(
        w in q
        for w in (
            "atd",
            "delivery time",
            "to delivery",
            "more time",
            "taking time",
            "longest",
            "slowest",
            "slow",
            "fast",
            "speed",
        )
    ):
        slow = max(cities, key=lambda c: c["atd"]) if cities else None
        fast = min(cities, key=lambda c: c["atd"]) if cities else None
        extra = (
            f" {slow['city']} is slowest at {slow['atd']:.1f} min; {fast['city']} is fastest at {fast['atd']:.1f} min."
            if slow and fast
            else ""
        )
        return f"Average delivery time{where} is {kpis['atd']:.1f} minutes, weighted by orders.{extra}"

    if any(w in q for w in ("weekend", "saturday", "sunday")):
        wd, we = compare["weekday"], compare["weekend"]
        return (
            f"Weekend SLA is {we['sla_breach'] * 100:.2f}% vs weekday {wd['sla_breach'] * 100:.2f}%. "
            f"Weekend ATD is {we['atd']:.1f} min vs weekday {wd['atd']:.1f} min. "
            f"Weekend daily orders are {we.get('daily_orders', 0):,.0f} vs weekday {wd.get('daily_orders', 0):,.0f}."
        )

    if any(w in q for w in ("dinner", "lunch", "breakfast", "late night", "daypart", "meal")):
        peak = max(meals["mix"], key=meals["mix"].get)
        slow = max(meals["atd"], key=meals["atd"].get)
        return (
            f"Dinner is {meals['mix'].get('dinner', 0) * 100:.1f}% of orders, lunch {meals['mix'].get('lunch', 0) * 100:.1f}%. "
            f"Largest daypart is {peak.replace('_', ' ')}. Slowest ATD is {slow.replace('_', ' ')} at {meals['atd'][slow]:.1f} min."
        )

    if any(w in q for w in ("courier", "util", "supply", "trips")):
        return (
            f"Courier utilization is {kpis['utilization'] * 100:.1f}% (on-trip / supply hours). "
            f"Trips per online hour: {kpis['trips_per_hour']:.2f}. "
            f"Supply depth is {kpis['supply_per_1k_orders']:.0f} courier hours per 1,000 orders. "
            f"Daily idle hours average {kpis['idle_hours']:,.0f}."
        )

    if any(w in q for w in ("restaurant", "merchant", "idle restaurant")):
        waste = max(cities, key=lambda c: c.get("pct_zero_orders", 0)) if cities else None
        extra = (
            f" {waste['city']} has the highest zero-order restaurant share ({waste.get('pct_zero_orders', 0) * 100:.1f}%)."
            if waste
            else ""
        )
        return (
            f"Restaurant utilization is {kpis['restaurant_util'] * 100:.1f}% "
            f"({kpis['orders_per_restaurant']:.2f} orders per restaurant).{extra}"
        )

    if any(w in q for w in ("aov", "gmv", "gb", "basket", "value")):
        rich = max(cities, key=lambda c: c["aov"]) if cities else None
        extra = f" Highest AOV city is {rich['city']} at ${rich['aov']:.2f}." if rich else ""
        return (
            f"AOV and GB/order are ${kpis['aov']:.2f}. Total GB is ${kpis['gmv']:,.0f} from {kpis['orders']:,.0f} orders.{extra}"
        )

    if any(w in q for w in ("worst", "risk", "recover", "problem", "weak")):
        risk = scorecard[-1] if scorecard else None
        if not risk:
            return "No city scorecard is available for the current filters."
        return (
            f"{risk['city']} is the weakest health city ({risk['health']}, {risk['band']}). "
            f"ATD {risk['atd']:.1f} min, SLA {risk['sla_breach'] * 100:.2f}%, util {risk['utilization'] * 100:.1f}%."
        )

    if any(w in q for w in ("best", "strong", "top city", "health")):
        best = scorecard[0] if scorecard else None
        if not best:
            return "No city scorecard is available for the current filters."
        return (
            f"{best['city']} leads the health scorecard ({best['health']}, {best['band']}). "
            f"ATD {best['atd']:.1f} min, SLA {best['sla_breach'] * 100:.2f}%, AOV ${best['aov']:.2f}."
        )

    if "alert" in q or "watch" in q:
        alerts = _alerts(scorecard, kpis)
        if not alerts:
            return "No alerts for the current filters."
        return "Current alerts:\n" + "\n".join(f"{a['level'].upper()} {a['title']}: {a['detail']}" for a in alerts[:6])

    if "insight" in q or "summary" in q or "brief" in q:
        lines = [f"{item['title']}: {item['metric']} — {item['detail']}" for item in insights[:5]]
        title = f"Top insights{where}:" if insights else f"No insights{where}."
        return title + ("\n" + "\n".join(lines) if lines else "")

    for city in cities:
        if city["city"].lower() in q:
            return (
                f"{city['city']} ({city['country']}, {city['mega_region']}): "
                f"{city['orders']:,.0f} orders, ${city['gmv']:,.0f} GB, "
                f"ATD {city['atd']:.1f} min, SLA {city['sla_breach'] * 100:.2f}%, "
                f"util {city['utilization'] * 100:.1f}%, AOV ${city['aov']:.2f}."
            )

    return (
        f"Current slice{where}: {kpis['cities']} cities, {kpis['orders']:,.0f} orders, "
        f"ATD {kpis['atd']:.1f} min, SLA {kpis['sla_breach'] * 100:.2f}%. "
        "Ask what we should do this week, where GMV is at risk, whether to promo, "
        "where to add hours, or a place like India or Tokyo."
    )


def _chat_context(rows: list[dict]) -> str:
    kpis = _kpis(rows)
    all_cities = _by_city(rows)
    decisions = _decision_lines(
        _objectives(
            kpis,
            all_cities,
            _meals(rows),
            _split_compare(rows),
            _filter_sample_restaurants(),
        )
    )
    cities = all_cities[:8]
    city_lines = [
        (
            f"- {c['city']} ({c['country']}, {c['mega_region']}): "
            f"{c['orders']:,.0f} orders, ATD {c['atd']:.1f} min, "
            f"SLA {c['sla_breach'] * 100:.2f}%, util {c['utilization'] * 100:.1f}%, "
            f"AOV ${c['aov']:.2f}"
        )
        for c in cities
    ]
    return (
        "You are the Uber Eats Delivery dashboard helper. "
        "Answer only from this current filter slice. Use short, clear language. "
        "When asked what to do this week, list the decisions below — do not give a product tour. "
        "Filters apply immediately; there is no Apply button. "
        "Explain short forms when useful: ATD=average delivery time (minutes), "
        "SLA breach=share of orders over 45 minutes, GMV/GB=gross bookings, "
        "AOV=average order value, utilization=on-trip hours / supply hours.\n\n"
        "This week's decisions (issue, where, fix):\n"
        + "\n".join(f"- {line}" for line in decisions)
        + "\n\n"
        f"Filters: mega_region={request.args.get('mega_region') or 'All'}, "
        f"country={request.args.get('country') or 'All'}, "
        f"city={request.args.get('city') or 'All'}, "
        f"day_of_week={request.args.get('day_of_week') or 'All'}, "
        f"start={request.args.get('start') or META.get('min_date')}, "
        f"end={request.args.get('end') or META.get('max_date')}.\n"
        f"KPIs: {kpis['cities']} cities, {kpis['days']} days, "
        f"{kpis['orders']:,.0f} orders, GMV ${kpis['gmv']:,.0f}, "
        f"AOV ${kpis['aov']:.2f}, ATD {kpis['atd']:.1f} min, "
        f"SLA breach {kpis['sla_breach'] * 100:.2f}%, late {kpis['pct_late'] * 100:.2f}%, "
        f"courier util {kpis['utilization'] * 100:.1f}%, "
        f"restaurant util {kpis['restaurant_util'] * 100:.1f}%, "
        f"supply {kpis['supply_per_1k_orders']:.1f} hrs/1k orders.\n"
        "Top cities by orders:\n" + "\n".join(city_lines) + "\n"
        f"All cities in this slice: {', '.join(sorted({r['city_name'] for r in rows}))}. "
        "Use earlier turns for follow-ups like 'city names', 'what about India', or 'and Tokyo'."
    )


def _llm_answer(question: str, rows: list[dict], history: list | None = None) -> str:
    from openai import OpenAI

    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    base_url = (os.environ.get("OPENAI_API_BASE") or "https://api.openai.com/v1").strip()
    model = (os.environ.get("OPENAI_MODEL") or "gpt-4o").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is empty")

    messages = [{"role": "system", "content": _chat_context(rows)}]
    seen_current = False
    for turn in (history or [])[-8:]:
        role = turn.get("role")
        content = (turn.get("content") or "").strip()
        if role not in {"user", "assistant"} or not content:
            continue
        if role == "user" and content == question.strip():
            seen_current = True
        messages.append({"role": role, "content": content})
    if not seen_current:
        messages.append({"role": "user", "content": question.strip()})

    client = OpenAI(base_url=base_url, api_key=api_key)
    response = client.chat.completions.create(
        model=model,
        temperature=0.2,
        messages=messages,
    )
    text = (response.choices[0].message.content or "").strip()
    if not text:
        raise RuntimeError("Empty LLM response")
    return text


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(app.static_folder, "img/favicon.svg", mimetype="image/svg+xml")


@app.route("/health")
def health():
    return jsonify({"ok": True, "rows": len(ROWS)})


@app.route("/api/meta")
def api_meta():
    return jsonify(META)


@app.route("/api/chat", methods=["GET", "POST"])
def api_chat():
    payload = request.get_json(silent=True) or {}
    question = payload.get("q") or request.args.get("q") or ""
    history = payload.get("history") if isinstance(payload.get("history"), list) else []
    rows = _filter_rows()
    if (os.environ.get("OPENAI_API_KEY") or "").strip():
        try:
            return jsonify({"answer": _llm_answer(question, rows, history), "source": "llm"})
        except Exception as exc:
            print(f"LLM chat failed, using rules: {exc}", flush=True)
    return jsonify({"answer": _chat_answer(question, rows, history), "source": "rules"})


@app.route("/api/data")
def api_data():
    rows = _filter_rows()
    kpis = _kpis(rows)
    cities = _by_city(rows)
    meals = _meals(rows)
    dow = _by_dow(rows)
    compare = _split_compare(rows)
    regions = _by_region(rows)
    scorecard = _scorecard(cities)
    samples = _filter_sample_restaurants()
    return jsonify(
        {
            "kpis": kpis,
            "timeseries": _timeseries(rows),
            "by_city": cities,
            "by_dow": dow,
            "by_region": regions,
            "meals": meals,
            "compare": compare,
            "pulse": _pulse(compare),
            "scorecard": scorecard,
            "insights": _insights(kpis, cities, meals, dow, compare, regions),
            "alerts": _alerts(scorecard, kpis),
            "objectives": _objectives(kpis, cities, meals, compare, samples),
            "tightest_cities": _tightest_cities(cities),
            "sample_restaurants": samples,
            "sample_note": "Sample restaurants (illustrative) — not from the production extract.",
            "map_cities": _by_city(_filter_rows(geo=False)),
            "row_count": len(rows),
        }
    )


@app.route("/api/simulate", methods=["POST"])
def api_simulate():
    """What-if: apply supply / demand / coverage levers and diff KPIs and alerts."""
    payload = request.get_json(silent=True) or {}
    levers = {
        "supply_pct": payload.get("supply_pct", 0),
        "demand_pct": payload.get("demand_pct", 0),
        "coverage_pct": payload.get("coverage_pct", 0),
    }
    try:
        import simulator
    except ImportError as exc:
        return jsonify({"error": f"Simulator dependencies are missing: {exc}"}), 503

    rows = _filter_rows()
    if not rows:
        return jsonify({"error": "No rows match the current filters."}), 400

    models = simulator.get_models(ROWS)
    simulated = simulator.simulate(rows, levers, models)

    base_kpis = _kpis(rows)
    sim_kpis = _kpis(simulated)
    # Health is min-max normalized across the cities it is given. Score baseline
    # and simulated cities on one shared scale so a scenario cannot push a city
    # into "risk" just because other cities improved more.
    base_raw = _by_city(rows)
    sim_raw = _by_city(simulated)
    combined = _scorecard(
        [dict(c, _side="base") for c in base_raw] + [dict(c, _side="sim") for c in sim_raw]
    )
    base_cities = [c for c in combined if c["_side"] == "base"]
    sim_cities = [c for c in combined if c["_side"] == "sim"]
    base_alerts = _alerts(base_cities, base_kpis)
    sim_alerts = _alerts(sim_cities, sim_kpis)
    base_titles = {a["title"] for a in base_alerts}
    sim_titles = {a["title"] for a in sim_alerts}

    base_by = {c["city"]: c for c in base_cities}
    sim_by = {c["city"]: c for c in sim_cities}
    by_city_delta = [
        {
            "city": name,
            "atd": round(sim_by[name]["atd"] - base_by[name]["atd"], 2),
            "sla_breach": round(sim_by[name]["sla_breach"] - base_by[name]["sla_breach"], 4),
            "utilization": round(sim_by[name]["utilization"] - base_by[name]["utilization"], 4),
            "health": round(sim_by[name]["health"] - base_by[name]["health"], 1),
        }
        for name in base_by
        if name in sim_by
    ]

    base_risk = base_kpis["gmv"] * base_kpis["sla_breach"]
    sim_risk = sim_kpis["gmv"] * sim_kpis["sla_breach"]
    return jsonify(
        {
            "levers": {
                k: round(v * 100, 1)
                for k, v in simulator.normalize_levers(levers).items()
            },
            "baseline": base_kpis,
            "simulated": sim_kpis,
            "delta": {k: round(sim_kpis[k] - base_kpis[k], 4) for k in base_kpis},
            "gmv_at_risk": {"baseline": round(base_risk, 2), "simulated": round(sim_risk, 2)},
            "by_city_delta": by_city_delta,
            "alerts_resolved": [a for a in base_alerts if a["title"] not in sim_titles],
            "alerts_added": [a for a in sim_alerts if a["title"] not in base_titles],
            "model": models.report,
            "row_count": len(rows),
        }
    )


load_data()


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or "5050")
    print(f"Eats dashboard listening on http://0.0.0.0:{port}", flush=True)
    app.run(host="0.0.0.0", port=port, debug=False, use_reloader=False, threaded=True)
