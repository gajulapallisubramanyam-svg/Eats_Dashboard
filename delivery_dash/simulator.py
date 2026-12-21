"""What-if simulator for the Eats dashboard.

Gradient-boosted models learn how courier supply, order demand, and restaurant
coverage relate to delivery time, SLA breach, on-trip hours, and idle restaurants
across city-days. A scenario applies the *predicted change* to each actual row
(simulated = actual + (pred_scenario - pred_baseline)), so with all levers at
zero the simulated rows equal the real data exactly.

Simulated rows keep the same shape as ROWS, so the existing _kpis, _by_city,
_scorecard, and _alerts functions in app.py can score them unchanged.
"""

from __future__ import annotations

import numpy as np

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MAX_LEVER = 0.30  # levers are clamped to +/-30%
TEST_FROM = "2025-07-01"  # time-based holdout: train before, test on/after

FEATURES = [
    "orders",
    "supply_hours",
    "online_couriers",
    "online_restaurants",
    "breakfast_share",
    "lunch_share",
    "dinner_share",
    "late_night_share",
    "dow",
    "city_code",
]
CITY_IDX = FEATURES.index("city_code")

# Monotone directions per target: +1 means the target may only rise with the
# feature, -1 means it may only fall, and absent means unconstrained.
TARGETS = {
    "atd": {"orders": 1, "supply_hours": -1, "online_couriers": -1},
    "pct_atd_gt_45": {"orders": 1, "supply_hours": -1, "online_couriers": -1},
    "pct_late": {"orders": 1, "supply_hours": -1, "online_couriers": -1},
    "on_trip_hours": {"orders": 1},
    "pct_zero_orders": {"orders": -1, "online_restaurants": 1},
}
MEAL_ORDERS = ["orders_breakfast", "orders_lunch", "orders_dinner", "orders_late_night"]
MEAL_ATD = ["atd_breakfast", "atd_lunch", "atd_dinner", "atd_late_night"]

_cache: "Models | None" = None


def normalize_levers(levers: dict | None) -> dict:
    """Convert percent inputs to fractions and clamp to +/-MAX_LEVER."""
    levers = levers or {}

    def one(key: str) -> float:
        try:
            value = float(levers.get(key) or 0) / 100.0
        except (TypeError, ValueError):
            value = 0.0
        return max(-MAX_LEVER, min(MAX_LEVER, value))

    return {
        "supply": one("supply_pct"),
        "demand": one("demand_pct"),
        "coverage": one("coverage_pct"),
    }


def _share(row: dict, key: str) -> float:
    orders = row["orders"]
    return (row[key] / orders) if orders else 0.0


def _clip01(value: float) -> float:
    return max(0.0, min(1.0, value))


class Models:
    """One HistGradientBoostingRegressor per target, plus holdout metrics."""

    def __init__(self, rows: list[dict]):
        # Imported here so app.py still loads if scikit-learn is not installed.
        from sklearn.ensemble import HistGradientBoostingRegressor

        self._regressor = HistGradientBoostingRegressor
        self.city_codes = {c: i for i, c in enumerate(sorted({r["city_name"] for r in rows}))}
        self.report: dict[str, dict] = {}

        train = [r for r in rows if r["date"] < TEST_FROM]
        test = [r for r in rows if r["date"] >= TEST_FROM]
        if train and test:
            x_train, x_test = self.matrix(train), self.matrix(test)
            for name in TARGETS:
                y_train = np.array([r[name] for r in train], dtype=float)
                y_test = np.array([r[name] for r in test], dtype=float)
                model = self._fit(x_train, y_train, name)
                mae = float(np.mean(np.abs(model.predict(x_test) - y_test)))
                naive = float(np.mean(np.abs(y_train.mean() - y_test)))
                self.report[name] = {
                    "holdout_mae": round(mae, 4),
                    "naive_mae": round(naive, 4),
                    "test_rows": len(test),
                }

        # Serve models trained on every row.
        x_all = self.matrix(rows)
        self.models = {
            name: self._fit(x_all, np.array([r[name] for r in rows], dtype=float), name)
            for name in TARGETS
        }

    def _fit(self, x: np.ndarray, y: np.ndarray, name: str):
        cst = [TARGETS[name].get(f, 0) for f in FEATURES]
        model = self._regressor(
            max_depth=4,
            learning_rate=0.05,
            max_iter=300,
            min_samples_leaf=20,
            l2_regularization=1.0,
            monotonic_cst=cst,
            categorical_features=[CITY_IDX],
            random_state=0,
        )
        return model.fit(x, y)

    def matrix(self, rows: list[dict]) -> np.ndarray:
        out = np.empty((len(rows), len(FEATURES)), dtype=float)
        for i, r in enumerate(rows):
            out[i] = [
                r["orders"],
                r["supply_hours"],
                r["online_couriers"],
                r["online_restaurants"],
                _share(r, "orders_breakfast"),
                _share(r, "orders_lunch"),
                _share(r, "orders_dinner"),
                _share(r, "orders_late_night"),
                DAYS.index(r["day_of_week"]) if r["day_of_week"] in DAYS else -1,
                self.city_codes.get(r["city_name"], -1),
            ]
        return out


