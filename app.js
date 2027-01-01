import { deriveKey, open } from "./vault.js";
import { showDay } from "./map.js";

const $ = (selector, root = document) => root.querySelector(selector);
const REMEMBER_DAYS = 30;
const TABS = { overview: "한눈에", plan: "일정", stay: "숙소", food: "식사", play: "즐길거리", prep: "준비" };
const DAY_COLORS = ["#2b6a9e", "#b4581c", "#3d7a4b", "#8a4a86", "#8a6a12", "#3a7c7c"];
const dayColor = (i) => DAY_COLORS[i % DAY_COLORS.length];

let data; // 복호화된 { kakaoKey, trips }

/* ---------- 표시 도우미 ---------- */

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (value = "") => String(value).replace(/[&<>"']/g, (c) => ENTITIES[c]);
/** 여행 JSON의 글은 **굵게**와 줄바꿈만 허용한다. */
const rich = (value) => esc(value).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
const today = () => new Date().toLocaleDateString("sv"); // YYYY-MM-DD
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);

function shortDate(date) {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}(${"일월화수목금토"[new Date(date + "T00:00Z").getUTCDay()]})`;
}

function period({ start, end }) {
  const nights = dayDiff(end, start);
  return `${start.replaceAll("-", ".")} ~ ${shortDate(end)} · ${nights ? `${nights}박 ${nights + 1}일` : "당일"}`;
}

function countdown({ start, end }) {
  const now = today();
  if (now > end) return "다녀왔어요";
  const left = dayDiff(start, now);
  return left > 0 ? `D-${left}` : `여행 ${1 - left}일차`;
}

let toastTimer;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

/* ---------- 이 기기 기억: 추출 불가능한 키만 IndexedDB에 둔다 ---------- */

async function store(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("family-trip", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("auth");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise((resolve, reject) => {
    const tx = db.transaction("auth", mode);
    const request = run(tx.objectStore("auth"));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const forgetKey = () => store("readwrite", (s) => s.delete("key")).catch(() => {});

/* ---------- 입장 ---------- */

const fetchVault = async () => {
  const response = await fetch("vault.json", { cache: "no-cache" });
  if (!response.ok) throw new Error(`vault ${response.status}`);
  return response.json();
};

async function start() {
  const saved = await store("readonly", (s) => s.get("key")).catch(() => null);
  if (saved && saved.expires > Date.now()) {
    try {
      return enter(await open(saved.key, await fetchVault()));
    } catch (error) {
      if (error.name === "OperationError") await forgetKey(); // 비밀번호가 바뀌었다
    }
  } else if (saved) await forgetKey();
  $("#gate").hidden = false;
  $("#pw").focus();
}

$("#gateForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#gateSubmit");
  const error = $("#gateError");
  error.textContent = "";
  button.disabled = true;
  button.textContent = "확인 중…";
  try {
    const key = await deriveKey($("#pw").value);
    const opened = await open(key, await fetchVault());
    if ($("#remember").checked)
      await store("readwrite", (s) => s.put({ key, expires: Date.now() + REMEMBER_DAYS * 864e5 }, "key")).catch(() => {});
    $("#pw").value = "";
    enter(opened);
  } catch (cause) {
    error.textContent = cause.name === "OperationError"
      ? "비밀번호가 맞지 않아요. 다시 확인해 주세요."
      : "불러오지 못했어요. 인터넷 연결을 확인해 주세요.";
    $("#pw").select();
  } finally {
    button.disabled = false;
    button.textContent = "들어가기";
  }
});

$("#pwToggle").addEventListener("click", ({ currentTarget }) => {
  const show = $("#pw").type === "password";
  $("#pw").type = show ? "text" : "password";
  currentTarget.setAttribute("aria-pressed", show);
  currentTarget.textContent = show ? "숨김" : "보기";
});

function enter(opened) {
  data = opened;
  $("#gate").hidden = true;
  $("#app").hidden = false;
  addEventListener("hashchange", route);
  route();
}

/* ---------- 화면 전환: #/여행id/탭 ---------- */

let shown; // 지금 그려진 여행 id

function route() {
  const [, id, tab] = location.hash.split("/");
  const trip = data.trips.find((t) => t.id === id);
  if (!trip) {
    shown = null;
    document.title = "Family Trip";
    $("#app").innerHTML = hubView();
    scrollTo(0, 0);
    return;
  }
  if (shown !== id) {
    shown = id;
    document.title = trip.title;
    $("#app").innerHTML = tripView(trip);
    renderFood(trip, "전체");
    renderChecks(trip);
    const index = trip.days.findIndex((d) => d.date === today());
    selectDay(trip, index < 0 ? 0 : index);
    scrollTo(0, 0);
  }
  const current = TABS[tab] ? tab : "overview";
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== current;
  for (const link of document.querySelectorAll(".tabs a"))
    link.toggleAttribute("aria-current", link.dataset.tab === current);
  if (current === "plan") drawMap(trip);
}

/* ---------- 허브 ---------- */

function hubView() {
  const now = today();
  const upcoming = data.trips.filter((t) => t.end >= now).reverse(); // 가까운 여행 먼저
  const past = data.trips.filter((t) => t.end < now);
  const card = (t) => `
    <a class="trip-card" href="#/${esc(t.id)}">
      <span class="count">${countdown(t)}</span>
      <h3>${esc(t.title)}</h3>
      <p class="when">${period(t)}</p>
      <p>${rich(t.summary)}</p>
      <ol>${t.days.map((d, i) => `<li><b style="color:${dayColor(i)}">${shortDate(d.date)}</b> ${esc(d.title)}</li>`).join("")}</ol>
    </a>`;
  return `
    <header class="top"><div class="wrap">
      <h1>우리 가족 여행</h1>
      <p>여행을 고르면 일정, 숙소, 식사, 즐길거리를 볼 수 있어요.</p>
      <button class="btn ghost" data-act="lock">잠그기</button>
    </div></header>
    <main class="wrap hub">
      <h2>다가오는 여행</h2>
      <div class="cards">${upcoming.map(card).join("") || `<p class="empty">아직 잡힌 여행이 없어요.</p>`}</div>
      <h2>지난 여행</h2>
      <div class="cards">${past.map(card).join("") || `<p class="empty">다녀온 여행이 여기에 쌓여요.</p>`}</div>
    </main>`;
}

/* ---------- 여행 ---------- */

const entries = (trip, kind) => Object.entries(trip.places).filter(([, p]) => p.kind === kind);
const linkName = (name) => encodeURIComponent(name.replace(/[,/]/g, " "));
const point = (p) => `${linkName(p.name)},${p.lat},${p.lng}`;
const carLink = (trip, ids) => `https://map.kakao.com/link/by/car/${ids.map((id) => point(trip.places[id])).join("/")}`;

function placeLinks(p) {
  const phone = p.phone && `<a class="btn" href="tel:${esc(p.phone.replace(/[^\d+]/g, ""))}">전화</a>`;
  return `<div class="links">
    <a class="btn kakao" target="_blank" rel="noopener noreferrer" href="https://map.kakao.com/link/to/${point(p)}">길찾기</a>
    <a class="btn" target="_blank" rel="noopener noreferrer" href="https://map.kakao.com/link/map/${point(p)}">카카오맵</a>
    <a class="btn" target="_blank" rel="noopener noreferrer" href="https://map.naver.com/p/search/${encodeURIComponent(p.search ?? p.name)}">네이버</a>
    ${phone || ""}
    <button class="btn" data-act="copy" data-text="${esc(p.addr)}">주소 복사</button>
  </div>`;
}

function placeCard(p) {
  const rows = Object.entries({ 주소: p.addr, 전화: p.phone, ...p.info });
  return `<article class="card">
    <header>
      <div><h3>${esc(p.name)}</h3>${p.when ? `<p class="sub">${esc([p.area, p.when].filter(Boolean).join(" · "))}</p>` : ""}</div>
      ${p.reserve ? `<span class="tag ${p.reserve.level}">${esc(p.reserve.label)}</span>` : ""}
    </header>
    <dl>${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${rich(v)}</dd>`).join("")}</dl>
    ${p.tip ? `<p class="tip">${rich(p.tip)}</p>` : ""}
    ${placeLinks(p)}
  </article>`;
}

function tripView(trip) {
  const panel = (name, html) => `<section data-panel="${name}" aria-label="${TABS[name]}" hidden><h2 class="print-only">${TABS[name]}</h2>${html}</section>`;
  const list = (kinds) => `<div class="grid">${kinds.flatMap((k) => entries(trip, k)).map(([, p]) => placeCard(p)).join("")}</div>`;
  return `
    <header class="top"><div class="wrap">
      <a class="back" href="#/">← 모든 여행</a>
      <h1>${esc(trip.title)}</h1>
      <p><span class="count">${countdown(trip)}</span> ${period(trip)} · ${esc(trip.party)}</p>
      <button class="btn ghost" data-act="print">인쇄</button>
      <button class="btn ghost" data-act="lock">잠그기</button>
    </div></header>
    <nav class="tabs" aria-label="여행 정보"><div class="wrap">
      ${Object.entries(TABS).map(([key, label]) => `<a href="#/${esc(trip.id)}/${key}" data-tab="${key}">${label}</a>`).join("")}
    </div></nav>
    <main class="wrap">
      ${panel("overview", overview(trip))}
      ${panel("plan", plan(trip))}
      ${panel("stay", list(["stay"]))}
      ${panel("food", `<div class="chips" id="foodFilter"></div><div class="grid" id="foodList"></div>`)}
      ${panel("play", list(["play", "parking"]))}
      ${panel("prep", `<div id="checks"></div>`)}
      <p class="checked">정보 확인일 ${esc(trip.checked)}. 영업시간과 요금은 바뀔 수 있으니 방문 전에 전화로 확인하세요.</p>
    </main>`;
}

function overview(trip) {
  return `
    ${trip.notices?.length ? `<div class="notice"><h2>꼭 확인하세요</h2><ul>${trip.notices.map((n) => `<li>${rich(n)}</li>`).join("")}</ul></div>` : ""}
    ${trip.quickLinks?.length ? `<nav class="links quick-links" aria-label="당일 확인">${trip.quickLinks.map((key) =>
      `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(trip.sources[key])}">${esc(key)} ↗</a>`).join("")}</nav>` : ""}
    <div class="days">${trip.days.map((d, i) => `
      <article class="card day" style="--day:${dayColor(i)}">
        <p class="sub">${i + 1}일차 · ${shortDate(d.date)}</p>
        <h3>${esc(d.title)}</h3>
        <ul class="brief">${d.steps.map((s) => `<li><time>${esc(s.time.split("~")[0].trim())}</time> ${esc(s.title)}</li>`).join("")}</ul>
        ${d.weather ? `<p class="weather"><b>${esc(d.weather.sky)}</b> ${esc(d.weather.temp)}<br>${rich(d.weather.tip)}</p>` : ""}
        <button class="btn" data-act="open-day" data-day="${i}">자세한 일정과 지도</button>
      </article>`).join("")}
    </div>
    ${trip.weatherNote ? `<p class="note">${rich(trip.weatherNote)} <a target="_blank" rel="noopener noreferrer" href="https://www.weather.go.kr/">기상청 예보 보기</a></p>` : ""}
    ${trip.packing ? `<p class="note">${rich(trip.packing)}</p>` : ""}`;
}

/** 하루 일정에서 장소 순서를 뽑는다. 번호는 지도 핀과 일정표가 같이 쓴다. */
function stops(trip, dayIndex) {
  const badges = new Map();
  const path = [];
  let n = 0;
  for (const step of trip.days[dayIndex].steps) {
    for (const id of step.places ?? []) {
      if (path.at(-1) !== id) path.push(id);
      if (!badges.has(id)) badges.set(id, trip.places[id].kind === "stay" ? "숙소" : String(++n));
    }
    for (const id of step.alts ?? []) if (!badges.has(id)) badges.set(id, "대안");
  }
  return { badges, path };
}

function plan(trip) {
  return `
    <div class="chips" id="dayPick">
      ${trip.days.map((d, i) => `<button data-act="day" data-day="${i}" style="--day:${dayColor(i)}">${i + 1}일차 ${shortDate(d.date)}</button>`).join("")}
      <button data-act="day" data-day="all">전체</button>
    </div>
    <div class="plan">
      <div class="map-box">
        <div id="mapModes" role="group" aria-label="일정과 충전 경로"></div>
        <div id="map" class="map"></div>
        <div id="chargeInfo" aria-live="polite"></div>
        <div id="routeLinks" class="links"></div>
        <p class="route-note">선은 방문 순서예요. 실제 도로는 카카오맵에서 확인하세요. 모바일 웹에서는 경유지가 빠질 수 있어요.</p>
      </div>
      <div>${trip.days.map((d, i) => dayTimeline(trip, d, i)).join("")}</div>
    </div>`;
}

function dayTimeline(trip, day, index) {
  const { badges } = stops(trip, index);
  const place = (id, alt) => {
    const p = trip.places[id];
    return `<li class="${alt ? "alt" : ""}">
      <button class="pin" data-act="focus" data-id="${esc(id)}" data-day="${index}" aria-label="${esc(p.name)} 지도에서 보기">${badges.get(id)}</button>
      <span>${esc(p.name)}</span>
      <a class="btn kakao" target="_blank" rel="noopener noreferrer" href="https://map.kakao.com/link/to/${point(p)}" aria-label="${esc(p.name)} 길찾기">길찾기</a>
    </li>`;
  };
  return `<section class="timeline" data-day="${index}" style="--day:${dayColor(index)}">
    <h2>${index + 1}일차 <small>${shortDate(day.date)} · ${esc(day.title)}</small></h2>
    <ol>${day.steps.map((s) => `
      <li>
        <time>${esc(s.time)}</time>
        <h3>${esc(s.title)}</h3>
        ${s.text ? `<p>${rich(s.text)}</p>` : ""}
        ${s.notes?.length ? `<ul class="hints">${s.notes.map((n) => `<li>${rich(n)}</li>`).join("")}</ul>` : ""}
        <ul class="stops">${(s.places ?? []).map((id) => place(id)).join("")}${(s.alts ?? []).map((id) => place(id, true)).join("")}</ul>
      </li>`).join("")}
    </ol>
  </section>`;
}

let picked = 0; // 0부터 시작하는 일차 또는 "all"
let chargeRoute;

function selectDay(trip, day) {
  picked = day;
  for (const b of document.querySelectorAll("#dayPick button")) b.setAttribute("aria-pressed", b.dataset.day === String(day));
  for (const s of document.querySelectorAll(".timeline")) s.hidden = day !== "all" && s.dataset.day !== String(day);
  const routes = trip.days[day]?.chargeRoutes ?? [];
  $("#mapModes").innerHTML = routes.length ? ["일정 지도", ...routes.map((r) => r.label)].map((label, i) =>
    `<button data-act="map-mode" data-mode="${i}">${esc(label)}</button>`).join("") : "";
  selectMapMode(trip, 0);
}

function mapLayers(trip) {
  if (chargeRoute) {
    const { path } = chargeRoute;
    const badges = new Map(path.map((id, i) => [id, String(i + 1)]));
    return [{ path, badges, color: "#24463c", day: picked + 1 }];
  }
  const days = picked === "all" ? trip.days.map((_, i) => i) : [picked];
  return days.map((i) => ({ ...stops(trip, i), color: dayColor(i), day: i + 1 }));
}

function selectMapMode(trip, mode) {
  chargeRoute = trip.days[picked]?.chargeRoutes?.[mode - 1];
  for (const b of document.querySelectorAll("#mapModes button"))
    b.setAttribute("aria-pressed", Number(b.dataset.mode) === mode);
  $("#chargeInfo").innerHTML = chargeRoute ? `
    <h3>${esc(chargeRoute.summary)}</h3>
    <ol>${chargeRoute.path.map((id, i) => {
      const p = trip.places[id];
      const prev = chargeRoute.path[i - 1];
      return `<li><button data-act="route-stop" data-id="${esc(id)}">
        <b>${i + 1}</b><span>${esc(p.name)}${p.charging ? `<small>${esc(p.charging)}</small>` : ""}</span>
      </button>${prev && chargeRoute.path.length > 2 ? `<a class="btn" target="_blank" rel="noopener noreferrer"
        href="${carLink(trip, [prev, id])}" aria-label="${esc(trip.places[prev].name)}에서 ${esc(p.name)}까지 길찾기">${i} → ${i + 1} 길찾기</a>` : ""}</li>`;
    }).join("")}</ol>
    <p>${rich(chargeRoute.tip)}</p>
    ${chargeRoute.path.length > 2 ? '<p class="route-note">앱 없이 볼 때는 위의 번호별 길찾기로 한 구간씩 여세요.</p>' : ""}` : "";
  $("#routeLinks").innerHTML = mapLayers(trip).flatMap((layer) => {
    const day = trip.days[layer.day - 1];
    const path = chargeRoute?.path ?? day.drivePath ?? layer.path;
    const label = chargeRoute ? "카카오맵에서 충전 경로" : `${layer.day}일차 ${day.drivePath ? "자동차" : "일정"} 경로`;
    const links = [];
    // 카카오맵 길찾기 URL은 출발, 도착, 경유 5곳까지 받는다. 넘으면 이어지는 링크로 나눈다.
    for (let k = 0; k < path.length - 1; k += 6)
      links.push(carLink(trip, path.slice(k, k + 7)));
    return links.map((l, k) => `<a class="btn kakao" target="_blank" rel="noopener noreferrer" href="${l}">${label}${links.length > 1 ? ` ${k + 1}` : ""} 열기</a>`);
  }).join("");
}

async function drawMap(trip, focusId) {
  const layers = mapLayers(trip);
  try {
    await showDay($("#map"), data.kakaoKey, trip.places, layers, { focusId, popup: (p) => `<b>${esc(p.name)}</b><small>${esc(p.addr)}</small>${p.charging ? `<small>${esc(p.charging)}</small>` : ""}${placeLinks(p)}` });
  } catch (error) {
    $("#map").innerHTML = `<p class="empty">${data.kakaoKey
      ? `지도를 불러오지 못했어요.<br><small>관리자: 카카오 앱의 JavaScript SDK 도메인에 ${esc(location.origin)}이 있는지, 카카오맵 사용 설정이 ON인지 확인하세요.</small>`
      : "지도는 준비 중이에요."}<br>아래 버튼으로 카카오맵에서 전체 경로를 볼 수 있어요.</p>`;
    if (data.kakaoKey) console.error(error);
  }
}

function renderFood(trip, filter) {
  const all = entries(trip, "food").concat(entries(trip, "stay").filter(([, p]) => p.dining)).map(([, p]) => (p.dining ? { ...p, ...p.dining } : p));
  const filters = ["전체", ...new Set(all.map((p) => p.area)), "예약·웨이팅"];
  $("#foodFilter").innerHTML = filters.map((f) => `<button data-act="food" data-filter="${esc(f)}" aria-pressed="${f === filter}">${esc(f)}</button>`).join("");
  $("#foodList").innerHTML = all
    .filter((p) => filter === "전체" || (filter === "예약·웨이팅" ? p.reserve && p.reserve.level !== "walk" : p.area === filter))
    .map(placeCard).join("");
}

/* ---------- 체크리스트: 기기별 저장 ---------- */

const checkKey = (trip) => `family-trip:checks:${trip.id}`;
function loadChecks(trip) {
  try { return JSON.parse(localStorage.getItem(checkKey(trip))) ?? {}; } catch { return {}; }
}

function renderChecks(trip) {
  const state = loadChecks(trip);
  const items = trip.checklist.flatMap((g) => g.items);
  const done = items.filter((i) => state[i.id]).length;
  $("#checks").innerHTML = `
    <div class="progress"><progress max="${items.length}" value="${done}" aria-label="준비 진행률"></progress>
      <span>${done} / ${items.length}</span><button class="btn" data-act="reset-checks">모두 해제</button></div>
    <p class="sub">체크 표시는 이 기기에만 저장돼요.</p>
    <div class="grid">${trip.checklist.map((g) => `
      <fieldset class="card"><legend>${esc(g.group)}</legend>
        ${g.items.map((i) => `<label><input type="checkbox" data-check="${esc(i.id)}" ${state[i.id] ? "checked" : ""}><span>${rich(i.text)}</span></label>`).join("")}
      </fieldset>`).join("")}</div>`;
}

function saveChecks(trip, state) {
  try { localStorage.setItem(checkKey(trip), JSON.stringify(state)); } catch { toast("이 브라우저에서는 저장할 수 없어요"); }
}

/* ---------- 이벤트 ---------- */

const currentTrip = () => data.trips.find((t) => t.id === shown);

const actions = {
  async lock() {
    await forgetKey();
    history.replaceState(null, "", location.pathname);
    location.reload(); // 메모리의 복호화 내용까지 비운다
  },
  print: () => print(),
  copy: ({ text }) => navigator.clipboard.writeText(text).then(() => toast("주소를 복사했어요"), () => toast(text)),
  day({ day }) {
    selectDay(currentTrip(), day === "all" ? day : Number(day));
    drawMap(currentTrip());
  },
  "map-mode"({ mode }) {
    selectMapMode(currentTrip(), Number(mode));
    drawMap(currentTrip());
  },
  "route-stop"({ id }) {
    $("#map").scrollIntoView({ block: "center", behavior: "smooth" });
    drawMap(currentTrip(), id);
  },
  "open-day"({ day }) {
    selectDay(currentTrip(), Number(day));
    location.hash = `#/${shown}/plan`;
    scrollTo(0, 0);
  },
  focus({ id, day }) {
    if (picked !== "all" && picked !== Number(day)) selectDay(currentTrip(), Number(day));
    if (chargeRoute) selectMapMode(currentTrip(), 0);
    actions["route-stop"]({ id });
  },
  food: ({ filter }) => renderFood(currentTrip(), filter),
  "reset-checks"() {
    saveChecks(currentTrip(), {});
    renderChecks(currentTrip());
  },
};

$("#app").addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (target) actions[target.dataset.act](target.dataset);
});

$("#app").addEventListener("change", ({ target }) => {
  if (!target.dataset.check) return;
  const trip = currentTrip();
  saveChecks(trip, { ...loadChecks(trip), [target.dataset.check]: target.checked });
  const boxes = [...document.querySelectorAll("[data-check]")];
  const done = boxes.filter((b) => b.checked).length;
  $(".progress progress").value = done;
  $(".progress span").textContent = `${done} / ${boxes.length}`;
});

start();
