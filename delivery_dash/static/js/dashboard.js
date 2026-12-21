const charts = {};
let meta = null;
let lastData = null;
const FAV_KEY = "eatsDashFavorites";
// A reverse proxy may serve the app under a subpath without sending
// X-Forwarded-Prefix, so the mount point has to come from the page URL.
const BASE = (() => {
  const declared = (document.body.dataset.base || "").replace(/\/$/, "");
  if (declared) return declared;
  const path = window.location.pathname;
  return path.endsWith("/") ? path.replace(/\/+$/, "") : path;
})();

function apiUrl(path) {
  return `${BASE}${path}`;
}

function showError(message) {
  const banner = document.getElementById("error-banner");
  if (!banner) return;
  banner.hidden = !message;
  banner.textContent = message || "";
}

const COLORS = {
  green: "#21c25c",
  blue: "#4f8ef7",
  amber: "#f5a623",
  red: "#ef4444",
  purple: "#8b7cf6",
  cyan: "#2dd4bf",
};

const ids = {
  start: document.getElementById("start"),
  end: document.getElementById("end"),
  mega: document.getElementById("mega_region"),
  country: document.getElementById("country"),
  city: document.getElementById("city"),
  dow: document.getElementById("day_of_week"),
  kpiSet: document.getElementById("kpi_set"),
};

let kpiSet = "overview";
let kpiFocus = null;

const KPI_SETS = {
  overview: {
    label: "Delivery overview",
    sub: "Volume, money, speed, and on-time for this filter.",
    keys: ["orders", "gmv", "sla", "atd"],
    insights: ["Network SLA", "Speed gap", "Second-half volume", "Biggest recovery city"],
    view: "overview",
  },
  reliability: {
    label: "Reliability",
    sub: "Are eaters getting food on time? Click a KPI to focus it.",
    keys: ["sla", "atd", "late", "ontime"],
    insights: ["Network SLA", "SLA trend", "Weekend effect", "Speed gap"],
    view: "reliability",
  },
  courier: {
    label: "Courier supply",
    sub: "How busy and deep is the courier network?",
    keys: ["util", "supply", "couriers", "tph"],
    insights: ["Courier pressure", "Tightest supply", "Weekend effect", "Peak weekday"],
    view: "courier",
  },
  restaurant: {
    label: "Restaurants",
    sub: "Are online restaurants actually getting orders?",
    keys: ["restutil", "opm", "idle", "orders"],
    insights: ["Idle restaurant share", "Region leader", "Dinner demand", "Second-half volume"],
    view: "restaurant",
  },
  value: {
    label: "Value & GMV",
    sub: "Bookings and basket size. Click a KPI to focus it.",
    keys: ["gmv", "aov", "gb", "orders"],
    insights: ["Highest-value basket", "Second-half volume", "Region leader", "Biggest recovery city"],
    view: "value",
  },
};

const FOCUS_VIEW = {
  orders: "overview",
  gmv: "value",
  sla: "reliability",
  atd: "reliability",
  late: "reliability",
  ontime: "reliability",
  util: "courier",
  supply: "courier",
  couriers: "courier",
  tph: "courier",
  restutil: "restaurant",
  opm: "restaurant",
  idle: "restaurant",
  aov: "value",
  gb: "value",
};

const ROLE_KEY = "eatsDashRole";
let currentRole = "gm";
let currentTab = "overview";
let showTabFn = () => {};

const ROLES = {
  gm: {
    label: "GM / All",
    hint: "Five summaries for this filter.",
    lead: "Summary for this filter.",
    tabs: ["overview", "insights", "courier", "delivery", "restaurant", "map", "alerts", "compare", "whatif"],
    kpiSets: ["overview", "reliability", "courier", "restaurant", "value"],
    objectives: ["recover", "slowest", "value", "peak", "weekend", "courier", "tight", "merchant"],
    defaultKpi: "overview",
    kitchen: ["atd", "ontime", "courier", "restaurant"],
    alerts: ["delivery", "courier", "restaurant"],
    compare: ["orders", "atd", "sla", "util", "aov", "health"],
    score: ["city", "health", "band", "orders", "atd", "sla", "util", "aov"],
    period: ["orders", "atd", "sla", "util", "aov"],
  },
  delivery: {
    label: "Delivery",
    hint: "Lateness, price, and peak.",
    lead: "Lateness, price, and peak for this filter.",
    tabs: ["overview", "insights", "delivery", "map", "alerts", "compare"],
    kpiSets: ["overview", "reliability", "value"],
    objectives: ["recover", "slowest", "value", "peak", "weekend"],
    defaultKpi: "overview",
    kitchen: ["atd", "ontime"],
    alerts: ["delivery"],
    compare: ["orders", "atd", "sla", "aov"],
    score: ["city", "band", "orders", "atd", "sla", "aov"],
    period: ["orders", "atd", "sla", "aov"],
  },
  courier: {
    label: "Courier supply",
    hint: "Where hours are tight.",
    lead: "Courier hours for this filter.",
    tabs: ["overview", "insights", "courier", "alerts", "compare"],
    kpiSets: ["courier"],
    objectives: ["courier", "tight"],
    defaultKpi: "courier",
    kitchen: ["courier"],
    alerts: ["courier"],
    compare: ["orders", "util", "sla", "atd"],
    score: ["city", "orders", "util", "sla", "atd"],
    period: ["orders", "atd", "sla", "util"],
  },
  restaurant: {
    label: "Restaurants",
    hint: "Coverage and sample stores.",
    lead: "Restaurant coverage for this filter.",
    tabs: ["overview", "insights", "restaurant", "alerts", "compare"],
    kpiSets: ["restaurant"],
    objectives: ["merchant", "choose"],
    defaultKpi: "restaurant",
    kitchen: ["restaurant"],
    alerts: ["restaurant"],
    compare: ["orders", "idle", "atd"],
    score: ["city", "orders", "idle", "atd"],
    period: ["orders", "atd"],
  },
};

const GM_DECISIONS = [
  { title: "Protect GMV from lateness", ids: ["recover", "slowest"], panel: "overview" },
  { title: "Price / value", ids: ["value"], panel: "overview" },
  { title: "Peak timing", ids: ["peak", "weekend"], panel: "overview" },
  { title: "Courier supply", ids: ["courier", "tight"], panel: "courier" },
  {
    title: "Restaurant quality",
    ids: ["merchant"],
    panel: "restaurant",
    note: "Store list is sample. Open Restaurants role.",
  },
];

const DECISION_BOARDS = {
  overview: "objective-cards",
  courier: "objective-cards-courier",
  restaurant: "objective-cards-restaurant",
};

function roleCfg() {
  return ROLES[currentRole] || ROLES.gm;
}

try {
  const savedRole = sessionStorage.getItem(ROLE_KEY);
  if (savedRole && ROLES[savedRole]) currentRole = savedRole;
} catch (err) {
  currentRole = "gm";
}

function allowedObjectiveIds() {
  const ids = [...roleCfg().objectives];
  const kpis = lastData && lastData.kpis;
  if (currentRole === "courier" && kpis && kpis.utilization >= 0.78 && kpis.sla_breach >= 0.04) {
    if (!ids.includes("recover")) ids.unshift("recover");
  }
  return ids;
}

function fmtNum(value, digits = 0) {
  return Number(value || 0).toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

function fmtCompact(value) {
  const n = Number(value || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return fmtNum(n);
}

function fillSelect(el, values, selected) {
  const current = selected ?? el.value ?? "All";
  el.innerHTML = "";
  ["All", ...values].forEach((value) => {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = value;
    el.appendChild(opt);
  });
  el.value = values.includes(current) || current === "All" ? current : "All";
}

function cascadeFilters() {
  const mega = ids.mega.value;
  const country = ids.country.value;
  let countries = meta.countries;
  let cities = meta.cities;

  if (mega !== "All") {
    countries = meta.countries_by_mega[mega] || [];
    cities = meta.cities_by_mega[mega] || [];
  }
  if (country !== "All") {
    cities = meta.cities_by_country[country] || [];
  }

  fillSelect(ids.country, countries, ids.country.value);
  fillSelect(ids.city, cities, ids.city.value);
}

function applyScope({ mega = "All", country = "All", city = "All" } = {}) {
  ids.mega.value = mega;
  cascadeFilters();
  ids.country.value = country;
  cascadeFilters();
  ids.city.value = city;
}

function setQuickAll() {
  applyScope({ mega: "All", country: "All", city: "All" });
}

function setQuickCountry(country) {
  const sample = (meta.cities_by_country[country] || [])[0];
  applyScope({
    mega: sample ? meta.city_mega[sample] || "All" : "All",
    country,
    city: "All",
  });
}

function setQuickCity(city) {
  applyScope({
    mega: meta.city_mega[city] || "All",
    country: meta.city_country[city] || "All",
    city,
  });
}

function renderQuickPills() {
  const cityBox = document.getElementById("quick-cities");
  const regionBox = document.getElementById("quick-regions");
  if (!cityBox || !meta) return;

  const featured = [
    { kind: "all", label: "All" },
    { kind: "country", label: "India", country: "India" },
  ];
  const seen = new Set(["India"]);
  (meta.top_cities || meta.cities || []).forEach((city) => {
    if (featured.length >= 9) return;
    if (seen.has(city) || meta.city_country[city] === "India") return;
    seen.add(city);
    featured.push({ kind: "city", label: city, city });
  });

  cityBox.innerHTML = featured
    .map((item) => {
      const active =
        (item.kind === "all" && ids.city.value === "All" && ids.country.value === "All") ||
        (item.kind === "country" && ids.country.value === item.country && ids.city.value === "All") ||
        (item.kind === "city" && ids.city.value === item.city);
      const data =
        item.kind === "country"
          ? `data-kind="country" data-country="${item.country}"`
          : item.kind === "city"
            ? `data-kind="city" data-city="${item.city}"`
            : `data-kind="all"`;
      return `<button type="button" class="pill${active ? " active" : ""}" ${data}>${item.label}</button>`;
    })
    .join("");

  cityBox.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.kind === "country") setQuickCountry(btn.dataset.country);
      else if (btn.dataset.kind === "city") setQuickCity(btn.dataset.city);
      else setQuickAll();
      renderQuickPills();
      refreshSafe();
    });
  });

  if (!regionBox) return;
  const regions = ["All", ...meta.mega_regions];
  regionBox.innerHTML = regions
    .map((region) => `<button type="button" class="pill${ids.mega.value === region || (region === "All" && ids.mega.value === "All") ? " active" : ""}" data-region="${region}">${region}</button>`)
    .join("");
  regionBox.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyScope({ mega: btn.dataset.region, country: "All", city: "All" });
      renderQuickPills();
      refreshSafe();
    });
  });
}

function queryString() {
  const params = new URLSearchParams({
    start: ids.start.value,
    end: ids.end.value,
    mega_region: ids.mega.value,
    country: ids.country.value,
    city: ids.city.value,
    day_of_week: ids.dow.value,
  });
  return params.toString();
}