def get_models(rows: list[dict]) -> Models:
    """Train once per process and reuse. Restart the app to retrain."""
    global _cache
    if _cache is None:
        _cache = Models(rows)
    return _cache


def _scenario_row(r: dict, lv: dict) -> dict:
    """Volume-level changes only. Model-driven fields are filled in simulate()."""
    d, s, c = lv["demand"], lv["supply"], lv["coverage"]
    new = dict(r)
    new["orders"] = r["orders"] * (1 + d)
    for key in MEAL_ORDERS:
        new[key] = r[key] * (1 + d)
    new["supply_hours"] = r["supply_hours"] * (1 + s)
    new["online_couriers"] = r["online_couriers"] * (1 + s)
    new["online_restaurants"] = r["online_restaurants"] * (1 + c)
    new["active_merchants"] = r["active_merchants"] * (1 + c)
    return new


def simulate(rows: list[dict], levers: dict, models: Models) -> list[dict]:
    """Return simulated copies of rows. Input rows are not modified."""
    lv = normalize_levers(levers)
    d, s, c = lv["demand"], lv["supply"], lv["coverage"]

    scenario = [_scenario_row(r, lv) for r in rows]
    base_x = models.matrix(rows)
    scen_x = models.matrix(scenario)
    deltas = {
        name: models.models[name].predict(scen_x) - models.models[name].predict(base_x)
        for name in TARGETS
    }
    # Idle-restaurant share is driven by demand and coverage, not courier supply,
    # so its scenario keeps supply at the actual value.
    no_supply_x = models.matrix([
        dict(sc, supply_hours=r["supply_hours"], online_couriers=r["online_couriers"])
        for r, sc in zip(rows, scenario)
    ])
    zero_model = models.models["pct_zero_orders"]
    deltas["pct_zero_orders"] = zero_model.predict(no_supply_x) - zero_model.predict(base_x)

    out = []
    for i, (r, sc) in enumerate(zip(rows, scenario)):
        new = sc
        atd_delta = float(deltas["atd"][i])
        new["atd"] = max(r["atd"] + atd_delta, 0.0)
        for key in MEAL_ATD:
            new[key] = max(r[key] + atd_delta, 0.0)
        new["pct_atd_gt_45"] = _clip01(r["pct_atd_gt_45"] + float(deltas["pct_atd_gt_45"][i]))
        new["pct_late"] = _clip01(r["pct_late"] + float(deltas["pct_late"][i]))
        new["pct_zero_orders"] = _clip01(r["pct_zero_orders"] + float(deltas["pct_zero_orders"][i]))

        # Shift on-trip hours by the model delta, then recompute utilization as
        # a change from the actual value, so zero levers reproduce the data exactly.
        on_trip = max(r["on_trip_hours"] + float(deltas["on_trip_hours"][i]), 0.0)
        new["on_trip_hours"] = on_trip
        base_util = (r["on_trip_hours"] / r["supply_hours"]) if r["supply_hours"] > 0 else 0.0
        new_util = (on_trip / new["supply_hours"]) if new["supply_hours"] > 0 else 0.0
        new["utilization"] = _clip01(r["utilization"] + (new_util - base_util))

        new["gmv"] = r["gmv"] * (1 + d)
        new["orders_per_restaurant"] = r["orders_per_restaurant"] * (1 + d) / (1 + c)
        new["trips_per_hour"] = r["trips_per_hour"] * (1 + d) / (1 + s)
        out.append(new)
    return out