function simplify(config) {
  const sets = (config.data && config.data.datasets) || [];
  if (config.type === "doughnut" || config.type === "pie") return config;
  const options = config.options || (config.options = {});
  const plugins = options.plugins || (options.plugins = {});
  plugins.legend = { ...(plugins.legend || legendOptions()), display: sets.length > 1 };
  const points = sets.reduce((max, d) => Math.max(max, (d.data || []).length), 0);
  if (points > 20) {
    options.elements = { ...(options.elements || {}), point: { radius: 0, hoverRadius: 6, hitRadius: 12 } };
  }
  const nameAxis = options.indexAxis === "y" ? "y" : null;
  if (nameAxis && options.scales && options.scales[nameAxis]) {
    const axis = options.scales[nameAxis];
    axis.ticks = { ...(axis.ticks || {}), autoSkip: false, maxTicksLimit: 40 };
  }
  return config;
}

function upsertChart(id, config) {
  const el = document.getElementById(id);
  if (!el) return;
  config = simplify(config);
  if (charts[id]) {
    if (charts[id].config && charts[id].config.type === config.type) {
      charts[id].data = config.data;
      charts[id].options = config.options;
      charts[id].update();
      return;
    }
    charts[id].destroy();
    delete charts[id];
  }
  charts[id] = new Chart(el, config);
}

const CHART_FONT = { size: 14, family: "Inter, sans-serif" };
const CHART_TICK = { size: 13, family: "Inter, sans-serif" };

function legendOptions(extra = {}) {
  return {
    labels: {
      color: "#ffffff",
      font: { ...CHART_FONT, weight: "600" },
      boxWidth: 18,
      boxHeight: 12,
      padding: 18,
      ...extra,
    },
  };
}

function tickLabel(value) {
  if (this && this.type === "category") {
    const raw = this.getLabelForValue(value);
    if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return new Date(`${raw}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    return raw;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (Math.abs(n) >= 1000) return `${n < 0 ? "-" : ""}${fmtCompact(Math.abs(n))}`;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function tickOptions(extra = {}) {
  return {
    color: "#ececec",
    font: CHART_TICK,
    padding: 10,
    maxTicksLimit: 8,
    autoSkip: true,
    maxRotation: 0,
    minRotation: 0,
    callback: tickLabel,
    ...extra,
  };
}

function baseOptions(extra = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 8, right: 12, bottom: 4, left: 6 } },
    plugins: {
      legend: legendOptions(),
      tooltip: {
        titleFont: { size: 15, weight: "600", family: "Inter, sans-serif" },
        bodyFont: { size: 14, family: "Inter, sans-serif" },
        padding: 14,
        boxPadding: 8,
      },
    },
    elements: {
      point: { radius: 3, hoverRadius: 6, hitRadius: 8 },
      line: { borderWidth: 3 },
      bar: { borderRadius: 3 },
    },
    scales: {
      x: {
        ticks: tickOptions(),
        grid: { color: "rgba(255,255,255,0.08)" },
      },
      y: {
        ticks: tickOptions({ maxRotation: 0 }),
        grid: { color: "rgba(255,255,255,0.08)" },
      },
    },
    ...extra,
  };
}

function setStats(id, items) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = items
    .map(([label, value]) => `<span class="stat-chip">${label}: <strong>${value}</strong></span>`)
    .join("");
}

function axisTitle(text) {
  return {
    display: true,
    text,
    color: "#f2f2f2",
    font: { size: 14, weight: "600", family: "Inter, sans-serif" },
    padding: { top: 8, bottom: 6 },
  };
}

function singleAxis(title) {
  return {
    x: baseOptions().scales.x,
    y: { ...baseOptions().scales.y, title: axisTitle(title) },
  };
}

function kpiCatalog(kpis) {
  return {
    orders: ["orders", "Completed orders", fmtCompact(kpis.orders), `${fmtNum(kpis.days)} days`, "Total completed deliveries in the selected window."],
    gmv: ["gmv", "Delivery GMV", `$${fmtCompact(kpis.gmv)}`, `AOV $${fmtNum(kpis.aov, 2)}`, "Gross bookings from completed trips."],
    sla: ["sla", "SLA breach", `${fmtNum(kpis.sla_breach * 100, 2)}%`, `${fmtNum(kpis.pct_late * 100, 2)}% late`, "Share of orders with ATD over 45 minutes."],
    atd: ["atd", "Avg delivery time", `${fmtNum(kpis.atd, 1)} min`, `${fmtNum(kpis.pct_late * 100, 2)}% late`, "Order-weighted ATD. Lower is better for the eater."],
    late: ["late", "Delivered late", `${fmtNum(kpis.pct_late * 100, 2)}%`, `SLA ${fmtNum(kpis.sla_breach * 100, 2)}%`, "Share marked delivered late in the trip file."],
    ontime: ["ontime", "On-time", `${fmtNum((1 - kpis.sla_breach) * 100, 1)}%`, "under 45 min", "Share of orders that are not SLA breaches."],
    util: ["util", "Courier utilization", `${fmtNum(kpis.utilization * 100, 1)}%`, `${fmtNum(kpis.trips_per_hour, 2)} trips/hr`, "On-trip hours divided by online supply hours."],
    supply: ["supply", "Supply depth", `${fmtNum(kpis.supply_per_1k_orders, 1)}`, "hrs / 1k orders", "Courier hours needed to fulfill 1,000 orders. Lower is tighter."],
    couriers: ["couriers", "Online couriers", fmtNum(kpis.online_couriers, 0), "daily average", "Average daily online courier count."],
    tph: ["tph", "Trips / hour", `${fmtNum(kpis.trips_per_hour, 2)}`, "per online hour", "Deliveries completed per courier online hour."],
    restutil: ["restutil", "Restaurant util.", `${fmtNum(kpis.restaurant_util * 100, 1)}%`, `${fmtNum(kpis.orders_per_restaurant, 2)} ord/mx`, "Active merchants with an order divided by restaurants online."],
    opm: ["opm", "Orders / restaurant", `${fmtNum(kpis.orders_per_restaurant, 2)}`, "per online mx", "How many orders each online restaurant is doing."],
    idle: ["idle", "Idle restaurants", `${fmtNum((1 - kpis.restaurant_util) * 100, 1)}%`, "online with 0 orders", "Share of online restaurants that did not get an order."],
    aov: ["aov", "AOV", `$${fmtNum(kpis.aov, 2)}`, `GB/order $${fmtNum(kpis.gb_per_order, 2)}`, "Average order value, weighted by orders."],
    gb: ["gb", "GB / order", `$${fmtNum(kpis.gb_per_order, 2)}`, `AOV $${fmtNum(kpis.aov, 2)}`, "Gross bookings divided by completed orders."],
  };
}

function currentSet() {
  return KPI_SETS[kpiSet] || KPI_SETS.overview;
}

function renderSetTabs() {
  const root = document.getElementById("set-tabs");
  if (!root) return;
  const allowed = new Set(roleCfg().kpiSets);
  const entries = Object.entries(KPI_SETS).filter(([key]) => allowed.has(key));
  root.hidden = entries.length <= 1;
  root.innerHTML = entries
    .map(
      ([key, set]) =>
        `<button type="button" class="set-tab${key === kpiSet ? " active" : ""}" data-set="${key}">${set.label}</button>`
    )
    .join("");
  root.querySelectorAll("[data-set]").forEach((btn) => {
    btn.addEventListener("click", () => selectKpiSet(btn.dataset.set));
  });
}

function selectKpiSet(next) {
  const allowed = roleCfg().kpiSets;
  if (!allowed.includes(next)) next = roleCfg().defaultKpi;
  kpiSet = next;
  kpiFocus = null;
  if (ids.kpiSet) ids.kpiSet.value = next;
  if (lastData) applyKpiView(lastData);
}

function applyKpiView(data) {
  const set = currentSet();
  const title = document.getElementById("kpi-set-title");
  const sub = document.getElementById("kpi-set-sub");
  if (title) title.textContent = set.label;
  if (sub) sub.textContent = set.sub;
  renderSetTabs();
  renderKpis(data.kpis);
  renderInsightCards(data.insights);
  paintOverview(data);
  const lead = document.getElementById("insight-lead");
  if (lead) lead.textContent = "Proof behind the decisions.";
}

function renderKpis(kpis) {
  const catalog = kpiCatalog(kpis);
  const keys = currentSet().keys;
  const cards = keys.map((key) => catalog[key]).filter(Boolean);
  document.getElementById("kpis").innerHTML = cards
    .map(
      ([key, label, value, note, detail]) => `
      <article class="kpi-card${kpiFocus === key ? " selected" : ""}" data-kpi="${key}">
        <button type="button" class="kpi-info" aria-label="About ${label}">i</button>
        <div class="kpi-tip">
          <strong>${note}</strong>
          <p>${detail}</p>
        </div>
        <div class="kpi-label">${label}</div>
        <div class="kpi-value">${value}</div>
        <div class="kpi-note">${note}</div>
      </article>`
    )
    .join("");
  document.querySelectorAll(".kpi-card").forEach((card) => {
    card.addEventListener("click", (event) => {
      if (event.target.closest(".kpi-info")) return;
      kpiFocus = card.dataset.kpi;
      if (lastData) applyKpiView(lastData);
    });
    const btn = card.querySelector(".kpi-info");
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = card.classList.contains("open");
      document.querySelectorAll(".kpi-card.open").forEach((other) => other.classList.remove("open"));
      card.classList.toggle("open", !open);
    });
  });
  if (!document.body.dataset.kpiTips) {
    document.body.dataset.kpiTips = "1";
    document.addEventListener("click", () => {
      document.querySelectorAll(".kpi-card.open").forEach((card) => card.classList.remove("open"));
    });
  }
}

function renderTable(rows) {
  const body = document.querySelector("#city-table tbody");
  if (!body) return;
  body.innerHTML = (rows || [])
    .map((r) => {
      const restUtil = Number(r.restaurant_util || 0);
      const idle = Number(r.pct_zero_orders ?? 1 - restUtil);
      return `
      <tr>
        <td>${r.city}</td>
        <td>${fmtCompact(r.orders)}</td>
        <td>${fmtNum(r.active_merchants, 0)}</td>
        <td>${fmtNum(restUtil * 100, 1)}%</td>
        <td>${fmtNum(idle * 100, 1)}%</td>
        <td>${fmtNum(r.atd, 1)} min</td>
      </tr>`;
    })
    .join("");
}

function shotsForRole(items) {
  const want = new Set(allowedObjectiveIds());
  return (items || [])
    .filter((item) => want.has(item.id))
    .sort((a, b) => (b.severity || 0) - (a.severity || 0) || String(a.title).localeCompare(String(b.title)));
}

function countryLine(item) {
  if (!item) return "";
  if (item.where) return item.where;
  return item.country || "";
}

function overviewObjectiveIds() {
  const ids = new Set();
  GM_DECISIONS.filter((group) => (group.panel || "overview") === "overview").forEach((group) =>
    group.ids.forEach((id) => ids.add(id))
  );
  return ids;
}

function renderTopIssues(items) {
  const root = document.getElementById("top-issues");
  if (!root) return;
  let rows = shotsForRole(items);
  if (currentRole === "gm") {
    const keep = overviewObjectiveIds();
    rows = rows.filter((item) => keep.has(item.id));
  }
  rows = rows.slice(0, 3);
  root.innerHTML = rows
    .map(
      (item, i) => `
      <li>
        <span class="ti-rank">${i + 1}</span>
        <div>
          <p class="shot-line"><span>Issue</span> ${item.issue}</p>
          <p class="shot-line"><span>Location</span> ${countryLine(item)}</p>
        </div>
      </li>`
    )
    .join("");
}

function extraLine(shot) {
  if (!shot) return "";
  return `<p class="shot-line"><span>Also</span> ${shot.title} — ${countryLine(shot)}</p>`;
}

function metricLabel(item) {
  return item.number_label ? `<p class="metric-label">${item.number_label}</p>` : "";
}

function twoLineCard(item, extras, note) {
  return `
        <div class="insight-kicker">${item.groupTitle || item.title}</div>
        <div class="insight-metric">${item.number || item.metric || ""}</div>
        ${metricLabel(item)}
        <p class="shot-line"><span>Issue</span> ${item.issue}</p>
        <p class="shot-line"><span>Location</span> ${item.where}</p>
        ${(extras || []).map(extraLine).join("")}
        ${note ? `<p class="obj-note">${note}</p>` : ""}`;
}

function renderPulse(pulse) {
  const el = document.getElementById("pulse-line");
  if (!el) return;
  if (!pulse || !pulse.tone) {
    el.hidden = true;
    return;
  }
  const label = { better: "Better", worse: "Worse", flat: "Flat" }[pulse.tone] || "Flat";
  const sign = (n, digits) => `${n >= 0 ? "+" : ""}${fmtNum(n, digits)}`;
  el.hidden = false;
  el.className = `pulse-line pulse-${pulse.tone}`;
  el.textContent =
    `${label} since ${pulse.split_date}: ` +
    `orders ${sign(pulse.orders.delta * 100, 1)}% daily, ` +
    `ATD ${sign(pulse.atd.delta, 1)} min, ` +
    `SLA ${sign(pulse.sla.delta * 100, 2)} pp.`;
}

function decisionBoard(panel) {
  return document.getElementById(DECISION_BOARDS[panel]);
}

function paintDecisionBoard(panel, groups) {
  const root = decisionBoard(panel);
  if (!root) return;
  root.classList.add("obj-grouped");
  root.classList.remove("obj-focus", "obj-one");
  root.hidden = groups.length === 0;
  root.innerHTML = groups
    .map((group) => {
      const lead = { ...group.shots[0], groupTitle: group.title };
      const extras = group.shots.slice(1);
      return `
      <article class="obj-card shot-card grouped short">
        ${twoLineCard(lead, extras, group.note)}
      </article>`;
    })
    .join("");
}

function renderObjectives(items) {
  const root = document.getElementById("objective-cards");
  if (!root) return;
  const byId = Object.fromEntries((items || []).map((item) => [item.id, item]));
  if (currentRole === "gm") {
    const groups = GM_DECISIONS.map((group) => ({
      ...group,
      shots: group.ids.map((id) => byId[id]).filter(Boolean),
    })).filter((group) => group.shots.length);
    Object.keys(DECISION_BOARDS).forEach((panel) => {
      paintDecisionBoard(panel, groups.filter((group) => (group.panel || "overview") === panel));
    });
    return;
  }
  Object.keys(DECISION_BOARDS)
    .filter((panel) => panel !== "overview")
    .forEach((panel) => paintDecisionBoard(panel, []));
  const rows = shotsForRole(items);
  root.hidden = rows.length === 0;
  root.classList.remove("obj-grouped");
  root.classList.toggle("obj-focus", rows.length <= 3);
  root.classList.toggle("obj-one", rows.length === 1);
  root.innerHTML = rows
    .map(
      (item) => `
      <article class="obj-card shot-card short">
        ${twoLineCard(item)}
      </article>`
    )
    .join("");
}

function renderTightCities(rows) {
  const body = document.querySelector("#tight-cities-table tbody");
  if (!body) return;
  body.innerHTML = (rows || [])
    .map(
      (r) => `
      <tr>
        <td>${r.city}</td>
        <td>${fmtNum(r.utilization * 100, 1)}%</td>
        <td>${fmtNum(r.supply_per_1k_orders, 0)}</td>
        <td>${fmtNum(r.sla_breach * 100, 2)}%</td>
        <td>${fmtNum(r.atd, 1)} min</td>
      </tr>`
    )
    .join("");
}

function renderSampleRestaurants(rows, note) {
  const body = document.querySelector("#sample-rest-table tbody");
  const noteEl = document.getElementById("sample-rest-note");
  if (noteEl && note) noteEl.textContent = note;
  if (!body) return;
  body.innerHTML = (rows || []).length
    ? rows
        .map(
          (r) => `
      <tr>
        <td>${r.city}</td>
        <td>${r.restaurant_name}</td>
        <td>${r.cuisine}</td>
        <td>${fmtCompact(r.orders)}</td>
        <td>$${fmtNum(r.aov_usd, 2)}</td>
        <td>${fmtNum(r.atd_min, 0)} min</td>
        <td>${fmtNum(r.sla_pct * 100, 1)}%</td>
        <td>${fmtNum(r.rating, 1)}</td>
        <td><span class="seg-pill seg-${(r.segment || "Watch").toLowerCase()}">${r.segment === "Fix" ? "Review" : r.segment}</span></td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="9">No sample restaurants for this city filter. Try All, Mumbai, New York, London, São Paulo, or Tokyo.</td></tr>`;
}

function renderCourierBlurb(kpis) {
  const el = document.getElementById("courier-blurb");
  if (!el || !kpis) return;
  const util = Number(kpis.utilization || 0);
  const sla = Number(kpis.sla_breach || 0);
  if (util >= 0.78 && sla >= 0.04) {
    el.textContent = "Action: riders are busy and trips are late — add dinner and weekend hours. Do not cut supply.";
  } else if (sla >= 0.05 && util < 0.7) {
    el.textContent = "Action: trips are late but riders are not fully used — not a rider problem. Check kitchens and ETA.";
  } else {
    el.textContent = "Action: hold supply. Shift hours toward dinner if lateness ticks up. Tight = 78%+ busy with late trips.";
  }
}

function renderPriceRec(kpis) {
  const el = document.getElementById("price-rec");
  if (!el || !kpis) return;
  const util = Number(kpis.utilization || 0);
  const sla = Number(kpis.sla_breach || 0);
  const base = "Average basket per order, by city. A longer bar means eaters spend more per order there.";
  if (sla >= 0.05 && util >= 0.78) {
    el.textContent = `${base} Do not promo in this slice — trips are late and riders are already busy.`;
  } else {
    el.textContent = `${base} Grow bookings where on-time still holds.`;
  }
}

function renderInsightCards(items) {
  const root = document.getElementById("insight-cards");
  if (!root) return;
  const wanted = new Set(currentSet().insights);
  let rows = (items || []).filter((item) => wanted.has(item.title));
  if (rows.length < 4) {
    (items || []).forEach((item) => {
      if (rows.length < 4 && !rows.includes(item)) rows.push(item);
    });
  }
  rows = rows.slice(0, 4);
  root.innerHTML = rows
    .map(
      (item) => `
      <article class="insight-card">
        <div class="insight-kicker">${item.title}</div>
        <div class="insight-metric">${item.metric}</div>
        <p class="insight-detail">${item.detail}</p>
      </article>`
    )
    .join("");
}

function renderScorecard(rows) {
  const table = document.getElementById("scorecard-table");
  if (!table) return;
  const cols = roleCfg().score;
  const labels = {
    city: "City",
    health: "Health",
    band: "Band",
    orders: "Orders",
    atd: "ATD",
    sla: "SLA",
    util: "Busy %",
    aov: "AOV",
    idle: "Idle",
  };
  const head = table.querySelector("thead");
  const body = table.querySelector("tbody");
  if (head) {
    head.innerHTML = `<tr>${cols.map((c) => `<th>${labels[c] || c}</th>`).join("")}</tr>`;
  }
  if (!body) return;
  const cell = (r, key) => {
    if (key === "city") return r.city;
    if (key === "health") return fmtNum(r.health, 1);
    if (key === "band") return `<span class="band ${r.band}">${r.band}</span>`;
    if (key === "orders") return fmtCompact(r.orders);
    if (key === "atd") return `${fmtNum(r.atd, 1)}m`;
    if (key === "sla") return `${fmtNum(r.sla_breach * 100, 2)}%`;
    if (key === "util") return `${fmtNum(r.utilization * 100, 1)}%`;
    if (key === "aov") return `$${fmtNum(r.aov, 2)}`;
    if (key === "idle") return `${fmtNum((r.pct_zero_orders || 0) * 100, 1)}%`;
    return "";
  };
  body.innerHTML = (rows || [])
    .map((r) => `<tr>${cols.map((c) => `<td>${cell(r, c)}</td>`).join("")}</tr>`)
    .join("");
}

function heatColor(score) {
  const t = Math.max(0, Math.min(1, score));
  const r = Math.round(18 + (6 - 18) * t);
  const g = Math.round(34 + (193 - 34) * t);
  const b = Math.round(48 + (103 - 48) * t);
  return `rgba(${r},${g},${b},0.35)`;
}

function renderHeatmap(rows) {
  const wrap = document.getElementById("heatmap-wrap");
  if (!wrap) return;
  const cols = [
    ["atd", "ATD", true],
    ["sla_breach", "SLA", true],
    ["utilization", "Util", false],
    ["aov", "AOV", false],
    ["restaurant_util", "Mx util", false],
    ["supply_per_1k_orders", "Supply", false],
  ];
  const values = {};
  cols.forEach(([key]) => {
    values[key] = rows.map((r) => r[key] || 0);
  });
  const header = `<tr><th>City</th>${cols.map(([, label]) => `<th>${label}</th>`).join("")}</tr>`;
  const body = rows
    .map((r) => {
      const cells = cols
        .map(([key, , invert]) => {
          const nums = values[key];
          const lo = Math.min(...nums);
          const hi = Math.max(...nums);
          let score = hi === lo ? 0.6 : (r[key] - lo) / (hi - lo);
          if (invert) score = 1 - score;
          const label =
            key === "sla_breach" || key === "utilization" || key === "restaurant_util"
              ? `${fmtNum(r[key] * 100, 1)}%`
              : key === "aov"
                ? `$${fmtNum(r[key], 1)}`
                : key === "atd"
                  ? `${fmtNum(r[key], 1)}m`
                  : fmtNum(r[key], 0);
          return `<td class="heat" style="background:${heatColor(score)}">${label}</td>`;
        })
        .join("");
      return `<tr><td>${r.city}</td>${cells}</tr>`;
    })
    .join("");
  wrap.innerHTML = `<table><thead>${header}</thead><tbody>${body}</tbody></table>`;
}

function fillCompareTable(id, rows) {
  const body = document.querySelector(`#${id} tbody`);
  if (!body) return;
  body.innerHTML = rows
    .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`)
    .join("");
}

function deltaText(before, after, digits, suffix, lowerBetter) {
  const change = after - before;
  const sign = change > 0 ? "+" : "";
  const label = `${sign}${fmtNum(change, digits)}${suffix}`;
  if (Math.abs(change) < 1 / 10 ** Math.max(digits, 1)) return "Flat";
  if (lowerBetter) return change < 0 ? `${label} better` : `${label} worse`;
  return change > 0 ? `${label} up` : `${label} down`;
}

function roleAllowsPeriod(label) {
  const map = { Orders: "orders", ATD: "atd", SLA: "sla", "Courier util": "util", AOV: "aov" };
  return roleCfg().period.includes(map[label] || label);
}

function renderCompareCharts(data) {
  const compare = data.compare || {};
  const regions = data.by_region || [];
  const cities = data.by_city || [];
  const fh = compare.first_half || {};
  const sh = compare.second_half || {};
  const wd = compare.weekday || {};
  const we = compare.weekend || {};
  const split = document.getElementById("split-label");
  if (split && compare.split_date) {
    split.textContent = `Orders before and after ${compare.split_date}. Taller is more orders.`;
  }

  fillCompareTable("period-table", [
    ["Orders", fmtCompact(fh.orders), fmtCompact(sh.orders), fh.orders ? `${(((sh.orders || 0) / fh.orders - 1) * 100) >= 0 ? "+" : ""}${fmtNum(((sh.orders || 0) / fh.orders - 1) * 100, 1)}%` : "—"],
    ["ATD", `${fmtNum(fh.atd, 1)} min`, `${fmtNum(sh.atd, 1)} min`, deltaText(fh.atd || 0, sh.atd || 0, 1, " min", true)],
    ["SLA", `${fmtNum((fh.sla_breach || 0) * 100, 2)}%`, `${fmtNum((sh.sla_breach || 0) * 100, 2)}%`, deltaText((fh.sla_breach || 0) * 100, (sh.sla_breach || 0) * 100, 2, " pp", true)],
    ["Courier util", `${fmtNum((fh.utilization || 0) * 100, 1)}%`, `${fmtNum((sh.utilization || 0) * 100, 1)}%`, deltaText((fh.utilization || 0) * 100, (sh.utilization || 0) * 100, 1, " pp", true)],
    ["AOV", `$${fmtNum(fh.aov, 2)}`, `$${fmtNum(sh.aov, 2)}`, deltaText(fh.aov || 0, sh.aov || 0, 2, "", false)],
  ].filter((row) => roleAllowsPeriod(row[0])));

  fillCompareTable("weekend-table", [
    ["Orders", fmtCompact(wd.orders), fmtCompact(we.orders), (we.orders || 0) >= (wd.orders || 0) ? "Weekend busier" : "Weekday busier"],
    ["ATD", `${fmtNum(wd.atd, 1)} min`, `${fmtNum(we.atd, 1)} min`, (we.atd || 0) >= (wd.atd || 0) ? "Weekend slower" : "Weekday slower"],
    ["SLA", `${fmtNum((wd.sla_breach || 0) * 100, 2)}%`, `${fmtNum((we.sla_breach || 0) * 100, 2)}%`, (we.sla_breach || 0) >= (wd.sla_breach || 0) ? "Weekend later" : "Weekday later"],
    ["Courier util", `${fmtNum((wd.utilization || 0) * 100, 1)}%`, `${fmtNum((we.utilization || 0) * 100, 1)}%`, (we.utilization || 0) >= (wd.utilization || 0) ? "Weekend tighter" : "Weekday tighter"],
  ].filter((row) => roleAllowsPeriod(row[0])));

  upsertChart("chart-period", {
    type: "bar",
    data: {
      labels: ["First half", "Second half"],
      datasets: [{ label: "Orders", data: [fh.orders || 0, sh.orders || 0], backgroundColor: COLORS.green }],
    },
    options: { ...baseOptions(), scales: singleAxis("Orders") },
  });

  upsertChart("chart-weekend", {
    type: "bar",
    data: {
      labels: ["Weekday", "Weekend"],
      datasets: [{ label: "Orders", data: [wd.orders || 0, we.orders || 0], backgroundColor: COLORS.blue }],
    },
    options: { ...baseOptions(), scales: singleAxis("Orders") },
  });

  upsertChart("chart-insights-sla", {
    type: "bar",
    data: {
      labels: cities.map((c) => c.city),
      datasets: [{ label: "SLA breach %", data: cities.map((c) => (c.sla_breach || 0) * 100), backgroundColor: COLORS.red }],
    },
    options: { ...baseOptions(), indexAxis: "y" },
  });

  upsertChart("chart-region", {
    type: "bar",
    data: {
      labels: regions.map((r) => r.region),
      datasets: [{ label: "Gross bookings ($M)", data: regions.map((r) => r.gmv / 1e6), backgroundColor: COLORS.green }],
    },
    options: { ...baseOptions(), scales: singleAxis("Gross bookings ($M)") },
  });

  upsertChart("chart-bubble", {
    type: "bar",
    data: {
      labels: cities.map((c) => c.city),
      datasets: [{ label: "Basket size (USD)", data: cities.map((c) => c.aov), backgroundColor: COLORS.amber }],
    },
    options: { ...baseOptions(), indexAxis: "y", scales: { x: { ...baseOptions().scales.x, title: axisTitle("Average basket (USD)") }, y: baseOptions().scales.y } },
  });
}

function setOvTitles(a, b, c, d) {
  ["ov-h1", "ov-h2", "ov-h3", "ov-h4"].forEach((id, i) => {
    const el = document.getElementById(id);
    if (el) el.textContent = [a, b, c, d][i];
  });
}

function paintOverview(data) {
  const ts = data.timeseries;
  const meals = data.meals;
  const dow = data.by_dow;
  const cities = data.by_city.slice(0, 12);
  const mode = kpiFocus ? FOCUS_VIEW[kpiFocus] || currentSet().view : currentSet().view;

  if (mode === "reliability") {
    setOvTitles("Late trips over time", "Late trips by city", "Average delivery time", "Late trips by weekday");
    upsertChart("chart-orders-gmv", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Trips over 45 min (%)", data: ts.sla_breach.map((v) => v * 100), borderColor: COLORS.red, tension: 0.3, fill: true, backgroundColor: "rgba(239,68,68,0.10)" }],
      },
      options: { ...baseOptions(), scales: singleAxis("% of trips over 45 min") },
    });
    upsertChart("chart-meals", {
      type: "bar",
      data: { labels: cities.map((c) => c.city), datasets: [{ label: "SLA breach %", data: cities.map((c) => c.sla_breach * 100), backgroundColor: COLORS.red }] },
      options: { ...baseOptions(), indexAxis: "y" },
    });
    upsertChart("chart-atd-late", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Delivery time (min)", data: ts.atd, borderColor: COLORS.amber, tension: 0.3 }],
      },
      options: { ...baseOptions(), scales: singleAxis("Minutes per order") },
    });
    upsertChart("chart-cities", {
      type: "bar",
      data: { labels: dow.map((d) => d.day.slice(0, 3)), datasets: [{ label: "Trips over 45 min (%)", data: dow.map((d) => d.sla_breach * 100), backgroundColor: COLORS.red }] },
      options: { ...baseOptions(), scales: singleAxis("% of trips over 45 min") },
    });
    return;
  }

  if (mode === "courier") {
    setOvTitles("How busy riders are", "Trips per online hour", "Hours behind each 1k orders", "Busy days to staff first");
    upsertChart("chart-orders-gmv", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Rider hours on a trip (%)", data: ts.utilization.map((v) => v * 100), borderColor: COLORS.green, tension: 0.3, fill: true, backgroundColor: "rgba(33,194,92,0.10)" }],
      },
      options: { ...baseOptions(), scales: singleAxis("% of rider hours on a trip") },
    });
    upsertChart("chart-meals", {
      type: "line",
      data: { labels: ts.dates, datasets: [{ label: "Trips / online hour", data: ts.trips_per_hour, borderColor: COLORS.green, tension: 0.3, fill: true, backgroundColor: "rgba(33,194,92,0.10)" }] },
      options: baseOptions(),
    });
    upsertChart("chart-atd-late", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Rider hours per 1k orders", data: ts.supply_per_1k_orders, borderColor: COLORS.amber, tension: 0.3 }],
      },
      options: { ...baseOptions(), scales: singleAxis("Rider hours per 1,000 orders") },
    });
    upsertChart("chart-cities", {
      type: "bar",
      data: { labels: dow.map((d) => d.day.slice(0, 3)), datasets: [{ label: "Rider hours on a trip (%)", data: dow.map((d) => d.utilization * 100), backgroundColor: COLORS.green }] },
      options: { ...baseOptions(), scales: singleAxis("% of rider hours on a trip") },
    });
    return;
  }

  if (mode === "restaurant") {
    setOvTitles("Online vs active restaurants", "Zero-order restaurants", "Restaurant utilization", "City ranking");
    upsertChart("chart-orders-gmv", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [
          { label: "Online restaurants", data: ts.online_restaurants, borderColor: COLORS.blue, tension: 0.3 },
          { label: "Active merchants", data: ts.active_merchants, borderColor: COLORS.green, tension: 0.3 },
        ],
      },
      options: baseOptions(),
    });
    upsertChart("chart-meals", {
      type: "line",
      data: { labels: ts.dates, datasets: [{ label: "% restaurants with 0 orders", data: ts.pct_zero_orders.map((v) => v * 100), borderColor: COLORS.red, tension: 0.3 }] },
      options: baseOptions(),
    });
    upsertChart("chart-atd-late", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Open kitchens with an order (%)", data: ts.restaurant_util.map((v) => v * 100), borderColor: COLORS.green, tension: 0.3 }],
      },
      options: { ...baseOptions(), scales: singleAxis("% of open kitchens with an order") },
    });
    upsertChart("chart-cities", {
      type: "bar",
      data: { labels: cities.map((c) => c.city), datasets: [{ label: "Orders", data: cities.map((c) => c.orders), backgroundColor: COLORS.green }] },
      options: { ...baseOptions(), indexAxis: "y" },
    });
    return;
  }

  if (mode === "value") {
    setOvTitles("Gross bookings per day", "Average basket size", "Basket size vs bookings per order", "Basket size by city");
    upsertChart("chart-orders-gmv", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [{ label: "Gross bookings (USD)", data: ts.gmv, borderColor: COLORS.green, backgroundColor: "rgba(33,194,92,0.12)", fill: true, tension: 0.3 }],
      },
      options: { ...baseOptions(), scales: singleAxis("Gross bookings (USD)") },
    });
    upsertChart("chart-meals", {
      type: "line",
      data: { labels: ts.dates, datasets: [{ label: "AOV (USD)", data: ts.aov, borderColor: COLORS.amber, tension: 0.3 }] },
      options: baseOptions(),
    });
    upsertChart("chart-atd-late", {
      type: "line",
      data: {
        labels: ts.dates,
        datasets: [
          { label: "Basket size (USD)", data: ts.aov, borderColor: COLORS.amber, tension: 0.3 },
          { label: "Bookings per order (USD)", data: ts.gb_per_order, borderColor: COLORS.green, tension: 0.3 },
        ],
      },
      options: { ...baseOptions(), scales: singleAxis("USD per order") },
    });
    upsertChart("chart-cities", {
      type: "bar",
      data: {
        labels: cities.map((c) => c.city),
        datasets: [{ label: "Basket size (USD)", data: cities.map((c) => c.aov), backgroundColor: COLORS.amber }],
      },
      options: { ...baseOptions(), indexAxis: "y", scales: { x: { ...baseOptions().scales.x, title: axisTitle("Average basket (USD)") }, y: baseOptions().scales.y } },
    });
    return;
  }

  setOvTitles("Completed orders per day", "Orders by meal period", "Average delivery time", "Orders by city");
  upsertChart("chart-orders-gmv", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Completed orders", data: ts.orders, borderColor: COLORS.green, backgroundColor: "rgba(33,194,92,0.12)", fill: true, tension: 0.3 }],
    },
    options: { ...baseOptions(), scales: singleAxis("Completed orders") },
  });
  upsertChart("chart-meals", {
    type: "doughnut",
    data: {
      labels: ["Breakfast", "Lunch", "Dinner", "Late night"],
      datasets: [{ data: [meals.orders.breakfast, meals.orders.lunch, meals.orders.dinner, meals.orders.late_night], backgroundColor: [COLORS.amber, COLORS.blue, COLORS.green, COLORS.red] }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: 12 },
      plugins: { legend: legendOptions({ padding: 20 }) },
    },
  });
  upsertChart("chart-atd-late", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Delivery time (min)", data: ts.atd, borderColor: COLORS.amber, tension: 0.3 }],
    },
    options: { ...baseOptions(), scales: singleAxis("Minutes per order") },
  });
  upsertChart("chart-cities", {
    type: "bar",
    data: { labels: cities.map((c) => c.city), datasets: [{ label: "Orders", data: cities.map((c) => c.orders), backgroundColor: COLORS.green }] },
    options: { ...baseOptions(), indexAxis: "y" },
  });
}

function renderCharts(data) {
  const ts = data.timeseries;
  const meals = data.meals;
  const dow = data.by_dow;
  const cities = data.by_city.slice(0, 12);
  paintOverview(data);

  upsertChart("chart-util", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Rider hours on a trip (%)", data: ts.utilization.map((v) => v * 100), borderColor: COLORS.green, tension: 0.3, fill: true, backgroundColor: "rgba(33,194,92,0.10)" }],
    },
    options: { ...baseOptions(), scales: singleAxis("% of rider hours on a trip") },
  });

  upsertChart("chart-tph", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Trips / online hour", data: ts.trips_per_hour, borderColor: COLORS.amber, tension: 0.3, fill: true, backgroundColor: "rgba(245,180,0,0.18)" }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-dow-util", {
    type: "bar",
    data: {
      labels: dow.map((d) => d.day.slice(0, 3)),
      datasets: [{ label: "Utilization %", data: dow.map((d) => d.utilization * 100), backgroundColor: COLORS.green }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-atd-meals", {
    type: "bar",
    data: {
      labels: ["Breakfast", "Lunch", "Dinner", "Late night"],
      datasets: [{
        label: "ATD (min)",
        data: [meals.atd.breakfast, meals.atd.lunch, meals.atd.dinner, meals.atd.late_night],
        backgroundColor: [COLORS.amber, COLORS.blue, COLORS.green, COLORS.red],
      }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-dow-orders", {
    type: "bar",
    data: {
      labels: dow.map((d) => d.day.slice(0, 3)),
      datasets: [{ label: "Orders", data: dow.map((d) => d.orders), backgroundColor: COLORS.blue }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-aov", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "AOV (USD)", data: ts.aov, borderColor: COLORS.amber, tension: 0.3 }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-rest", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [
        { label: "Online restaurants", data: ts.online_restaurants, borderColor: COLORS.blue, tension: 0.3 },
        { label: "Active merchants", data: ts.active_merchants, borderColor: COLORS.green, tension: 0.3 },
      ],
    },
    options: baseOptions(),
  });

  upsertChart("chart-zero", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{
        label: "% restaurants with 0 orders",
        data: ts.pct_zero_orders.map((v) => v * 100),
        borderColor: COLORS.red,
        tension: 0.3,
      }],
    },
    options: baseOptions(),
  });

  const slaLine = {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [
        { label: "SLA breach ATD>45min %", data: ts.sla_breach.map((v) => v * 100), borderColor: COLORS.red, tension: 0.3, fill: true, backgroundColor: "rgba(110,115,120,0.12)" },
        { label: "Delivered late %", data: ts.pct_late.map((v) => v * 100), borderColor: COLORS.amber, tension: 0.3 },
      ],
    },
    options: baseOptions(),
  };
  upsertChart("chart-sla", slaLine);
  upsertChart("chart-sla-delivery", {
    type: "line",
    data: JSON.parse(JSON.stringify(slaLine.data)),
    options: baseOptions(),
  });

  upsertChart("chart-sla-city", {
    type: "bar",
    data: {
      labels: cities.map((c) => c.city),
      datasets: [{ label: "SLA breach %", data: cities.map((c) => c.sla_breach * 100), backgroundColor: COLORS.red }],
    },
    options: { ...baseOptions(), indexAxis: "y" },
  });

  upsertChart("chart-sla-dow", {
    type: "bar",
    data: {
      labels: dow.map((d) => d.day.slice(0, 3)),
      datasets: [{ label: "SLA breach %", data: dow.map((d) => d.sla_breach * 100), backgroundColor: COLORS.red }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-daypart", {
    type: "bar",
    data: {
      labels: ts.dates,
      datasets: [
        { label: "Breakfast", data: ts.orders_breakfast, backgroundColor: COLORS.amber, stack: "daypart" },
        { label: "Lunch", data: ts.orders_lunch, backgroundColor: COLORS.blue, stack: "daypart" },
        { label: "Dinner", data: ts.orders_dinner, backgroundColor: COLORS.green, stack: "daypart" },
        { label: "Late night", data: ts.orders_late_night, backgroundColor: COLORS.red, stack: "daypart" },
      ],
    },
    options: { ...baseOptions(), scales: { ...baseOptions().scales, x: { ...baseOptions().scales.x, stacked: true }, y: { ...baseOptions().scales.y, stacked: true } } },
  });

  upsertChart("chart-daypart-atd", {
    type: "bar",
    data: {
      labels: ["Breakfast", "Lunch", "Dinner", "Late night"],
      datasets: [{
        label: "ATD (min)",
        data: [meals.atd.breakfast, meals.atd.lunch, meals.atd.dinner, meals.atd.late_night],
        backgroundColor: [COLORS.amber, COLORS.blue, COLORS.green, COLORS.red],
      }],
    },
    options: baseOptions(),
  });

  upsertChart("chart-daypart-dow", {
    type: "bar",
    data: {
      labels: dow.map((d) => d.day.slice(0, 3)),
      datasets: [
        { label: "Breakfast", data: dow.map((d) => d.breakfast), backgroundColor: COLORS.amber, stack: "mix" },
        { label: "Lunch", data: dow.map((d) => d.lunch), backgroundColor: COLORS.blue, stack: "mix" },
        { label: "Dinner", data: dow.map((d) => d.dinner), backgroundColor: COLORS.green, stack: "mix" },
        { label: "Late night", data: dow.map((d) => d.late_night), backgroundColor: COLORS.red, stack: "mix" },
      ],
    },
    options: { ...baseOptions(), scales: { ...baseOptions().scales, x: { ...baseOptions().scales.x, stacked: true }, y: { ...baseOptions().scales.y, stacked: true } } },
  });

  const restUtil = {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Open kitchens with an order (%)", data: ts.restaurant_util.map((v) => v * 100), borderColor: COLORS.green, tension: 0.3 }],
    },
    options: { ...baseOptions(), scales: singleAxis("% of open kitchens with an order") },
  };
  upsertChart("chart-rest-util", restUtil);
  upsertChart("chart-rest-util-tab", {
    type: "line",
    data: JSON.parse(JSON.stringify(restUtil.data)),
    options: { ...baseOptions(), scales: singleAxis("% of open kitchens with an order") },
  });

  upsertChart("chart-supply-depth", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [{ label: "Rider hours per 1k orders", data: ts.supply_per_1k_orders, borderColor: COLORS.amber, tension: 0.3 }],
    },
    options: { ...baseOptions(), scales: singleAxis("Rider hours per 1,000 orders") },
  });

  upsertChart("chart-supply-hours", {
    type: "bar",
    data: {
      labels: ts.dates,
      datasets: [
        { label: "On-trip hours", data: ts.on_trip_hours, backgroundColor: COLORS.green, stack: "hrs" },
        { label: "Idle hours", data: ts.idle_hours, backgroundColor: COLORS.amber, stack: "hrs" },
      ],
    },
    options: { ...baseOptions(), scales: { ...baseOptions().scales, x: { ...baseOptions().scales.x, stacked: true }, y: { ...baseOptions().scales.y, stacked: true } } },
  });

  upsertChart("chart-aov-gb", {
    type: "line",
    data: {
      labels: ts.dates,
      datasets: [
        { label: "Basket size (USD)", data: ts.aov, borderColor: COLORS.amber, tension: 0.3 },
        { label: "Bookings per order (USD)", data: ts.gb_per_order, borderColor: COLORS.green, tension: 0.3 },
      ],
    },
    options: { ...baseOptions(), scales: singleAxis("USD per order") },
  });

  upsertChart("chart-aov-city", {
    type: "bar",
    data: {
      labels: cities.map((c) => c.city),
      datasets: [{ label: "Basket size (USD)", data: cities.map((c) => c.aov), backgroundColor: COLORS.amber }],
    },
    options: { ...baseOptions(), indexAxis: "y", scales: { x: { ...baseOptions().scales.x, title: axisTitle("Average basket (USD)") }, y: baseOptions().scales.y } },
  });

  upsertChart("chart-price-city", {
    type: "bar",
    data: {
      labels: cities.map((c) => c.city),
      datasets: [{ label: "Basket size (USD)", data: cities.map((c) => c.aov), backgroundColor: COLORS.amber }],
    },
    options: { ...baseOptions(), indexAxis: "y", scales: { x: { ...baseOptions().scales.x, title: axisTitle("Average basket (USD)") }, y: baseOptions().scales.y } },
  });

  setStats("sla-stats", [
    ["ATD > 45 min", `${fmtNum(data.kpis.sla_breach * 100, 2)}%`],
    ["Delivered late", `${fmtNum(data.kpis.pct_late * 100, 2)}%`],
    ["Avg ATD", `${fmtNum(data.kpis.atd, 1)} min`],
  ]);
  setStats("daypart-stats", [
    ["Breakfast", `${fmtNum((meals.mix.breakfast || 0) * 100, 1)}%`],
    ["Lunch", `${fmtNum((meals.mix.lunch || 0) * 100, 1)}%`],
    ["Dinner", `${fmtNum((meals.mix.dinner || 0) * 100, 1)}%`],
    ["Late night", `${fmtNum((meals.mix.late_night || 0) * 100, 1)}%`],
  ]);
  setStats("rest-util-stats", [
    ["Active / online", `${fmtNum(data.kpis.restaurant_util * 100, 1)}%`],
    ["Orders / restaurant", fmtNum(data.kpis.orders_per_restaurant, 2)],
  ]);
  setStats("supply-stats", [
    ["Hrs / 1k orders", fmtNum(data.kpis.supply_per_1k_orders, 1)],
    ["Daily supply hrs", fmtCompact(data.kpis.supply_hours)],
    ["Daily idle hrs", fmtCompact(data.kpis.idle_hours)],
  ]);
  setStats("aov-stats", [
    ["AOV", `$${fmtNum(data.kpis.aov, 2)}`],
    ["GB / order", `$${fmtNum(data.kpis.gb_per_order, 2)}`],
    ["Total GB", `$${fmtCompact(data.kpis.gmv)}`],
  ]);
}

const SLA_MIN = 45;
const mapState = { metric: "orders", selected: null, region: "All" };
let leafletMap = null;
let leafletPins = null;
let worldLayer = null;

const CITY_COORDS = {
  Amsterdam: [52.37, 4.9],
  Berlin: [52.52, 13.4],
  Bogotá: [4.71, -74.07],
  "Buenos Aires": [-34.6, -58.38],
  Chicago: [41.88, -87.63],
  Dubai: [25.2, 55.27],
  Jakarta: [-6.21, 106.85],
  Lima: [-12.05, -77.04],
  London: [51.51, -0.13],
  "Los Angeles": [34.05, -118.24],
  "Mexico City": [19.43, -99.13],
  Miami: [25.76, -80.19],
  Mumbai: [19.08, 72.88],
  "New York": [40.71, -74.01],
  Paris: [48.86, 2.35],
  Singapore: [1.35, 103.82],
  Sydney: [-33.87, 151.21],
  "São Paulo": [-23.55, -46.63],
  Tokyo: [35.68, 139.69],
  Toronto: [43.65, -79.38],
};

function cityStatus(city) {
  const atd = Number(city?.atd || 0);
  const sla = Number(city?.sla_breach || 0);
  if (atd >= SLA_MIN || sla >= 0.05) return "late";
  if (atd >= 38 || sla >= 0.035) return "watch";
  return "on-time";
}

function isLate(atd, sla) {
  return Number(atd || 0) >= SLA_MIN || Number(sla || 0) >= 0.05;
}

function metricValue(row, key) {
  if (!row) return 0;
  return Number(row[key] || 0);
}

function pinColor(status) {
  if (status === "late") return "#ef4444";
  if (status === "watch") return "#f5a623";
  return "#21c25c";
}

async function ensureLeafletMap() {
  const el = document.getElementById("city-map");
  if (!el || typeof L === "undefined") return null;
  if (!leafletMap) {
    leafletMap = L.map(el, {
      zoomControl: true,
      attributionControl: false,
      minZoom: 2,
      maxZoom: 7,
      worldCopyJump: true,
    });
    leafletMap.setView([20, 10], 2);
    leafletMap.getContainer().style.background = "#050505";
  }
  if (!worldLayer) {
    try {
      const res = await fetch(apiUrl("/static/data/world.geojson"));
      const data = await res.json();
      worldLayer = L.geoJSON(data, {
        style: {
          color: "#2c2c2c",
          weight: 0.8,
          fillColor: "#171717",
          fillOpacity: 1,
        },
        interactive: false,
      }).addTo(leafletMap);
    } catch (err) {
      console.error(err);
    }
  }
  return leafletMap;
}

function renderTrack(kpis, city) {
  const empty = document.getElementById("map-detail-empty");
  const body = document.getElementById("map-detail-body");
  const board = document.getElementById("track-board");
  if (!empty || !body) return;
  const source = city || kpis;
  if (!source) return;
  empty.hidden = Boolean(city);
  body.hidden = !city;
  if (!city) return;
  const atd = Number(source.atd || 0);
  const sla = source.sla_breach;
  const late = isLate(atd, sla);
  if (board) board.classList.toggle("late", late);
  const mins = document.getElementById("track-mins");
  const status = document.getElementById("track-status");
  const place = document.getElementById("track-place");
  const detail = document.getElementById("track-detail");
  if (mins) mins.textContent = `${fmtNum(atd, 1)} min ATD`;
  if (status) status.textContent = late ? "Late" : "On time";
  if (place) place.textContent = city.city;
  if (detail) {
    detail.textContent = `${city.country} · ${city.mega_region}. ${
      late ? "Over the 45 min on-time mark." : "On time vs 45 min."
    }`;
  }
  setStats("track-stats", [
    ["Orders", fmtCompact(city.orders)],
    ["On-time", `${fmtNum((1 - (city.sla_breach || 0)) * 100, 1)}%`],
    ["AOV", `$${fmtNum(city.aov, 2)}`],
    ["Late share", `${fmtNum((city.sla_breach || 0) * 100, 2)}%`],
  ]);
}

async function renderCityMap(cities) {
  const map = await ensureLeafletMap();
  const rows = (cities || []).filter((c) => CITY_COORDS[c.city]);
  const visible = mapState.region === "All" ? rows : rows.filter((c) => c.mega_region === mapState.region);
  const values = visible.map((c) => metricValue(c, mapState.metric));
  const lo = Math.min(...values, 0);
  const hi = Math.max(...values, 1);
  const count = document.getElementById("map-count");
  const heading = document.getElementById("map-heading");
  if (count) count.textContent = `Showing ${visible.length} cities${mapState.region === "All" ? "" : ` in ${mapState.region}`}.`;
  if (heading) heading.textContent = mapState.region === "All" ? "City Map" : `${mapState.region} City Map`;
  const regionBox = document.getElementById("map-regions");
  if (regionBox && meta) {
    const regs = ["All", ...(meta.mega_regions || [])];
    regionBox.innerHTML = regs
      .map((region) => `<button type="button" class="pill${mapState.region === region ? " active" : ""}" data-map-region="${region}">${region}</button>`)
      .join("");
    regionBox.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        mapState.region = btn.dataset.mapRegion;
        mapState.selected = null;
        renderCityMap(lastData?.map_cities || lastData?.by_city);
        renderTrack(lastData?.kpis);
      });
    });
  }
  if (!map) return;
  if (leafletPins) {
    leafletPins.remove();
    leafletPins = null;
  }
  const group = L.layerGroup();
  visible.forEach((city) => {
    const [lat, lon] = CITY_COORDS[city.city];
    const status = cityStatus(city);
    const color = pinColor(status);
    const selected = mapState.selected === city.city;
    const score = hi === lo ? 0.5 : (metricValue(city, mapState.metric) - lo) / (hi - lo);
    const marker = L.circleMarker([lat, lon], {
      radius: selected ? 11 : 6 + score * 5,
      color: selected ? "#ffffff" : "#000000",
      weight: selected ? 3 : 2,
      fillColor: color,
      fillOpacity: 1,
    });
    marker.bindTooltip(
      `<strong>${city.city}</strong><br>${fmtNum(city.atd, 1)} min · ${status === "late" ? "Running late" : status === "watch" ? "Watch" : "On time"}`,
      { className: "eats-tip", direction: "top", opacity: 1 }
    );
    marker.on("click", () => {
      mapState.selected = city.city;
      renderCityMap(lastData?.map_cities || lastData?.by_city);
      renderTrack(lastData?.kpis, city);
    });
    marker.addTo(group);
    L.marker([lat, lon], {
      icon: L.divIcon({
        className: "eats-label",
        html: `<span>${city.city}</span>`,
        iconSize: [0, 0],
        iconAnchor: [-10, 8],
      }),
      interactive: false,
    }).addTo(group);
  });
  group.addTo(map);
  leafletPins = group;
  if (visible.length) {
    const bounds = L.latLngBounds(visible.map((c) => CITY_COORDS[c.city]));
    map.fitBounds(bounds.pad(0.35), { maxZoom: mapState.region === "All" ? 3 : 5, animate: false });
  }
  requestAnimationFrame(() => map.invalidateSize());
}

async function refresh() {
  const res = await fetch(`${apiUrl("/api/data")}?${queryString()}`);
  if (!res.ok) {
    throw new Error(`Data API failed (${res.status})`);
  }
  const data = await res.json();
  lastData = data;
  showError("");
  const weeks = Math.max(1, Math.round((data.kpis.days || 1) / 7));
  const scopeBits = [
    ids.mega.value === "All" && ids.country.value === "All" && ids.city.value === "All" ? "All data" : [ids.mega.value, ids.country.value, ids.city.value].filter((v) => v && v !== "All").join(" · "),
    `${data.kpis.cities} cities`,
    `${weeks} weeks`,
    `${fmtNum(data.row_count)} rows`,
  ];
  document.getElementById("scope-label").textContent = `Scope: ${scopeBits.join(" · ")}`;
  const match = document.getElementById("match-count");
  if (match) match.textContent = `${fmtNum(data.row_count)} rows match the current filters`;
  applyKpiView(data);
  renderObjectives(data.objectives || []);
  renderTopIssues(data.objectives || []);
  renderPulse(data.pulse);
  renderTightCities(data.tightest_cities || []);
  renderSampleRestaurants(data.sample_restaurants || [], data.sample_note);
  renderCourierBlurb(data.kpis);
  renderPriceRec(data.kpis);
  renderScorecard(data.scorecard);
  renderHeatmap(data.scorecard || data.by_city);
  renderCompareCharts(data);
  renderCharts(data);
  renderTable(data.by_city);
  renderAlerts(data.alerts || []);
  renderKitchen(data.kpis);
  renderTrack(data.kpis, (data.map_cities || data.by_city || []).find((c) => c.city === mapState.selected));
  renderCityMap(data.map_cities || data.by_city);
  renderQuickPills();
  runCompare();
  requestAnimationFrame(() => Object.values(charts).forEach((chart) => chart.resize()));
}

function refreshSafe() {
  refresh().catch((err) => {
    console.error(err);
    showError(`Could not refresh data: ${err.message}`);
  });
}

async function init() {
  if (typeof Chart === "undefined") {
    showError("Chart library failed to load. Refresh the page.");
    return;
  }
  const res = await fetch(apiUrl("/api/meta"));
  if (!res.ok) {
    throw new Error(`Meta API failed (${res.status})`);
  }
  meta = await res.json();
  ids.start.value = meta.min_date;
  ids.end.value = meta.max_date;
  ids.start.min = meta.min_date;
  ids.start.max = meta.max_date;
  ids.end.min = meta.min_date;
  ids.end.max = meta.max_date;
  fillSelect(ids.mega, meta.mega_regions);
  fillSelect(ids.country, meta.countries);
  fillSelect(ids.city, meta.cities);
  fillSelect(ids.dow, meta.days);
  renderQuickPills();

  const filterCard = document.getElementById("filter-card");
  const applyFilters = (target) => {
    const id = target?.id || "";
    if (id === "mega_region") {
      ids.country.value = "All";
      ids.city.value = "All";
      cascadeFilters();
    } else if (id === "country") {
      ids.city.value = "All";
      cascadeFilters();
    } else if (id === "kpi_set") {
      selectKpiSet(ids.kpiSet.value);
      return;
    }
    refreshSafe();
  };
  filterCard?.addEventListener("change", (event) => applyFilters(event.target));
  filterCard?.addEventListener("input", (event) => {
    if (event.target?.type === "date") applyFilters(event.target);
  });
  document.getElementById("reset").addEventListener("click", () => {
    ids.start.value = meta.min_date;
    ids.end.value = meta.max_date;
    ids.mega.value = "All";
    fillSelect(ids.country, meta.countries, "All");
    fillSelect(ids.city, meta.cities, "All");
    ids.dow.value = "All";
    if (ids.kpiSet) ids.kpiSet.value = "overview";
    kpiSet = "overview";
    kpiFocus = null;
    renderQuickPills();
    refreshSafe();
  });
  ids.kpiSet?.addEventListener("change", () => selectKpiSet(ids.kpiSet.value));

  fillSelect(document.getElementById("compare-a"), meta.cities, meta.cities[0]);
  fillSelect(document.getElementById("compare-b"), meta.cities, meta.cities[1] || meta.cities[0]);
  document.getElementById("compare-a").addEventListener("change", runCompare);
  document.getElementById("compare-b").addEventListener("change", runCompare);
  document.getElementById("run-compare")?.addEventListener("click", runCompare);
  document.getElementById("save-fav").addEventListener("click", saveFavorite);
  ["sim-supply", "sim-demand", "sim-coverage"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", () => {
      updateSimOutputs();
      scheduleSimulation();
    });
  });
  document.getElementById("sim-run")?.addEventListener("click", runSimulation);
  document.getElementById("sim-reset")?.addEventListener("click", resetSimulation);
  document.getElementById("export-brief").addEventListener("click", exportBriefing);
  document.getElementById("map-metric")?.addEventListener("change", (ev) => {
    mapState.metric = ev.target.value;
    if (lastData) renderCityMap(lastData.map_cities || lastData.by_city);
  });
  document.getElementById("map-open-city")?.addEventListener("click", () => {
    if (!mapState.selected) return;
    setQuickCity(mapState.selected);
    refreshSafe();
  });
  renderFavorites();

  const pages = {
    overview: ["This week", roleCfg().lead],
    map: ["City Map", "City pins. Click a pin for city stats."],
    insights: ["Insights", "Numbers behind the summary."],
    courier: ["Couriers", "Hours and utilization by city."],
    delivery: ["Delivery", "Time, on-time, and basket by city."],
    restaurant: ["Restaurants", "Coverage from production data. Store names are sample."],
    alerts: ["Alerts", "Items for this partner role."],
    compare: ["City compare", "Two cities, same metrics."],
    whatif: ["What-if", "Simulate courier supply, demand, and restaurant coverage."],
  };
  const kpiToNav = {
    overview: "delivery",
    reliability: "delivery",
    value: "delivery",
    courier: "courier",
    restaurant: "restaurant",
  };

  function kpiForTab(tab) {
    const cfg = roleCfg();
    if (tab === "overview") return cfg.defaultKpi;
    if (tab === "delivery" && cfg.kpiSets.includes("overview")) {
      return cfg.kpiSets.includes(kpiSet) && ["overview", "reliability", "value"].includes(kpiSet) ? kpiSet : "overview";
    }
    if (tab === "courier" && cfg.kpiSets.includes("courier")) return "courier";
    if (tab === "restaurant" && cfg.kpiSets.includes("restaurant")) return "restaurant";
    return null;
  }

  function showTab(tab, { syncKpi = true } = {}) {
    const cfg = roleCfg();
    if (!cfg.tabs.includes(tab)) tab = "overview";
    const panel = document.getElementById(`panel-${tab}`);
    if (!panel) return;
    currentTab = tab;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    panel.classList.add("active");
    const page = pages[tab] || pages.overview;
    document.getElementById("page-title").textContent = page[0];
    document.getElementById("page-sub").textContent = tab === "overview" ? cfg.lead : page[1];
    applyTabChrome(tab);
    const nextKpi = kpiForTab(tab);
    if (syncKpi && nextKpi && nextKpi !== kpiSet) {
      selectKpiSet(nextKpi);
    }
    Object.values(charts).forEach((chart) => chart.resize());
    if (tab === "map" && leafletMap) {
      requestAnimationFrame(() => leafletMap.invalidateSize());
    }
    if (tab === "compare") {
      runCompare();
    }
    if (tab === "whatif") {
      runSimulation();
    }
  }
  showTabFn = showTab;

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  });

  document.getElementById("set-tabs")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-set]");
    if (!pill) return;
    const dest = kpiToNav[pill.dataset.set];
    if (dest && roleCfg().tabs.includes(dest)) showTab(dest, { syncKpi: false });
  });

  document.getElementById("role-switch")?.querySelectorAll("[data-role]").forEach((btn) => {
    btn.addEventListener("click", () => applyRole(btn.dataset.role, { navigate: true }));
  });

  setupBot();
  applyRole(currentRole, { navigate: false });
  applyTabChrome("overview");
  await refresh();
  showTab("overview", { syncKpi: true });
}

function applyTabChrome(tab) {
  const filters = document.getElementById("filter-card");
  const scores = document.getElementById("score-wrap");
  const kitchen = document.getElementById("kitchen-line");
  if (filters) filters.hidden = tab !== "overview";
  if (scores) scores.hidden = tab !== "overview";
  if (kitchen) kitchen.hidden = tab !== "overview";
  document.body.classList.toggle("tab-overview", tab === "overview");
  document.body.classList.toggle("tab-map", tab === "map");
  document.body.classList.toggle("tab-alerts", tab === "alerts");
  document.body.classList.toggle("tab-insights", tab === "insights");
}

function rebuildKpiSetSelect() {
  const sel = ids.kpiSet;
  if (!sel) return;
  const cfg = roleCfg();
  sel.innerHTML = cfg.kpiSets.map((key) => `<option value="${key}">${KPI_SETS[key].label}</option>`).join("");
  sel.value = cfg.kpiSets.includes(kpiSet) ? kpiSet : cfg.defaultKpi;
  const wrap = document.getElementById("kpi-set-label");
  if (wrap) wrap.hidden = cfg.kpiSets.length <= 1;
}

function applyRole(role, { navigate = true } = {}) {
  currentRole = ROLES[role] ? role : "gm";
  try {
    sessionStorage.setItem(ROLE_KEY, currentRole);
  } catch (err) {
    /* ignore */
  }
  document.body.classList.remove("role-gm", "role-delivery", "role-courier", "role-restaurant");
  document.body.classList.add(`role-${currentRole}`);
  const cfg = roleCfg();
  document.querySelectorAll("#role-switch [data-role]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.role === currentRole);
  });
  const brand = document.getElementById("brand-role");
  if (brand) brand.textContent = cfg.label;
  const hint = document.getElementById("role-hint");
  if (hint) hint.textContent = cfg.hint;
  const lead = document.getElementById("overview-lead");
  if (lead) lead.textContent = cfg.lead;
  if (!cfg.kpiSets.includes(kpiSet)) {
    kpiSet = cfg.defaultKpi;
    kpiFocus = null;
  }
  rebuildKpiSetSelect();
  const utilOpt = document.querySelector('#map-metric option[value="utilization"]');
  if (utilOpt) utilOpt.hidden = currentRole === "delivery" || currentRole === "restaurant";
  if ((currentRole === "delivery" || currentRole === "restaurant") && mapState.metric === "utilization") {
    mapState.metric = "sla_breach";
    const metricSel = document.getElementById("map-metric");
    if (metricSel) metricSel.value = "sla_breach";
  }
  if (lastData) {
    applyKpiView(lastData);
    renderObjectives(lastData.objectives || []);
    renderTopIssues(lastData.objectives || []);
    renderPulse(lastData.pulse);
    renderAlerts(lastData.alerts || []);
    renderKitchen(lastData.kpis);
    renderScorecard(lastData.scorecard);
    renderCompareCharts(lastData);
    runCompare();
  }
  if (navigate) {
    const tab = cfg.tabs.includes(currentTab) ? "overview" : "overview";
    showTabFn(tab, { syncKpi: true });
  }
}

function addBotMessage(text, who) {
  const log = document.getElementById("bot-log");
  if (!log) return;
  const msg = document.createElement("div");
  msg.className = `ea-bubble ea-bubble--${who === "user" ? "user" : "bot"}`;
  msg.textContent = text;
  log.appendChild(msg);
  log.scrollTop = log.scrollHeight;
  return msg;
}

function openBotPanel() {
  const panel = document.getElementById("bot-panel");
  if (!panel) return;
  panel.hidden = false;
  document.getElementById("bot-toggle")?.setAttribute("aria-expanded", "true");
  document.getElementById("bot-input")?.focus();
}

const chatHistory = [];

async function askBot(question) {
  const q = (question || "").trim();
  if (!q) return;
  openBotPanel();
  addBotMessage(q, "user");
  chatHistory.push({ role: "user", content: q });
  const pending = addBotMessage("Looking at the current filters…", "bot");
  try {
    const res = await fetch(`${apiUrl("/api/chat")}?${queryString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q, history: chatHistory.slice(-8) }),
    });
    const data = await res.json();
    const answer = data.answer || "I could not answer that.";
    if (pending) pending.textContent = answer;
    chatHistory.push({ role: "assistant", content: answer });
  } catch (err) {
    const fail = "The helper could not reach the server. Is Flask running?";
    if (pending) pending.textContent = fail;
    chatHistory.push({ role: "assistant", content: fail });
  }
}

function stationState(ok, warn) {
  if (ok) return ["ok", "On track"];
  if (warn) return ["warn", "Watch"];
  return ["bad", "Needs action"];
}

function renderKitchen(kpis) {
  const root = document.getElementById("kitchen-line");
  if (!root) return;
  const catalog = {
    atd: ["Delivery time", `${fmtNum(kpis.atd, 1)} min`, ...stationState(kpis.atd < 32, kpis.atd < 38)],
    ontime: ["On-time", `${fmtNum((1 - kpis.sla_breach) * 100, 1)}%`, ...stationState(kpis.sla_breach < 0.04, kpis.sla_breach < 0.06)],
    courier: ["Couriers", `${fmtNum(kpis.utilization * 100, 1)}% util`, ...stationState(kpis.utilization < 0.78, kpis.utilization < 0.84)],
    restaurant: ["Restaurants", `${fmtNum(kpis.restaurant_util * 100, 1)}% active`, ...stationState(kpis.restaurant_util > 0.72, kpis.restaurant_util > 0.7)],
  };
  const stations = roleCfg().kitchen.map((key) => catalog[key]).filter(Boolean);
  root.innerHTML = stations
    .map(
      ([name, value, cls, state]) => `
      <article class="station ${cls}">
        <div class="station-name">${name}</div>
        <div class="station-value">${value}</div>
        <div class="station-state">${state}</div>
      </article>`
    )
    .join("");
}

function renderAlerts(alerts) {
  const allowed = new Set(roleCfg().alerts);
  const rows = (alerts || []).filter((a) => !a.domain || allowed.has(a.domain));
  const badge = document.getElementById("alert-badge");
  if (badge) badge.textContent = String(rows.length);
  const list = document.getElementById("alert-list");
  if (!list) return;
  list.innerHTML = rows.length
    ? rows
        .map(
          (a) => `
      <article class="alert-item ${a.level}">
        <div class="insight-kicker">${a.level}</div>
        <div class="insight-metric">${a.title}</div>
        <p class="insight-detail">${a.detail}</p>
      </article>`
        )
        .join("")
    : `<p class="card-sub">No alerts for this partner role.</p>`;
}

function cityRow(name) {
  if (!lastData || !name || name === "All") return null;
  const pools = [lastData.scorecard, lastData.by_city, lastData.map_cities];
  for (const pool of pools) {
    const row = (pool || []).find((c) => c.city === name);
    if (row) return row;
  }
  return null;
}

function runCompare() {
  if (!lastData) return;
  const aName = document.getElementById("compare-a").value;
  const bName = document.getElementById("compare-b").value;
  const a = cityRow(aName);
  const b = cityRow(bName);
  document.getElementById("compare-a-name").textContent = aName;
  document.getElementById("compare-b-name").textContent = bName;
  if (!a || !b) return;
  const all = {
    orders: ["Orders", fmtCompact(a.orders), fmtCompact(b.orders), a.orders >= b.orders ? aName : bName],
    atd: ["ATD (lower better)", `${fmtNum(a.atd, 1)}m`, `${fmtNum(b.atd, 1)}m`, a.atd <= b.atd ? aName : bName],
    sla: ["SLA (lower better)", `${fmtNum(a.sla_breach * 100, 2)}%`, `${fmtNum(b.sla_breach * 100, 2)}%`, a.sla_breach <= b.sla_breach ? aName : bName],
    util: ["Utilization", `${fmtNum(a.utilization * 100, 1)}%`, `${fmtNum(b.utilization * 100, 1)}%`, a.utilization >= b.utilization ? aName : bName],
    aov: ["AOV", `$${fmtNum(a.aov, 2)}`, `$${fmtNum(b.aov, 2)}`, a.aov >= b.aov ? aName : bName],
    health: ["Health", fmtNum(a.health || 0, 1), fmtNum(b.health || 0, 1), (a.health || 0) >= (b.health || 0) ? aName : bName],
    idle: ["Idle restaurants", `${fmtNum((a.pct_zero_orders || 0) * 100, 1)}%`, `${fmtNum((b.pct_zero_orders || 0) * 100, 1)}%`, (a.pct_zero_orders || 0) <= (b.pct_zero_orders || 0) ? aName : bName],
  };
  const rows = roleCfg().compare.map((key) => all[key]).filter(Boolean);
  document.querySelector("#compare-table tbody").innerHTML = rows
    .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`)
    .join("");
}

function currentFavorite() {
  return {
    start: ids.start.value,
    end: ids.end.value,
    mega_region: ids.mega.value,
    country: ids.country.value,
    city: ids.city.value,
    day_of_week: ids.dow.value,
  };
}

function favoriteLabel(fav) {
  return [fav.mega_region, fav.country, fav.city, fav.day_of_week].filter((v) => v && v !== "All").join(" · ") || "All data";
}

function loadFavorites() {
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
  } catch (err) {
    return [];
  }
}

function saveFavorite() {
  const favs = loadFavorites();
  const next = currentFavorite();
  next.name = `${favoriteLabel(next)} (${next.start}–${next.end})`;
  favs.unshift(next);
  localStorage.setItem(FAV_KEY, JSON.stringify(favs.slice(0, 6)));
  renderFavorites();
}

function renderFavorites() {
  const box = document.getElementById("favorites");
  if (!box) return;
  const favs = loadFavorites();
  box.innerHTML = favs.length
    ? favs
        .map(
          (fav, idx) => `
      <div class="fav-item">
        <button type="button" class="pill" data-fav="${idx}">${fav.name}</button>
        <button type="button" class="ghost" data-del="${idx}">x</button>
      </div>`
        )
        .join("")
    : `<p class="card-sub">No saved views yet.</p>`;
  box.querySelectorAll("[data-fav]").forEach((btn) => {
    btn.addEventListener("click", () => applyFavorite(loadFavorites()[Number(btn.dataset.fav)]));
  });
  box.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const favsNow = loadFavorites();
      favsNow.splice(Number(btn.dataset.del), 1);
      localStorage.setItem(FAV_KEY, JSON.stringify(favsNow));
      renderFavorites();
    });
  });
}

function applyFavorite(fav) {
  if (!fav) return;
  ids.start.value = fav.start;
  ids.end.value = fav.end;
  ids.mega.value = fav.mega_region;
  cascadeFilters();
  ids.country.value = fav.country;
  cascadeFilters();
  ids.city.value = fav.city;
  ids.dow.value = fav.day_of_week;
  refreshSafe();
}

function exportBriefing() {
  if (!lastData) return;
  const k = lastData.kpis;
  const shots = shotsForRole(lastData.objectives || []);
  const lines = [
    "Eats Delivery briefing",
    `Role: ${roleCfg().label}`,
    `Scope: ${ids.mega.value} / ${ids.country.value} / ${ids.city.value} / ${ids.start.value} to ${ids.end.value}`,
    `Orders ${Math.round(k.orders)} | GMV ${Math.round(k.gmv)} | ATD ${k.atd.toFixed(1)} | SLA ${(k.sla_breach * 100).toFixed(2)}% | Util ${(k.utilization * 100).toFixed(1)}%`,
    "",
    "This week’s decisions",
    ...shots.map((i) => `- ${i.title} (${i.number || i.metric}): ${i.issue} — ${i.where}`),
    "",
    "Proof behind the decisions",
    ...(lastData.insights || []).map((i) => `- ${i.title}: ${i.metric} — ${i.detail}`),
    "",
    "Alerts",
    ...(lastData.alerts || []).map((a) => `- [${a.level}] ${a.title}: ${a.detail}`),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "eats-delivery-briefing.txt";
  a.click();
  URL.revokeObjectURL(url);
}

function setupBot() {
  const panel = document.getElementById("bot-panel");
  const toggle = document.getElementById("bot-toggle");
  const close = document.getElementById("bot-close");
  const form = document.getElementById("bot-form");
  const input = document.getElementById("bot-input");
  if (!panel || !toggle || !form) return;

  addBotMessage(
    "Ask about this week’s summary, GMV at risk, promo, hours, slowest city, weekend, or SLA.",
    "bot"
  );

  panel.hidden = true;
  toggle.addEventListener("click", () => {
    if (panel.hidden) openBotPanel();
    else {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    }
  });
  close.addEventListener("click", () => {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const q = input.value;
    input.value = "";
    askBot(q);
  });
  document.querySelectorAll("#bot-suggest button").forEach((btn) => {
    btn.addEventListener("click", () => askBot(btn.dataset.q));
  });
}

init().catch((err) => {
  console.error(err);
  showError(`Dashboard failed to load: ${err.message}. Is the Flask server running?`);
});


// ---- What-if simulator ----
let simTimer = null;

function simLevers() {
  return {
    supply_pct: Number(document.getElementById("sim-supply").value),
    demand_pct: Number(document.getElementById("sim-demand").value),
    coverage_pct: Number(document.getElementById("sim-coverage").value),
  };
}

function signed(value, digits) {
  const n = Number(value) || 0;
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
}

function updateSimOutputs() {
  const lv = simLevers();
  const fmt = (n) => `${n > 0 ? "+" : ""}${n}%`;
  document.getElementById("sim-supply-val").textContent = fmt(lv.supply_pct);
  document.getElementById("sim-demand-val").textContent = fmt(lv.demand_pct);
  document.getElementById("sim-coverage-val").textContent = fmt(lv.coverage_pct);
}

function scheduleSimulation() {
  clearTimeout(simTimer);
  simTimer = setTimeout(runSimulation, 300);
}

function resetSimulation() {
  ["sim-supply", "sim-demand", "sim-coverage"].forEach((id) => {
    document.getElementById(id).value = 0;
  });
  updateSimOutputs();
  runSimulation();
}

function simAlertCards(items, empty) {
  if (!items.length) return `<p class="card-sub">${empty}</p>`;
  return items
    .map(
      (a) => `
      <article class="alert-item ${a.level}">
        <div class="insight-kicker">${a.level}</div>
        <div class="insight-metric">${a.title}</div>
        <p class="insight-detail">${a.detail}</p>
      </article>`
    )
    .join("");
}

function renderSimulation(data) {
  const kpiRows = [
    { label: "Avg delivery time", key: "atd", scale: 1, digits: 2, unit: " min", lowerBetter: true },
    { label: "SLA breach (over 45 min)", key: "sla_breach", scale: 100, digits: 2, unit: "%", lowerBetter: true },
    { label: "Courier utilization", key: "utilization", scale: 100, digits: 2, unit: "%", lowerBetter: false },
    { label: "Completed orders", key: "orders", scale: 1, digits: 0, unit: "", lowerBetter: false },
  ];
  const html = kpiRows.map((r) => {
    const before = data.baseline[r.key] * r.scale;
    const after = data.simulated[r.key] * r.scale;
    const d = after - before;
    const cls = Math.abs(d) < 1e-9 ? "" : (r.lowerBetter ? d < 0 : d > 0) ? "sim-good" : "sim-bad";
    return `<tr><td>${r.label}</td><td>${fmtNum(before, r.digits)}${r.unit}</td><td>${fmtNum(after, r.digits)}${r.unit}</td><td class="${cls}">${signed(d, r.digits)}${r.unit}</td></tr>`;
  });
  const risk = data.gmv_at_risk;
  const rd = risk.simulated - risk.baseline;
  const riskCls = Math.abs(rd) < 1 ? "" : rd < 0 ? "sim-good" : "sim-bad";
  html.push(
    `<tr><td>GMV at risk (USD)</td><td>${fmtCompact(risk.baseline)}</td><td>${fmtCompact(risk.simulated)}</td><td class="${riskCls}">${rd > 0 ? "+" : rd < 0 ? "-" : ""}${fmtCompact(Math.abs(rd))}</td></tr>`
  );
  document.getElementById("sim-kpi-body").innerHTML = html.join("");

  document.getElementById("sim-city-body").innerHTML = (data.by_city_delta || [])
    .slice()
    .sort((a, b) => a.atd - b.atd)
    .map(
      (c) =>
        `<tr><td>${c.city}</td><td>${signed(c.atd, 2)} min</td><td>${signed(c.sla_breach * 100, 2)} pp</td><td>${signed(c.utilization * 100, 2)} pp</td><td>${signed(c.health, 1)}</td></tr>`
    )
    .join("");

  document.getElementById("sim-resolved").innerHTML = simAlertCards(data.alerts_resolved || [], "No alerts resolved.");
  document.getElementById("sim-added").innerHTML = simAlertCards(data.alerts_added || [], "No new alerts.");

  const m = data.model || {};
  const parts = [];
  if (m.atd) parts.push(`ATD MAE ${m.atd.holdout_mae.toFixed(2)} min (flat guess ${m.atd.naive_mae.toFixed(2)})`);
  if (m.pct_atd_gt_45) parts.push(`SLA MAE ${(m.pct_atd_gt_45.holdout_mae * 100).toFixed(2)} pp`);
  if (m.pct_zero_orders && m.pct_zero_orders.holdout_mae >= m.pct_zero_orders.naive_mae) {
    parts.push("idle restaurants: model no better than a flat guess, treat as indicative");
  }
  document.getElementById("sim-model").textContent = `Model error on July holdout: ${parts.join("; ")}.`;
}

async function runSimulation() {
  const status = document.getElementById("sim-status");
  if (!status) return;
  status.textContent = "Running scenario...";
  try {
    const res = await fetch(`${apiUrl("/api/simulate")}?${queryString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(simLevers()),
    });
    const data = await res.json();
    if (!res.ok) {
      status.textContent = data.error || "Scenario failed.";
      return;
    }
    status.textContent = `Applied to ${data.row_count} city-days in the current filters.`;
    renderSimulation(data);
  } catch (err) {
    status.textContent = "Scenario failed. Check the server log.";
  }
}
