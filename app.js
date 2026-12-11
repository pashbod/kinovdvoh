// Кіно·Вдвох — спільний трекер фільмів і серіалів для пари.
// Без збірки: Firebase SDK підключається напряму з CDN Google.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot,
  collection, serverTimestamp, deleteField, arrayUnion, arrayRemove, writeBatch, Timestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig, TMDB_TOKEN } from "./config.js";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);

const APP_VERSION = "1.12";
const IMG = "https://image.tmdb.org/t/p/";
const REGION = "UA"; // країна для «Де подивитись» (дані JustWatch)
// MEGOGO немає в даних JustWatch, тому він додається вручну і працює лише як кнопка пошуку.
const MEGOGO_ID = -1;
const megogoUrl = (q) => `https://megogo.net/ua/search-extended?q=${encodeURIComponent(q)}`;
const youtubeTrailerUrl = (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
const MULTIPLEX_URL = "https://multiplex.ua/";
// У Multiplex немає пошуку з адресою, тому шукаємо сторінку фільму через Google лише по їхньому сайту
const multiplexSearchUrl = (title) => `https://www.google.com/search?q=${encodeURIComponent(`site:multiplex.ua/movie ${title}`)}`;
const jwSubs = () => (S.couple?.subs || []).filter((id) => id > 0);
const $app = document.getElementById("app");

// ---------- Стан застосунку ----------
const S = {
  user: null,          // Firebase user
  profile: null,       // users/{uid}
  couple: null,        // couples/{id}
  items: new Map(),    // couples/{id}/items
  ready: false,        // чи прийшли items
  unsubs: [],
  pendingName: "",
  search: { q: "", results: [], seq: 0 },
  listTab: "want",
  listFilter: "all",
  listQuery: "",       // пошук у списках
  listSort: "recent",  // сортування у списках
  imp: { stage: "idle", overwrite: false, defaultStatus: "watched" }, // імпорт
  recap: { mode: "month", y: new Date().getFullYear(), m: new Date().getMonth() }, // підсумки
  collage: { fmt: "story", kind: "all" },  // налаштування колажу
  season: {},          // tvId -> обраний сезон
  current: null,       // { type, data } — відкрита картка
  lastHash: null,
  flash: "",
  trailerOpen: {},     // tvId/movieId -> ключ YouTube, якщо трейлер розгорнуто
  disc: { type: "movie", anim: false }, // підбірка «На ваших підписках»
  pendingRender: false
};

// ---------- Утиліти ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));
const fmtMin = (m) => {
  m = Math.round(m || 0);
  if (!m) return "—";
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} год${r ? ` ${r} хв` : ""}` : `${r} хв`;
};
const yearOf = (d) => (d || "").slice(0, 4);
const ts = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : 0);
const fmtDate = (t) => {
  const ms = ts(t);
  return ms ? new Date(ms).toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric" }) : "";
};
const img = (p, size = "w342") => (p ? `${IMG}${size}${p}` : "");
const itemKey = (type, id) => `${type}_${id}`;
const me = () => S.user?.uid;
const partner = () => (S.couple?.members || []).find((u) => u !== me());
const nameOf = (uid) => S.couple?.names?.[uid] || "—";
const initial = (name) => esc((name || "?").trim().charAt(0).toUpperCase() || "?");
const avgEp = (d) => {
  const r = d.episode_run_time || [];
  return r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : 0;
};
const itemsArr = () => [...S.items.values()];
const ratingAvg = (it) => {
  const v = Object.values(it.ratings || {});
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

const ICON = {
  home: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'
};
const icon = (name, size = 22) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

// ---------- TMDB ----------
const tmdbCache = new Map();
const TOKEN_MISSING = !TMDB_TOKEN || TMDB_TOKEN.startsWith("PASTE");
function tmdb(path, params = {}) {
  if (TOKEN_MISSING) return Promise.reject(new Error("TMDB_TOKEN не вставлений у config.js"));
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set("language", params.language || "uk-UA");
  for (const [k, v] of Object.entries(params)) if (k !== "language") url.searchParams.set(k, v);
  const key = url.toString();
  if (tmdbCache.has(key)) return tmdbCache.get(key);
  const p = fetch(key, { headers: { Authorization: `Bearer ${TMDB_TOKEN}`, accept: "application/json" } })
    .then((r) => {
      if (!r.ok) throw new Error(`TMDB ${r.status}`);
      return r.json();
    });
  tmdbCache.set(key, p);
  p.catch(() => tmdbCache.delete(key));
  return p;
}

// ---------- Авторизація та підписки ----------
onAuthStateChanged(auth, async (user) => {
  S.unsubs.forEach((u) => u());
  S.unsubs = [];
  S.items.clear();
  S.couple = null;
  S.profile = null;
  S.ready = false;
  S.user = user;
  if (!user) return renderAuth();
  $app.innerHTML = `<div class="center muted">Завантаження…</div>`;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    S.profile = snap.exists() ? snap.data() : null;
  } catch (e) {
    return showFatal(e);
  }
  if (!S.profile?.coupleId) return renderPair();
  subscribeCouple(S.profile.coupleId);
});

function subscribeCouple(cid) {
  S.unsubs.push(onSnapshot(doc(db, "couples", cid), (s) => {
    S.couple = { id: cid, ...s.data() };
    render();
  }, showFatal));
  S.unsubs.push(onSnapshot(collection(db, "couples", cid, "items"), (qs) => {
    S.items.clear();
    qs.forEach((d) => S.items.set(d.id, { id: d.id, ...d.data() }));
    S.ready = true;
    render();
  }, showFatal));
}

function showFatal(err) {
  console.error(err);
  $app.innerHTML = `<div class="center"><div class="card narrow">
    <h2>Щось пішло не так</h2>
    <p class="muted">${esc(err?.code || err?.message || err)}</p>
    <button class="btn" data-action="reload">Перезавантажити</button></div></div>`;
}

// ---------- Екран входу ----------
function renderAuth(mode = "login", error = "") {
  const reg = mode === "register";
  $app.innerHTML = `
  <div class="center"><form class="card narrow auth" data-form="${reg ? "register" : "login"}">
    <div class="brand big">Кіно<span>·</span>Вдвох</div>
    <p class="muted">${reg ? "Створи акаунт, а потім об'єднайтесь у пару" : "Увійди, щоб побачити ваші списки"}</p>
    ${reg ? `<label class="field">Ім'я<input name="name" required maxlength="30" autocomplete="nickname"></label>` : ""}
    <label class="field">Email<input name="email" type="email" required autocomplete="email"></label>
    <label class="field">Пароль<input name="password" type="password" required minlength="6" autocomplete="${reg ? "new-password" : "current-password"}"></label>
    ${error ? `<p class="error">${esc(error)}</p>` : ""}
    <button class="btn primary" type="submit">${reg ? "Зареєструватися" : "Увійти"}</button>
    ${reg ? "" : `<button class="btn ghost" type="button" data-action="forgot">Забув пароль?</button>`}
    <button class="btn ghost" type="button" data-action="auth-mode" data-mode="${reg ? "login" : "register"}">
      ${reg ? "Вже є акаунт? Увійти" : "Немає акаунта? Зареєструватися"}</button>
  </form></div>`;
}

const AUTH_ERR = {
  "auth/invalid-credential": "Невірний email або пароль",
  "auth/wrong-password": "Невірний email або пароль",
  "auth/user-not-found": "Невірний email або пароль",
  "auth/email-already-in-use": "Цей email уже зареєстрований",
  "auth/weak-password": "Пароль має бути щонайменше 6 символів",
  "auth/invalid-email": "Некоректний email",
  "auth/too-many-requests": "Забагато спроб. Спробуй трохи пізніше",
  "auth/network-request-failed": "Немає з'єднання з інтернетом",
  "auth/missing-email": "Вкажи email",
  "auth/requires-recent-login": "З міркувань безпеки вийди й увійди знову, а потім повтори"
};

// ---------- Екран створення пари ----------
function renderPair(error = "") {
  const name = S.profile?.name || S.pendingName || "";
  $app.innerHTML = `
  <div class="center"><div class="card narrow">
    <h1 class="h1">Об'єднаймось у пару</h1>
    <p class="muted">Один створює пару й отримує код, другий вводить цей код.</p>
    <label class="field">Твоє ім'я<input id="pair-name" value="${esc(name)}" maxlength="30" required></label>
    ${error ? `<p class="error">${esc(error)}</p>` : ""}
    <button class="btn primary" data-action="create-couple">Створити пару</button>
    <div class="divider">або</div>
    <form class="row" data-form="join">
      <label class="field grow">Код від партнера<input name="code" maxlength="6" autocapitalize="characters" placeholder="Напр. K7M2QX" required></label>
      <button class="btn" type="submit">Приєднатися</button>
    </form>
    <button class="btn ghost" data-action="logout">Вийти</button>
  </div></div>`;
}

function pairName() {
  const v = document.getElementById("pair-name")?.value.trim();
  if (!v) { renderPair("Вкажи своє ім'я"); return null; }
  return v;
}

async function createCouple() {
  const name = pairName();
  if (!name) return;
  const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(crypto.getRandomValues(new Uint32Array(6)), (n) => ABC[n % ABC.length]).join("");
  try {
    await setDoc(doc(db, "couples", code), {
      members: [me()], names: { [me()]: name }, createdAt: serverTimestamp()
    });
    await setDoc(doc(db, "users", me()), { name, coupleId: code }, { merge: true });
    S.profile = { name, coupleId: code };
    subscribeCouple(code);
  } catch (e) {
    renderPair(`Не вдалося створити пару: ${e.code || e.message}`);
  }
}

async function joinCouple(code) {
  const name = pairName();
  if (!name) return;
  code = code.trim().toUpperCase();
  try {
    const ref = doc(db, "couples", code);
    const snap = await getDoc(ref);
    if (!snap.exists()) return renderPair("Пари з таким кодом немає. Перевір код");
    const members = snap.data().members || [];
    if (!members.includes(me())) {
      if (members.length >= 2) return renderPair("У цій парі вже двоє людей");
      await updateDoc(ref, { members: arrayUnion(me()), [`names.${me()}`]: name });
    }
    await setDoc(doc(db, "users", me()), { name, coupleId: code }, { merge: true });
    S.profile = { name, coupleId: code };
    subscribeCouple(code);
  } catch (e) {
    renderPair(`Не вдалося приєднатися: ${e.code || e.message}`);
  }
}

// ---------- Каркас і роутинг ----------
function route() {
  return (location.hash.slice(1) || "/").split("/").filter(Boolean);
}

function shell(content, active) {
  const link = (href, label, ic, key) =>
    `<a href="${href}" class="nav-link${active === key ? " active" : ""}"${active === key ? ' aria-current="page"' : ""}>${icon(ic)}<span>${label}</span></a>`;
  return `<div class="layout">
    <nav class="nav" aria-label="Головне меню">
      <div class="brand">Кіно<span>·</span>Вдвох</div>
      ${link("#/", "Головна", "home", "home")}
      ${link("#/lists", "Списки", "list", "lists")}
      ${link("#/cinema", "Кіно", "ticket", "cinema")}
      ${link("#/stats", "Статистика", "stats", "stats")}
      ${link("#/profile", "Профіль", "user", "profile")}
    </nav>
    <main class="main">${content}</main>
  </div>`;
}

function avatars() {
  const [a, b] = [me(), partner()];
  return `<div class="avatars">
    <span class="av me" title="${esc(nameOf(a))}">${initial(nameOf(a))}</span>
    ${b ? `<span class="av her" title="${esc(nameOf(b))}">${initial(nameOf(b))}</span>` : ""}
  </div>`;
}

function render() {
  if (!S.user || !S.couple) return;
  const ae = document.activeElement;
  // Не перемальовуємо сторінку, поки людина друкує в полі (інакше злетить фокус і текст).
  // Але якщо змінилась адреса — малюємо нову сторінку обов'язково.
  if (ae && ae.dataset && ae.dataset.keep && $app.contains(ae) && S.shownHash === location.hash) {
    S.pendingRender = true;
    return;
  }
  S.pendingRender = false;
  S.shownHash = location.hash;
  const [page, id] = route();
  if (page === "movie" || page === "tv") return renderDetail(page, id);
  S.lastHash = location.hash;
  if (page === "lists") { $app.innerHTML = shell(listsView(), "lists"); loadAvail(); return; }
  if (page === "stats") return void ($app.innerHTML = shell(statsView(), "stats"));
  if (page === "collage") { $app.innerHTML = shell(collageView(), "stats"); drawCollagePreview(); return; }
  if (page === "cinema") { $app.innerHTML = shell(cinemaView(), "cinema"); loadCinema(); return; }
  if (page === "profile") { $app.innerHTML = shell(profileView(), "profile"); loadSubsPicker(); return; }
  $app.innerHTML = shell(homeView(), "home");
  loadRecs();
  loadNext();
  loadDisc();
}

window.addEventListener("hashchange", () => {
  window.scrollTo(0, 0);
  render();
});

// ---------- Картки-рядки ----------
function posterBox(path, title, cls = "") {
  return path
    ? `<img class="poster ${cls}" src="${esc(img(path, "w342"))}" alt="" loading="lazy">`
    : `<div class="poster ${cls} noimg"><span>${esc(title)}</span></div>`;
}

function metaOf(it) {
  if (it.type === "movie") return `Фільм · ${esc(it.year || "—")} · ${fmtMin(it.runtime)}`;
  return `Серіал · ${esc(it.year || "—")} · ${it.seasons || "?"} сез. · ${it.episodes || "?"} серій`;
}

function ratingsMini(it) {
  const r = it.ratings || {};
  const a = r[me()], b = r[partner()];
  if (a == null && b == null) return "";
  return `<div class="mini-rates">
    ${a != null ? `<span class="c-me">${esc(nameOf(me()))} ${a}</span>` : ""}
    ${b != null ? `<span class="c-her">${esc(nameOf(partner()))} ${a != null ? b : "🙈"}</span>` : ""}
  </div>`;
}

function itemRow(it, extra = "", avail = false) {
  return `<a class="row-card" href="#/${it.type}/${it.tmdbId}">
    ${posterBox(it.poster, it.title, "sm")}
    <div class="grow col">
      <span class="title">${esc(it.title)}</span>
      <span class="muted small">${metaOf(it)}</span>
      ${extra ? `<span class="small">${extra}</span>` : ""}
      ${avail ? `<span class="avail small" data-avail="${it.type}/${it.tmdbId}"></span>` : ""}
    </div>
    ${ratingsMini(it)}
  </a>`;
}

function progressOf(it) {
  const n = Object.keys(it.progress || {}).length;
  return { n, total: it.episodes || 0, pct: it.episodes ? Math.round((n / it.episodes) * 100) : 0 };
}

// ---------- Головна ----------
function homeView() {
  const items = itemsArr();
  const watching = items.filter((i) => i.status === "watching").sort((a, b) => ts(b.updatedAt) - ts(a.updatedAt));
  const h = new Date().getHours();
  const greet = h < 12 ? "Доброго ранку" : h < 18 ? "Доброго дня" : "Доброго вечора";
  const solo = (S.couple.members || []).length < 2;
  return `
  <header class="top">
    <div class="col"><span class="muted">${greet}, ${esc(nameOf(me()))}</span><h1 class="h1">Що дивимось сьогодні?</h1></div>
    ${avatars()}
  </header>
  ${solo ? `<div class="banner">Ти поки сам(а) в парі. Надішли код <b>${esc(S.couple.id)}</b> партнеру, щоб приєднатися. <a href="#/profile">Детальніше</a></div>` : ""}
  <div class="search-row">
    <label class="search grow">${icon("search", 20)}<span class="sr">Пошук</span>
      <input id="q" data-keep="1" type="search" placeholder="Пошук фільмів і серіалів" autocomplete="off" value="${esc(S.search.q)}">
    </label>
    <button class="btn primary square" data-action="random" aria-label="Рандом із «Хочемо Лєрку»" title="Рандом із «Хочемо Лєрку»">${icon("dice", 22)}</button>
  </div>
  <div id="results">${resultsHTML()}</div>
  ${watching.length ? `<section class="sec"><h2>Продовжити</h2>${watching.map((it) => {
    const p = progressOf(it);
    if (it.type !== "tv") return itemRow(it, "Дивимось зараз");
    return `<div class="continue">${itemRow(it, `<span class="bar"><span style="width:${p.pct}%"></span></span> ${p.n} з ${p.total || "?"} серій${it.togetherOnly ? " · тільки разом" : ""}`)}
      <div class="next-ep" data-next="${it.id}"><span class="muted small">Шукаю наступну серію…</span></div></div>`;
  }).join("")}</section>` : ""}
  ${!items.length ? `<div class="empty-home"><b>Почніть зі списку 🍿</b><span class="muted small">Знайдіть фільм через пошук і натисніть «Хочемо Лєрку» — тоді запрацюють рандом, «Продовжити» і рекомендації.</span></div>` : ""}
  ${subsSection()}
  <section class="sec"><h2>Рекомендації для вас</h2><p class="muted small" id="recs-why"></p><div class="hscroll" id="recs"><span class="muted small">Завантаження…</span></div></section>
  <p class="tmdb-note">Дані про фільми: TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
}

function resultsHTML() {
  const { q, results, loading, error } = S.search;
  if (!q || q.length < 2) return "";
  if (error) return `<p class="error">${esc(error)}</p>`;
  if (loading && !results.length) return `<p class="muted small">Шукаю…</p>`;
  if (!results.length) return `<p class="muted small">Нічого не знайшлось</p>`;
  return `<div class="results">${results.map((r) => {
    const type = r.media_type;
    const title = type === "movie" ? r.title : r.name;
    const year = yearOf(type === "movie" ? r.release_date : r.first_air_date);
    const inList = S.items.get(itemKey(type, r.id));
    const st = inList ? { want: "Хочемо Лєрку", watching: "Дивимось", watched: "Подивились" }[inList.status] : "";
    return `<a class="row-card" href="#/${type}/${r.id}">
      ${posterBox(r.poster_path, title, "sm")}
      <div class="grow col"><span class="title">${esc(title)}</span>
      <span class="muted small">${type === "movie" ? "Фільм" : "Серіал"}${year ? ` · ${esc(year)}` : ""}</span></div>
      ${st ? `<span class="tag">${st}</span>` : ""}
    </a>`;
  }).join("")}</div>`;
}

let searchTimer;
function onSearchInput(value) {
  S.search.q = value;
  clearTimeout(searchTimer);
  if (value.trim().length < 2) {
    S.search.results = [];
    S.search.error = "";
    updateResults();
    return;
  }
  S.search.loading = true;
  searchTimer = setTimeout(async () => {
    const seq = ++S.search.seq;
    try {
      const data = await tmdb("search/multi", { query: value.trim(), include_adult: "false" });
      if (seq !== S.search.seq) return; // прийшла відповідь на старий запит — ігноруємо
      S.search.results = (data.results || []).filter((r) => r.media_type === "movie" || r.media_type === "tv").slice(0, 12);
      S.search.error = "";
    } catch (e) {
      if (seq !== S.search.seq) return;
      S.search.error = TOKEN_MISSING ? "Не вставлений TMDB_TOKEN у config.js"
        : e.message.includes("401") ? "TMDB відхилив ключ (401). Перевір TMDB_TOKEN у config.js"
        : "Не вдалося виконати пошук. Перевір інтернет";
    }
    S.search.loading = false;
    updateResults();
  }, 350);
}
function updateResults() {
  const el = document.getElementById("results");
  if (el) el.innerHTML = resultsHTML();
}

async function loadRecs() {
  const box = document.getElementById("recs");
  if (!box) return;
  const why = document.getElementById("recs-why");
  const watched = itemsArr().filter((i) => i.status === "watched").sort((a, b) => ts(b.watchedAt) - ts(a.watchedAt));
  const src = watched.find((i) => (ratingAvg(i) ?? 0) >= 8) || watched[0];
  let list = [];
  try {
    if (src) {
      const d = await tmdb(`${src.type}/${src.tmdbId}/recommendations`);
      list = (d.results || []).map((r) => ({ ...r, media_type: src.type }));
      if (why) why.textContent = `Бо вам сподобалось «${src.title}»`;
    }
    if (!list.length) {
      const d = await tmdb("trending/all/week");
      list = (d.results || []).filter((r) => r.media_type === "movie" || r.media_type === "tv");
      if (why) why.textContent = "Популярне цього тижня";
    }
  } catch (e) {
    if (document.getElementById("recs")) box.innerHTML = `<span class="error small">Не вдалося завантажити рекомендації</span>`;
    return;
  }
  list = list.filter((r) => !S.items.has(itemKey(r.media_type, r.id))).slice(0, 12);
  if (!document.body.contains(box)) return;
  box.innerHTML = list.map((r) => posterTile(r.media_type, r.id, r.media_type === "movie" ? r.title : r.name, r.poster_path,
    yearOf(r.media_type === "movie" ? r.release_date : r.first_air_date))).join("") || `<span class="muted small">Поки нічого</span>`;
}

function posterTile(type, id, title, path, sub) {
  return `<a class="tile" href="#/${type}/${id}">${posterBox(path, title)}
    <span class="title small">${esc(title)}</span>${sub ? `<span class="muted small">${esc(sub)}</span>` : ""}</a>`;
}

function randomPick() {
  const want = itemsArr().filter((i) => i.status === "want");
  if (!want.length) {
    alertMsg("Список «Хочемо Лєрку» поки порожній. Додай щось через пошук.");
    return;
  }
  const it = want[Math.floor(Math.random() * want.length)];
  S.flash = "Рандом обрав для вас це!";
  location.hash = `#/${it.type}/${it.tmdbId}`;
}

function alertMsg(text) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.className = "show";
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.className = ""), 3000);
}

// ---------- Картка фільму / серіалу ----------
async function renderDetail(type, id) {
  const hash = location.hash;
  if (S.lastHash !== hash) {
    S.lastHash = hash;
    $app.innerHTML = shell(`<div class="center muted">Завантаження…</div>`, "");
  }
  let data, season = null;
  try {
    data = await tmdb(`${type}/${id}`, { append_to_response: `recommendations,videos,watch/providers${type === "movie" ? ",release_dates" : ""}`, include_video_language: "uk,en" });
    if (!data.overview) {
      const en = await tmdb(`${type}/${id}`, { language: "en-US" });
      data = { ...data, overview: en.overview };
    }
    if (type === "tv") {
      const seasons = (data.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0);
      const it = S.items.get(itemKey(type, id));
      if (S.season[id] == null) S.season[id] = firstOpenSeason(seasons, it);
      if (seasons.length) season = await tmdb(`tv/${id}/season/${S.season[id]}`);
    }
  } catch (e) {
    if (location.hash !== hash) return;
    $app.innerHTML = shell(`<div class="card"><h2>Не вдалося завантажити</h2><p class="muted">${esc(e.message)}</p>
      <button class="btn" data-action="back">Назад</button></div>`, "");
    return;
  }
  if (location.hash !== hash) return; // користувач уже пішов на іншу сторінку
  S.current = { type, data };
  $app.innerHTML = shell(detailView(type, data, season), "");
}

function firstOpenSeason(seasons, it) {
  const prog = it?.progress || {};
  for (const s of seasons) {
    for (let e = 1; e <= s.episode_count; e++) if (!prog[`${s.season_number}-${e}`]) return s.season_number;
  }
  return seasons[0]?.season_number || 1;
}

function detailView(type, d, season) {
  const it = S.items.get(itemKey(type, d.id));
  const title = type === "movie" ? d.title : d.name;
  const orig = type === "movie" ? d.original_title : d.original_name;
  const year = type === "movie" ? yearOf(d.release_date)
    : `${yearOf(d.first_air_date)}${d.last_air_date && yearOf(d.last_air_date) !== yearOf(d.first_air_date) ? `–${yearOf(d.last_air_date)}` : ""}`;
  const genres = (d.genres || []).map((g) => g.name).join(", ");
  const status = it?.status || "";
  const flash = S.flash;
  S.flash = "";

  let facts;
  if (type === "movie") {
    const end = d.runtime ? new Date(Date.now() + d.runtime * 60000).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "—";
    facts = fact("Тривалість", fmtMin(d.runtime)) + fact("Якщо почати зараз", d.runtime ? `до ${end}` : "—")
      + fact("Рейтинг TMDB", d.vote_average ? d.vote_average.toFixed(1) : "—");
  } else {
    const ep = avgEp(d);
    facts = fact("Сезонів", d.number_of_seasons || "—") + fact("Серій", d.number_of_episodes || "—")
      + fact("Увесь серіал", ep && d.number_of_episodes ? `≈ ${fmtMin(ep * d.number_of_episodes)}` : "—");
  }

  const statusBtn = (val, label) =>
    `<button class="seg${status === val ? " on" : ""}" aria-pressed="${status === val}" data-action="status" data-status="${val}">${label}</button>`;

  const recs = (d.recommendations?.results || []).slice(0, 12);

  return `
  <div class="hero"${d.backdrop_path ? ` style="background-image:url('${esc(img(d.backdrop_path, "w780"))}')"` : ""}>
    <button class="icon-btn" data-action="back" aria-label="Назад">${icon("back")}</button>
  </div>
  <div class="detail">
    ${flash ? `<div class="banner">${esc(flash)}</div>` : ""}
    <div class="head">
      ${posterBox(d.poster_path, title, "lg")}
      <div class="col">
        <h1 class="h1">${esc(title)}</h1>
        ${orig && orig !== title ? `<span class="muted small">${esc(orig)}</span>` : ""}
        <span class="muted small">${type === "movie" ? "Фільм" : "Серіал"} · ${esc(year || "—")}${genres ? ` · ${esc(genres)}` : ""}</span>
      </div>
    </div>
    <div class="facts">${facts}</div>
    ${d.overview ? `<p class="overview">${esc(d.overview)}</p>` : ""}
    ${trailerBlock(d)}
    <div class="segs" role="group" aria-label="Статус">
      ${statusBtn("want", "Хочемо Лєрку")}${statusBtn("watching", "Дивимось")}${statusBtn("watched", "Подивились")}
    </div>
    ${it ? `<p class="muted small">Додав(ла): ${esc(nameOf(it.addedBy))}${it.watchedAt && status === "watched" ? ` · подивились ${esc(fmtDate(it.watchedAt))}` : ""}</p>` : ""}
    ${status === "watched"
      ? `${ratingBlock(it, d.id)}${type === "tv" ? tvBlock(d, it, season) : ""}${providersBlock(d)}`
      : `${type === "movie" ? cinemaBlock(d) : ""}${type === "tv" ? tvBlock(d, it, season) : ""}${providersBlock(d)}${ratingBlock(it, d.id)}`}
    ${recs.length ? `<section class="sec"><h2>Схожі</h2><div class="hscroll">${recs.map((r) => {
      const t = r.media_type || type;
      return posterTile(t, r.id, t === "movie" ? r.title : r.name, r.poster_path, yearOf(t === "movie" ? r.release_date : r.first_air_date));
    }).join("")}</div></section>` : ""}
    ${it ? `<button class="btn ghost danger" data-action="remove">Прибрати зі списків</button>` : ""}
  </div>`;
}

function fact(label, value) {
  return `<div class="fact"><span class="muted small">${label}</span><b>${esc(value)}</b></div>`;
}

function ratingBlock(it, tmdbId) {
  const r = it?.ratings || {};
  const c = it?.comments || {};
  const mine = r[me()];
  const p = partner();
  const theirs = p ? r[p] : undefined;
  // Сліпі оцінки: оцінку партнера видно тільки після того, як ти поставиш свою
  const hidden = theirs != null && mine == null;
  const avg = hidden ? null : ratingAvg(it || {});
  // Анімацію відкриття показуємо лише в перші миті після своєї оцінки (сторінка може перемалюватися кілька разів)
  const reveal = S.revealFor?.id === tmdbId && Date.now() < S.revealFor.until && !hidden && theirs != null;
  const diff = !hidden && theirs != null && mine != null ? Math.abs(mine - theirs) : null;
  const verdict = diff == null ? "" : diff === 0 ? "Ідеальний збіг! 💞" : diff <= 1 ? "Майже однаково 👌" : diff >= 4 ? "Ого, ось це розбіжність 😅" : "";
  const btns = Array.from({ length: 10 }, (_, i) => i + 1).map((v) =>
    `<button class="rate${mine != null && v <= mine ? " on" : ""}" data-action="rate" data-val="${v}" aria-label="Оцінка ${v}" aria-pressed="${mine === v}">${v}</button>`
  ).join("");
  return `<section class="sec"><h2>Наші оцінки</h2>
    <div class="card">
      <div class="rate-row"><span class="av me sm">${initial(nameOf(me()))}</span><div class="rates">${btns}</div></div>
      ${p ? `<div class="rate-row"><span class="av her sm">${initial(nameOf(p))}</span>
        ${hidden ? `<span class="sealed">🙈 Оцінка від «${esc(nameOf(p))}» уже є, але схована. Постав свою — і побачиш</span>`
          : theirs != null ? `<span class="c-her big-num${reveal ? " reveal" : ""}">${theirs} / 10</span>`
          : `<span class="muted small">${esc(nameOf(p))}: оцінки ще немає${mine != null ? " — твою оцінку теж не видно, поки не оцінить" : ""}</span>`}</div>` : ""}
      ${avg != null && theirs != null && mine != null ? `<div class="avg${reveal ? " reveal" : ""}"><span class="muted">Середня пари</span><b>${avg.toFixed(1)}</b></div>` : ""}
      ${verdict ? `<div class="verdict${reveal ? " reveal" : ""}">${verdict}</div>` : ""}
    </div>
    <label class="field">Мій коментар
      <textarea rows="2" data-keep="1" data-change="comment" maxlength="500" placeholder="Що запам'яталось?">${esc(c[me()] || "")}</textarea>
    </label>
    ${p && c[p] ? `<p class="small"><b class="c-her">${esc(nameOf(p))}:</b> ${esc(c[p])}</p>` : ""}
  </section>`;
}

function tvBlock(d, it, season) {
  const seasons = (d.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0);
  const prog = it?.progress || {};
  const watchedN = Object.keys(prog).length;
  const total = d.number_of_episodes || 0;
  const pct = total ? Math.round((watchedN / total) * 100) : 0;
  const cur = S.season[d.id];
  const eps = (season?.episodes || []);
  const seasonMin = eps.reduce((a, e) => a + (e.runtime || 0), 0);
  const allDone = eps.length && eps.every((e) => prog[`${cur}-${e.episode_number}`]);
  return `
  <div class="card">
    <div class="between small"><b>Наш прогрес</b><span class="muted">${watchedN} з ${total || "?"} серій</span></div>
    <span class="bar"><span style="width:${pct}%"></span></span>
    <button class="toggle${it?.togetherOnly ? " on" : ""}" data-action="together" aria-pressed="${!!it?.togetherOnly}">
      ${icon("lock", 18)} Дивимось тільки разом</button>
  </div>
  <div class="tabs" role="tablist" aria-label="Сезони">
    ${seasons.map((s) => `<button role="tab" class="tab${s.season_number === cur ? " on" : ""}" aria-selected="${s.season_number === cur}"
      data-action="season" data-n="${s.season_number}">S${s.season_number}</button>`).join("")}
  </div>
  <div class="between"><h2>Сезон ${cur}</h2><span class="muted small">${eps.length} серій${seasonMin ? ` · ${fmtMin(seasonMin)}` : ""}</span></div>
  <div class="col gap8">
    ${eps.map((e) => {
      const done = !!prog[`${cur}-${e.episode_number}`];
      return `<div class="ep">
        <span class="muted small epn">E${e.episode_number}</span>
        <div class="grow col"><span class="title small">${esc(e.name || `Серія ${e.episode_number}`)}</span>
          <span class="muted small">${e.runtime ? fmtMin(e.runtime) : "тривалість невідома"}</span></div>
        <button class="check${done ? " on" : ""}" data-action="ep" data-s="${cur}" data-e="${e.episode_number}" data-min="${e.runtime || 0}"
          aria-pressed="${done}" aria-label="${done ? "Зняти позначку" : "Позначити переглянутою"}">${icon("check", 18)}</button>
      </div>`;
    }).join("")}
    ${eps.length ? `<button class="btn ghost" data-action="season-all" data-on="${allDone ? 0 : 1}">${allDone ? "Зняти позначки з сезону" : "Відмітити весь сезон"}</button>` : ""}
  </div>`;
}

// ---------- Запис у Firestore ----------
function baseFields(type, d) {
  return {
    type,
    tmdbId: d.id,
    title: type === "movie" ? d.title : d.name,
    poster: d.poster_path || null,
    year: type === "movie" ? yearOf(d.release_date) : yearOf(d.first_air_date),
    runtime: type === "movie" ? (d.runtime || 0) : avgEp(d),
    genres: (d.genres || []).map((g) => g.name),
    episodes: type === "tv" ? (d.number_of_episodes || 0) : null,
    seasons: type === "tv" ? (d.number_of_seasons || 0) : null
  };
}

function curRef() {
  const { type, data } = S.current;
  return doc(db, "couples", S.couple.id, "items", itemKey(type, data.id));
}
function curItem() {
  const { type, data } = S.current;
  return S.items.get(itemKey(type, data.id));
}

// Створює документ, якщо його ще нема, і застосовує зміни (ключі з крапками = вкладені поля).
async function upsert(changes, defaultStatus = "want") {
  const ref = curRef();
  try {
    if (!curItem()) {
      const { type, data } = S.current;
      await setDoc(ref, {
        ...baseFields(type, data),
        addedBy: me(), addedAt: serverTimestamp(), updatedAt: serverTimestamp(),
        status: defaultStatus, ratings: {}, comments: {}, progress: {}, togetherOnly: false
      });
    }
    await updateDoc(ref, { ...changes, updatedAt: serverTimestamp() });
  } catch (e) {
    console.error(e);
    alertMsg(`Не вдалося зберегти: ${e.code || e.message}`);
  }
}

function setStatus(status) {
  const it = curItem();
  if (it?.status === status) return;
  const ch = { status };
  if (status === "watched") ch.watchedAt = serverTimestamp();
  upsert(ch, status);
}

function rate(val) {
  const it = curItem();
  const mine = it?.ratings?.[me()];
  if (mine == null && it?.ratings?.[partner()] != null) S.revealFor = { id: S.current.data.id, until: Date.now() + 1500 };
  const ch = { [`ratings.${me()}`]: mine === val ? deleteField() : val };
  if (!it || it.status === "want") { ch.status = "watched"; ch.watchedAt = serverTimestamp(); }
  upsert(ch, "watched");
}

function toggleEp(s, e, min) {
  const it = curItem();
  const key = `${s}-${e}`;
  const done = !!it?.progress?.[key];
  const ch = { [`progress.${key}`]: done ? deleteField() : min, [`progressAt.${key}`]: done ? deleteField() : Date.now() };
  const count = Object.keys(it?.progress || {}).length + (done ? -1 : 1);
  const total = S.current.data.number_of_episodes || 0;
  if (!done && total && count >= total) { ch.status = "watched"; ch.watchedAt = serverTimestamp(); }
  else if (!it || it.status === "want") ch.status = "watching";
  upsert(ch, "watching");
}

async function toggleSeason(on) {
  const { data } = S.current;
  const n = S.season[data.id];
  const season = await tmdb(`tv/${data.id}/season/${n}`);
  const it = curItem();
  const ch = {};
  for (const e of season.episodes || []) {
    const key = `${n}-${e.episode_number}`;
    if (on && !it?.progress?.[key]) { ch[`progress.${key}`] = e.runtime || 0; ch[`progressAt.${key}`] = Date.now(); }
    if (!on && it?.progress?.[key]) { ch[`progress.${key}`] = deleteField(); ch[`progressAt.${key}`] = deleteField(); }
  }
  if (on && (!it || it.status === "want")) ch.status = "watching";
  if (Object.keys(ch).length) upsert(ch, "watching");
}

async function removeItem() {
  if (!confirm("Прибрати з усіх списків? Оцінки й прогрес теж зникнуть.")) return;
  try {
    await deleteDoc(curRef());
  } catch (e) {
    alertMsg(`Не вдалося видалити: ${e.code || e.message}`);
  }
}

// ---------- Списки ----------
const LIST_SORTS = [
  ["recent", "Нові спочатку"],
  ["old", "Старі спочатку"],
  ["title", "Назва А–Я"],
  ["mine", "Моя оцінка"],
  ["short", "Коротші спочатку"],
  ["year", "Рік: новіші"]
];

function listItems() {
  let list = itemsArr().filter((i) => i.status === S.listTab);
  if (S.listFilter !== "all") list = list.filter((i) => i.type === S.listFilter);
  const q = S.listQuery.trim().toLocaleLowerCase("uk");
  if (q) list = list.filter((i) => (i.title || "").toLocaleLowerCase("uk").includes(q));
  const dateKey = S.listTab === "watched" ? "watchedAt" : S.listTab === "watching" ? "updatedAt" : "addedAt";
  const len = (i) => (i.type === "movie" ? (i.runtime || 0) : (i.runtime || 0) * (i.episodes || 0)) || Infinity;
  const cmp = {
    recent: (a, b) => ts(b[dateKey]) - ts(a[dateKey]),
    old: (a, b) => ts(a[dateKey]) - ts(b[dateKey]),
    title: (a, b) => (a.title || "").localeCompare(b.title || "", "uk"),
    mine: (a, b) => (b.ratings?.[me()] ?? -1) - (a.ratings?.[me()] ?? -1),
    short: (a, b) => len(a) - len(b),
    year: (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0)
  }[S.listSort] || ((a, b) => ts(b[dateKey]) - ts(a[dateKey]));
  return list.sort(cmp);
}

function listBodyHTML() {
  const list = listItems();
  const wantMin = S.listTab === "want"
    ? list.reduce((a, i) => a + (i.type === "movie" ? (i.runtime || 0) : (i.runtime || 0) * (i.episodes || 0)), 0) : 0;
  const empty = S.listQuery.trim()
    ? `Нічого не знайшлось за «${esc(S.listQuery.trim())}»`
    : "Тут поки порожньо. Знайди щось через пошук на головній.";
  return `${wantMin ? `<p class="muted small">Якщо подивитись усе: ≈ ${fmtMin(wantMin)}</p>` : ""}
  <div class="col gap10">
    ${list.length ? list.map((it) => {
      let extra = "";
      if (it.status === "watched") extra = esc(fmtDate(it.watchedAt));
      else if (it.status === "watching" && it.type === "tv") {
        const p = progressOf(it);
        extra = `${p.n} з ${p.total || "?"} серій${it.togetherOnly ? " · тільки разом" : ""}`;
      } else extra = `Додав(ла): ${esc(nameOf(it.addedBy))}`;
      return itemRow(it, extra, it.status !== "watched");
    }).join("") : `<div class="empty muted">${empty}</div>`}
  </div>`;
}

function updateListBody() {
  const el = document.getElementById("list-body");
  if (!el) return;
  el.innerHTML = listBodyHTML();
  loadAvail();
}

function listsView() {
  const all = itemsArr();
  const tabs = [["want", "Хочемо Лєрку"], ["watching", "Дивимось"], ["watched", "Подивились"]];
  const chip = (val, label) =>
    `<button class="chip${S.listFilter === val ? " on" : ""}" aria-pressed="${S.listFilter === val}" data-action="list-filter" data-f="${val}">${label}</button>`;
  return `
  <h1 class="h1">Наші списки</h1>
  <div class="segs" role="tablist">
    ${tabs.map(([k, l]) => `<button role="tab" class="seg${S.listTab === k ? " on" : ""}" aria-selected="${S.listTab === k}"
      data-action="list-tab" data-tab="${k}"><span>${l}</span><span class="seg-n">${all.filter((i) => i.status === k).length}</span></button>`).join("")}
  </div>
  <div class="list-tools">
    <label class="search grow small-search">${icon("search", 18)}<span class="sr">Пошук у списку</span>
      <input id="lq" type="search" data-keep="1" placeholder="Пошук у списку" autocomplete="off" value="${esc(S.listQuery)}">
    </label>
    <label class="sort"><span class="sr">Сортування</span>
      <select id="lsort">${LIST_SORTS.map(([k, l]) => `<option value="${k}"${S.listSort === k ? " selected" : ""}>${l}</option>`).join("")}</select>
    </label>
  </div>
  <div class="chips">${chip("all", "Усе")}${chip("movie", "Фільми")}${chip("tv", "Серіали")}</div>
  <div id="list-body">${listBodyHTML()}</div>`;
}

// ---------- Експорт / резервна копія ----------
function csvCell(v) {
  let t = v == null ? "" : String(v);
  // Захист від «формул» в Excel/Sheets (CSV injection): текст, що починається з = + - @, робимо звичайним текстом
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function downloadFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportCSV() {
  const a = me(), b = partner();
  const st = { want: "Хочемо Лєрку", watching: "Дивимось", watched: "Подивились" };
  const iso = (t) => { const ms = ts(t); return ms ? new Date(ms).toISOString().slice(0, 10) : ""; };
  const head = ["Тип", "Назва", "Рік", "Статус", "Додав(ла)", "Додано", "Подивились",
    `Оцінка: ${nameOf(a)}`, `Оцінка: ${b ? nameOf(b) : "партнер"}`, `Коментар: ${nameOf(a)}`, `Коментар: ${b ? nameOf(b) : "партнер"}`,
    "Переглянуто серій", "Всього серій", "Тривалість, хв", "Жанри", "TMDB ID", "Посилання"];
  const rows = itemsArr().sort((x, y) => ts(y.addedAt) - ts(x.addedAt)).map((i) => [
    i.type === "movie" ? "Фільм" : "Серіал", i.title, i.year, st[i.status] || i.status, nameOf(i.addedBy),
    iso(i.addedAt), iso(i.watchedAt), i.ratings?.[a] ?? "", b ? (i.ratings?.[b] ?? "") : "",
    i.comments?.[a] ?? "", b ? (i.comments?.[b] ?? "") : "",
    i.type === "tv" ? Object.keys(i.progress || {}).length : "", i.type === "tv" ? (i.episodes || "") : "",
    i.type === "movie" ? (i.runtime || "") : "", (i.genres || []).join(", "), i.tmdbId,
    `https://www.themoviedb.org/${i.type}/${i.tmdbId}`
  ]);
  // ﻿ на початку — щоб Excel правильно показав кирилицю
  const csv = "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  downloadFile(`kino-vdvoh-${new Date().toISOString().slice(0, 10)}.csv`, csv, "text/csv;charset=utf-8");
  alertMsg(`Збережено ${rows.length} записів`);
}

function exportJSON() {
  const clean = (v) => (v && typeof v.toMillis === "function" ? new Date(v.toMillis()).toISOString() : v);
  const items = itemsArr().map((i) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, clean(v)])));
  const data = { app: "Кіно·Вдвох", version: APP_VERSION, exportedAt: new Date().toISOString(),
    couple: { id: S.couple.id, names: S.couple.names, subs: S.couple.subs || [] }, items };
  downloadFile(`kino-vdvoh-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json");
  alertMsg(`Резервну копію збережено (${items.length} записів)`);
}

// ---------- Імпорт (JSON-копія або CSV) ----------
const IMPORT_MAX_BYTES = 3 * 1024 * 1024;
const IMPORT_MAX_ITEMS = 3000;
const STATUS_FROM_TEXT = {
  "хочемо лєрку": "want", "хочемо": "want", "хочемо подивитись": "want", "want": "want",
  "дивимось": "watching", "watching": "watching",
  "подивились": "watched", "watched": "watched"
};

function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] || "";
  // Excel з українською локаллю часто зберігає CSV через «;»
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}
// Знімаємо наш захист від формул: '=… → =…
const unguard = (t) => (/^'[=+\-@]/.test(t) ? t.slice(1) : t);
const clampText = (t, n) => String(t ?? "").slice(0, n);
const validRating = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : null;
};
const toTs = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : Timestamp.fromDate(d);
};

function importBoxHTML() {
  const im = S.imp;
  if (im.stage === "idle" || im.stage === "error") return `
    <span class="muted small">Підтримується наша копія (.json або .csv з цього застосунку) і CSV з інших сервісів (наприклад, Letterboxd) з колонками «Назва/Name» і «Рік/Year».</span>
    ${im.stage === "error" ? `<p class="error">${esc(im.error)}</p>` : ""}
    <label class="btn file-btn">Обрати файл…<input id="imp-file" type="file" accept=".json,.csv,application/json,text/csv"></label>`;
  if (im.stage === "parsing") return `<p class="small">Читаю файл і шукаю фільми в TMDB… ${im.done || 0} з ${im.total || "?"}</p>`;
  if (im.stage === "importing") return `<p class="small">Записую… ${im.done || 0} з ${im.total || "?"}</p>`;
  if (im.stage === "done") return `<div class="banner ok">Готово: імпортовано ${im.written} записів${im.skipped ? `, пропущено ${im.skipped} (вже були)` : ""}.</div>
    <button class="btn ghost" data-action="imp-reset">Імпортувати ще</button>`;
  // preview
  const c = im.cands;
  const existing = c.filter((x) => S.items.has(itemKey(x.type, x.tmdbId)));
  const fresh = c.length - existing.length;
  const toWrite = im.overwrite ? c.length : fresh;
  return `
    <p class="small"><b>${esc(im.fileName)}</b> · ${im.kindLabel}</p>
    <ul class="imp-summary small">
      <li>Знайдено записів: <b>${c.length}</b></li>
      <li>Нових: <b>${fresh}</b></li>
      <li>Вже є у ваших списках: <b>${existing.length}</b></li>
      ${im.notFound.length ? `<li class="warn">Не знайдено в TMDB: <b>${im.notFound.length}</b> — ${esc(im.notFound.slice(0, 5).join(", "))}${im.notFound.length > 5 ? "…" : ""}</li>` : ""}
    </ul>
    ${im.generic ? `<label class="field">Куди додати фільми без статусу
      <select id="imp-status">
        <option value="watched"${im.defaultStatus === "watched" ? " selected" : ""}>Подивились</option>
        <option value="want"${im.defaultStatus === "want" ? " selected" : ""}>Хочемо Лєрку</option>
      </select></label>` : ""}
    ${existing.length ? `<label class="check-row"><input type="checkbox" id="imp-overwrite"${im.overwrite ? " checked" : ""}>
      Перезаписати ті, що вже є (інакше вони залишаться як зараз)</label>` : ""}
    <div class="row wrap-row">
      <button class="btn primary" data-action="imp-run"${toWrite ? "" : " disabled"}>Імпортувати ${toWrite}</button>
      <button class="btn ghost" data-action="imp-reset">Скасувати</button>
    </div>`;
}

function updateImportBox() {
  const el = document.getElementById("import-box");
  if (el) el.innerHTML = importBoxHTML();
}

// Відповідність «ім'я → uid» у поточній парі
function nameToUid() {
  const map = {};
  for (const [uid, name] of Object.entries(S.couple?.names || {})) map[String(name).trim().toLocaleLowerCase("uk")] = uid;
  return map;
}

async function handleImportFile(file) {
  if (!file) return;
  const fail = (msg) => { S.imp = { ...S.imp, stage: "error", error: msg }; updateImportBox(); };
  if (file.size > IMPORT_MAX_BYTES) return fail("Файл завеликий (максимум 3 МБ).");
  let text;
  try { text = await file.text(); } catch { return fail("Не вдалося прочитати файл."); }
  S.imp = { ...S.imp, stage: "parsing", fileName: file.name, done: 0, total: 0 };
  updateImportBox();
  try {
    const isJson = /\.json$/i.test(file.name) || text.trim().startsWith("{");
    const res = isJson ? await candidatesFromJSON(text) : await candidatesFromCSV(text);
    if (!res.cands.length && !res.notFound.length) return fail("У файлі не знайдено жодного фільму чи серіалу.");
    S.imp = { ...S.imp, stage: "preview", ...res };
    updateImportBox();
  } catch (e) {
    console.error(e);
    fail(e.userMessage || "Файл має невідомий формат або пошкоджений.");
  }
}

async function candidatesFromJSON(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw Object.assign(new Error(), { userMessage: "Це не схоже на правильний JSON." }); }
  if (!Array.isArray(data?.items)) throw Object.assign(new Error(), { userMessage: "У JSON немає списку items — це не резервна копія Кіно·Вдвох." });
  const backupNames = data.couple?.names || {};
  const byName = nameToUid();
  const members = new Set(S.couple?.members || []);
  // uid з копії → uid у поточній парі (той самий акаунт або той самий ім'я)
  const mapUid = (uid) => members.has(uid) ? uid : byName[String(backupNames[uid] || "").trim().toLocaleLowerCase("uk")] || null;
  const mapObj = (o, fn) => {
    const out = {};
    for (const [uid, v] of Object.entries(o || {})) { const m = mapUid(uid); const val = fn(v); if (m && val != null) out[m] = val; }
    return out;
  };
  const cands = [];
  for (const it of data.items.slice(0, IMPORT_MAX_ITEMS)) {
    const type = it.type === "tv" ? "tv" : it.type === "movie" ? "movie" : null;
    const id = Number(it.tmdbId);
    if (!type || !Number.isInteger(id) || id <= 0) continue;
    const progress = {};
    for (const [k, v] of Object.entries(it.progress || {})) if (/^\d{1,3}-\d{1,4}$/.test(k)) progress[k] = Math.max(0, Math.round(Number(v) || 0));
    const progressAt = {};
    for (const [k, v] of Object.entries(it.progressAt || {})) if (progress[k] != null && Number.isFinite(Number(v))) progressAt[k] = Number(v);
    cands.push({
      type, tmdbId: id,
      base: {
        type, tmdbId: id, title: clampText(it.title, 200), poster: typeof it.poster === "string" && it.poster.startsWith("/") ? it.poster : null,
        year: clampText(it.year, 4), runtime: Math.max(0, Math.round(Number(it.runtime) || 0)),
        genres: Array.isArray(it.genres) ? it.genres.slice(0, 10).map((g) => clampText(g, 40)) : [],
        episodes: type === "tv" ? Math.max(0, Math.round(Number(it.episodes) || 0)) : null,
        seasons: type === "tv" ? Math.max(0, Math.round(Number(it.seasons) || 0)) : null
      },
      status: ["want", "watching", "watched"].includes(it.status) ? it.status : "want",
      addedBy: mapUid(it.addedBy) || me(),
      addedAt: toTs(it.addedAt), watchedAt: toTs(it.watchedAt),
      ratings: mapObj(it.ratings, validRating),
      comments: mapObj(it.comments, (v) => (v ? clampText(v, 500) : null)),
      progress, progressAt, togetherOnly: !!it.togetherOnly
    });
  }
  return { cands, notFound: [], kindLabel: "резервна копія JSON", generic: false };
}

async function candidatesFromCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw Object.assign(new Error(), { userMessage: "У CSV немає рядків з даними." });
  const head = rows[0].map((h) => h.trim().toLocaleLowerCase("uk"));
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const iId = col("tmdb id"), iType = col("тип", "type"), iTitle = col("назва", "name", "title", "фільм", "film", "movie");
  const iYear = col("рік", "year"), iStatus = col("статус", "status"), iAdded = col("додано", "date added");
  const iWatched = col("подивились", "watched date", "date"), iBy = col("додав(ла)");
  const iRating = col("rating", "your rating", "оцінка");
  if (iId < 0 && iTitle < 0) throw Object.assign(new Error(), { userMessage: "Не знайшов колонку з назвою (Назва / Name / Title) або TMDB ID." });
  const ours = iId >= 0;
  const byName = nameToUid();
  // Колонки «Оцінка: Ім'я» / «Коментар: Ім'я» з нашого експорту
  const perUser = (prefix) => head.map((h, i) => {
    if (!h.startsWith(prefix)) return null;
    const uid = byName[h.slice(prefix.length).trim()];
    return uid ? { i, uid } : null;
  }).filter(Boolean);
  const rateCols = perUser("оцінка:"), commentCols = perUser("коментар:");
  const data = rows.slice(1, IMPORT_MAX_ITEMS + 1).map((r) => r.map((x) => unguard(x.trim())));
  // Шкала оцінок у чужих CSV: якщо всі ≤ 5 — це п'ятибальна (Letterboxd), множимо на 2
  const ext = iRating >= 0 ? data.map((r) => Number(String(r[iRating]).replace(",", "."))).filter((n) => n > 0) : [];
  const fivePoint = ext.length && Math.max(...ext) <= 5;

  S.imp.total = data.length;
  const cands = [], notFound = [];
  let next = 0;
  const worker = async () => {
    while (next < data.length) {
      const r = data[next++];
      const title = iTitle >= 0 ? r[iTitle] : "";
      const year = iYear >= 0 ? (r[iYear] || "").slice(0, 4) : "";
      let type = iType >= 0 && /серіал|tv/i.test(r[iType] || "") ? "tv" : "movie";
      let id = ours ? Number(r[iId]) : 0;
      try {
        if (!id) {
          const found = await tmdb(`search/${type}`, { query: title, ...(year ? { [type === "movie" ? "year" : "first_air_date_year"]: year } : {}) });
          id = found.results?.[0]?.id || 0;
        }
        if (!id) { notFound.push(title || "без назви"); continue; }
        const d = await tmdb(`${type}/${id}`);
        const ratings = {}, comments = {};
        for (const { i, uid } of rateCols) { const v = validRating(r[i]); if (v) ratings[uid] = v; }
        for (const { i, uid } of commentCols) if (r[i]) comments[uid] = clampText(r[i], 500);
        if (!ours && iRating >= 0) {
          const raw = Number(String(r[iRating]).replace(",", "."));
          const v = validRating(fivePoint ? raw * 2 : raw);
          if (v) ratings[me()] = v;
        }
        const st = iStatus >= 0 ? STATUS_FROM_TEXT[(r[iStatus] || "").trim().toLocaleLowerCase("uk")] : null;
        cands.push({
          type, tmdbId: id, base: baseFields(type, d),
          status: st || null, // null → обере людина при імпорті
          addedBy: (iBy >= 0 && byName[(r[iBy] || "").trim().toLocaleLowerCase("uk")]) || me(),
          addedAt: iAdded >= 0 ? toTs(r[iAdded]) : null, watchedAt: iWatched >= 0 ? toTs(r[iWatched]) : null,
          ratings, comments, progress: {}, togetherOnly: false
        });
      } catch {
        notFound.push(title || `TMDB ${id}`);
      } finally {
        S.imp.done = (S.imp.done || 0) + 1;
        updateImportBox();
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]); // 4 запити паралельно, щоб не впертись у ліміти TMDB
  // Прибираємо дублікати всередині файлу
  const seen = new Set();
  const uniq = cands.filter((c) => { const k = itemKey(c.type, c.tmdbId); if (seen.has(k)) return false; seen.add(k); return true; });
  return { cands: uniq, notFound, kindLabel: ours ? "CSV з Кіно·Вдвох" : "CSV з іншого сервісу", generic: !ours || iStatus < 0 };
}

async function runImport() {
  const im = S.imp;
  const list = im.cands.filter((c) => im.overwrite || !S.items.has(itemKey(c.type, c.tmdbId)));
  S.imp = { ...im, stage: "importing", done: 0, total: list.length };
  updateImportBox();
  try {
    for (let i = 0; i < list.length; i += 400) {
      const batch = writeBatch(db);
      for (const c of list.slice(i, i + 400)) {
        const status = c.status || im.defaultStatus || "watched";
        batch.set(doc(db, "couples", S.couple.id, "items", itemKey(c.type, c.tmdbId)), {
          ...c.base,
          status,
          addedBy: c.addedBy || me(),
          addedAt: c.addedAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...(status === "watched" ? { watchedAt: c.watchedAt || serverTimestamp() } : c.watchedAt ? { watchedAt: c.watchedAt } : {}),
          ratings: c.ratings || {}, comments: c.comments || {}, progress: c.progress || {}, progressAt: c.progressAt || {}, togetherOnly: !!c.togetherOnly
        });
      }
      await batch.commit();
      S.imp.done = Math.min(list.length, i + 400);
      updateImportBox();
    }
    S.imp = { stage: "done", written: list.length, skipped: im.cands.length - list.length, overwrite: false, defaultStatus: im.defaultStatus };
  } catch (e) {
    console.error(e);
    S.imp = { ...S.imp, stage: "error", error: `Не вдалося записати: ${e.code || e.message}. Частину записів могло бути збережено — перевір списки.` };
  }
  updateImportBox();
}

// ---------- Підсумки місяця / року ----------
const MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
const MONTHS_GEN = ["січні", "лютому", "березні", "квітні", "травні", "червні", "липні", "серпні", "вересні", "жовтні", "листопаді", "грудні"];

// Українська множина: plural(3, "фільм", "фільми", "фільмів") → "3 фільми"
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return `${n} ${w}`;
}

function recapRange(r) {
  return r.mode === "year"
    ? [new Date(r.y, 0, 1).getTime(), new Date(r.y + 1, 0, 1).getTime()]
    : [new Date(r.y, r.m, 1).getTime(), new Date(r.y, r.m + 1, 1).getTime()];
}

function shiftRecap(dir) {
  const r = S.recap;
  if (r.mode === "year") r.y += dir;
  else { r.m += dir; if (r.m < 0) { r.m = 11; r.y--; } if (r.m > 11) { r.m = 0; r.y++; } }
  render();
}

// Усе, що сталося в періоді [from, to)
function recapData(from, to) {
  const all = itemsArr();
  const inR = (ms) => ms >= from && ms < to;
  const a = me(), b = partner();
  const watched = all.filter((i) => i.status === "watched" && inR(ts(i.watchedAt)));
  const movies = watched.filter((i) => i.type === "movie");
  const showsDone = watched.filter((i) => i.type === "tv");
  let epCount = 0, epMin = 0;
  const perDay = {};
  for (const it of all) {
    if (it.type !== "tv") continue;
    for (const [k, at] of Object.entries(it.progressAt || {})) {
      if (!inR(at)) continue;
      epCount++;
      epMin += it.progress?.[k] || it.runtime || 0;
      const day = new Date(at).toDateString();
      perDay[day] = (perDay[day] || 0) + 1;
    }
  }
  const minutes = movies.reduce((s, i) => s + (i.runtime || 0), 0) + epMin;
  // Найкраще й «найспірніше» — лише там, де оцінили обоє (поважаємо сліпі оцінки)
  const both = watched.filter((i) => i.ratings?.[a] != null && (!b || i.ratings?.[b] != null));
  const best = [...both].sort((x, y) => (ratingAvg(y) ?? 0) - (ratingAvg(x) ?? 0))[0] || null;
  const fight = b ? both.map((i) => ({ i, d: Math.abs(i.ratings[a] - i.ratings[b]) })).filter((x) => x.d >= 2).sort((x, y) => y.d - x.d)[0] || null : null;
  const genres = {};
  watched.forEach((i) => (i.genres || []).forEach((g) => (genres[g] = (genres[g] || 0) + 1)));
  const topGenre = Object.entries(genres).sort((x, y) => y[1] - x[1])[0] || null;
  const added = all.filter((i) => inR(ts(i.addedAt)));
  const addedBy = {};
  added.forEach((i) => (addedBy[i.addedBy] = (addedBy[i.addedBy] || 0) + 1));
  const topDay = Object.entries(perDay).sort((x, y) => y[1] - x[1])[0] || null;
  return { watched, movies, showsDone, epCount, minutes, best, fight, topGenre, added, addedBy, topDay };
}

function recapHTML() {
  const r = S.recap;
  const [from, to] = recapRange(r);
  const d = recapData(from, to);
  const prevR = r.mode === "year" ? { ...r, y: r.y - 1 } : (r.m === 0 ? { ...r, y: r.y - 1, m: 11 } : { ...r, m: r.m - 1 });
  const prev = recapData(...recapRange(prevR));
  const title = r.mode === "year" ? `${r.y} рік` : `${MONTHS[r.m]} ${r.y}`;
  const inWhat = r.mode === "year" ? `у ${r.y} році` : `у ${MONTHS_GEN[r.m]}`;
  const prevWhat = r.mode === "year" ? `ніж у ${r.y - 1}` : `ніж у ${MONTHS_GEN[prevR.m]}`;
  const isFuture = from > Date.now();
  const nextR = r.mode === "year" ? { ...r, y: r.y + 1 } : (r.m === 11 ? { ...r, y: r.y + 1, m: 0 } : { ...r, m: r.m + 1 });
  const nextIsFuture = recapRange(nextR)[0] > Date.now();
  const hours = Math.round(d.minutes / 60);
  const diffH = hours - Math.round(prev.minutes / 60);
  const a = me(), b = partner();
  const nothing = !d.watched.length && !d.epCount && !d.added.length;

  const tile = (emoji, label, body) => `<div class="recap-tile"><span class="recap-emoji" aria-hidden="true">${emoji}</span>
    <span class="muted small">${label}</span>${body}</div>`;
  const mini = (it, extra = "") => `<a class="recap-item" href="#/${it.type}/${it.tmdbId}">${posterBox(it.poster, it.title, "sm")}
    <span class="col"><b class="small">${esc(it.title)}</b>${extra ? `<span class="muted small">${extra}</span>` : ""}</span></a>`;

  // Для року — розбивка по місяцях
  let months = "";
  if (r.mode === "year" && !nothing) {
    const perM = Array.from({ length: 12 }, (_, m) => recapData(new Date(r.y, m, 1).getTime(), new Date(r.y, m + 1, 1).getTime()).minutes / 60);
    const max = Math.max(...perM, 1);
    const bestM = perM.indexOf(Math.max(...perM));
    months = `<div class="recap-months" role="img" aria-label="Години по місяцях">
      ${perM.map((h, m) => `<div class="rm-col${m === bestM && h > 0 ? " best" : ""}" title="${MONTHS[m]}: ${Math.round(h)} год">
        <span class="rm-bar" style="height:${Math.max(4, (h / max) * 100)}%"></span><span class="rm-l">${MONTHS[m].slice(0, 3)}</span></div>`).join("")}
    </div>${perM[bestM] > 0 ? `<p class="muted small center-text">Найкіношніший місяць — <b class="text">${MONTHS[bestM].toLowerCase()}</b></p>` : ""}`;
  }

  return `<section class="recap">
    <div class="recap-head">
      <button class="icon-btn sm-icon" data-action="recap-prev" aria-label="Попередній період">${icon("back", 18)}</button>
      <div class="col center-col"><b class="recap-title">${title}</b>
        <div class="recap-modes">
          <button class="chip${r.mode === "month" ? " on" : ""}" data-action="recap-mode" data-mode="month" aria-pressed="${r.mode === "month"}">Місяць</button>
          <button class="chip${r.mode === "year" ? " on" : ""}" data-action="recap-mode" data-mode="year" aria-pressed="${r.mode === "year"}">Рік</button>
        </div></div>
      <button class="icon-btn sm-icon flip" data-action="recap-next" aria-label="Наступний період"${nextIsFuture ? " disabled" : ""}>${icon("back", 18)}</button>
    </div>
    ${nothing ? `<div class="empty muted">${isFuture ? "Цей період ще не настав 🙂" : `${inWhat[0].toUpperCase() + inWhat.slice(1)} ви нічого не відмічали.`}</div>` : `
    <div class="hero-stat">
      <span class="small"><b>Разом перед екраном ${inWhat}</b></span>
      <span class="huge">${hours} год</span>
      <span class="small">${plural(d.movies.length, "фільм", "фільми", "фільмів")} · ${plural(d.epCount, "серія", "серії", "серій")}${d.showsDone.length ? ` · завершено ${plural(d.showsDone.length, "серіал", "серіали", "серіалів")}` : ""}${prev.minutes || d.minutes ? ` · ${diffH > 0 ? `+${diffH}` : diffH} год ${prevWhat}` : ""}</span>
    </div>
    ${months}
    <div class="recap-grid">
      ${d.best ? tile("🏆", r.mode === "year" ? "Фільм року" : "Фільм місяця", mini(d.best, `середня ${ratingAvg(d.best).toFixed(1)}`)) : ""}
      ${d.fight ? tile("🥊", "Найбільше розійшлись", mini(d.fight.i, `${esc(nameOf(a))} ${d.fight.i.ratings[a]} · ${esc(nameOf(b))} ${d.fight.i.ratings[b]}`)) : ""}
      ${d.topGenre ? tile("🎭", "Улюблений жанр", `<b>${esc(d.topGenre[0])}</b><span class="muted small">${plural(d.topGenre[1], "перегляд", "перегляди", "переглядів")}</span>`) : ""}
      ${d.topDay && d.topDay[1] >= 3 ? tile("🔥", "Марафон", `<b>${plural(d.topDay[1], "серія", "серії", "серій")} за день</b><span class="muted small">${esc(new Date(d.topDay[0]).toLocaleDateString("uk-UA", { day: "numeric", month: "long" }))}</span>`) : ""}
      ${d.added.length ? tile("➕", "Додали в списки", `<b>${d.added.length}</b><span class="muted small">${Object.entries(d.addedBy).sort((x, y) => y[1] - x[1]).map(([u, n]) => `${esc(nameOf(u))}: ${n}`).join(" · ")}</span>`) : ""}
    </div>
    <a class="btn wide collage-btn" href="#/collage">🖼 Колаж для сторіс</a>
    <p class="tmdb-note">Серії рахуються з моменту, коли ви почали користуватися версією 1.10: раніше застосунок не запам'ятовував дату кожної серії.</p>`}
  </section>`;
}

// ---------- Колаж «Наш рік / місяць у кіно» ----------
const COL = { bg: "#0E1014", panel: "#181B22", line: "#262A33", text: "#F3F1EC", soft: "#CFD2D8", muted: "#9AA0AA", accent: "#F2B544", me: "#7AB0FF", her: "#FF8F7E" };

function collageItems() {
  const r = S.recap;
  const [from, to] = recapRange(r);
  const inR = (ms) => ms >= from && ms < to;
  const kind = S.collage.kind;
  const map = new Map();
  for (const it of itemsArr()) {
    if (kind !== "all" && it.type !== kind) continue;
    let when = it.status === "watched" && inR(ts(it.watchedAt)) ? ts(it.watchedAt) : 0;
    if (it.type === "tv") {
      const eps = Object.values(it.progressAt || {}).filter(inR);
      if (eps.length) when = Math.max(when, ...eps);
    }
    if (when) map.set(it.id, { it, when });
  }
  return [...map.values()].sort((a, b) => a.when - b.when).map((x) => x.it);
}

function collageView() {
  const r = S.recap, c = S.collage;
  const title = r.mode === "year" ? `${r.y} рік` : `${MONTHS[r.m]} ${r.y}`;
  const n = collageItems().length;
  const chip = (act, v, label, cur) => `<button class="chip${cur === v ? " on" : ""}" aria-pressed="${cur === v}" data-action="${act}" data-v="${v}">${label}</button>`;
  return `
  <button class="btn ghost back-link" data-action="back">${icon("back", 18)} Статистика</button>
  <h1 class="h1">Колаж · ${esc(title)}</h1>
  <p class="muted small">Період береться з підсумків — щоб змінити місяць чи рік, повернись у Статистику й перегорни.</p>
  <div class="chips">${chip("col-fmt", "story", "Stories 9:16", c.fmt)}${chip("col-fmt", "post", "Пост 4:5", c.fmt)}</div>
  <div class="chips">${chip("col-kind", "all", "Усе", c.kind)}${chip("col-kind", "movie", "Фільми", c.kind)}${chip("col-kind", "tv", "Серіали", c.kind)}</div>
  ${n ? `<div class="collage-wrap ${c.fmt}"><canvas id="collage" aria-label="Попередній перегляд колажу"></canvas>
      <div class="collage-loading muted small" id="collage-loading">Збираю постери…</div></div>
    <p class="error small" id="collage-error" hidden></p>
    <div class="row wrap-row">
      <button class="btn primary" data-action="col-share">Поділитися</button>
      <button class="btn" data-action="col-save">Зберегти картинку</button>
    </div>` : `<div class="empty muted">За цей період нічого не подивились — колажу не буде 🙂</div>`}`;
}

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image();
    img.crossOrigin = "anonymous"; // щоб картинку можна було зберегти з canvas
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function spaced(ctx, text, x, y, spacing) {
  let cx = x;
  for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + spacing; }
  return cx - x - spacing;
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

function wrapLines(ctx, text, maxW, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxW) line = test;
    else { if (line) lines.push(line); line = w; }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) lines[maxLines - 1] = fitText(ctx, lines[maxLines - 1] + "…", maxW);
  return lines;
}

// Найбільші постери, що вміщаються в область
function bestGrid(n, w, h, gap) {
  for (let cols = 2; cols <= 12; cols++) {
    const cw = (w - gap * (cols - 1)) / cols, ch = cw * 1.5;
    const rows = Math.ceil(n / cols);
    if (rows * ch + (rows - 1) * gap <= h) return { cols, cw, ch, rows };
  }
  const cols = 12, cw = (w - gap * 11) / 12;
  return { cols, cw, ch: cw * 1.5, rows: Math.ceil(n / cols) };
}

async function renderCollage(canvas, withPosters = true) {
  const story = S.collage.fmt === "story";
  const W = 1080, H = story ? 1920 : 1350, P = 72;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  await Promise.all([document.fonts.load("700 120px Unbounded"), document.fonts.load("800 40px Manrope"), document.fonts.load("600 40px Manrope")]).catch(() => {});

  const r = S.recap;
  const [from, to] = recapRange(r);
  const d = recapData(from, to);
  const items = collageItems();
  const a = me(), b = partner();
  const hours = Math.round(d.minutes / 60);
  const UNB = "Unbounded, sans-serif", MAN = "Manrope, system-ui, sans-serif";

  // Тло + тонка рамка
  ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = COL.line; ctx.lineWidth = 2; rr(ctx, 28, 28, W - 56, H - 56, 36); ctx.stroke();

  // Шапка
  let y = story ? 150 : 120;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = COL.accent; ctx.font = `800 28px ${MAN}`;
  spaced(ctx, "КІНО·ВДВОХ", P, y, 7);
  ctx.fillStyle = COL.muted; ctx.font = `600 28px ${MAN}`; ctx.textAlign = "right";
  ctx.fillText(r.mode === "year" ? "ПІДСУМОК РОКУ" : "ПІДСУМОК МІСЯЦЯ", W - P, y); ctx.textAlign = "left";

  y += r.mode === "year" ? (story ? 200 : 165) : (story ? 150 : 120);
  ctx.fillStyle = COL.text;
  if (r.mode === "year") {
    ctx.font = `700 ${story ? 190 : 150}px ${UNB}`;
    ctx.fillText(String(r.y), P - 6, y);
  } else {
    ctx.font = `700 ${story ? 110 : 92}px ${UNB}`;
    ctx.fillText(fitText(ctx, MONTHS[r.m].toUpperCase(), W - 2 * P), P - 4, y);
    y += story ? 80 : 66;
    ctx.fillStyle = COL.accent; ctx.font = `700 ${story ? 64 : 54}px ${UNB}`;
    ctx.fillText(String(r.y), P - 2, y);
  }
  // Імена
  y += story ? 70 : 58;
  ctx.font = `600 ${story ? 38 : 34}px ${MAN}`;
  ctx.fillStyle = COL.me; const n1 = nameOf(a); ctx.fillText(n1, P, y);
  let x = P + ctx.measureText(n1).width;
  if (b) {
    ctx.fillStyle = COL.muted; ctx.fillText("  &  ", x, y); x += ctx.measureText("  &  ").width;
    ctx.fillStyle = COL.her; ctx.fillText(nameOf(b), x, y);
  }

  // Цифри
  y += story ? 170 : 135;
  ctx.fillStyle = COL.accent; ctx.font = `700 ${story ? 132 : 104}px ${UNB}`;
  const hTxt = String(hours);
  ctx.fillText(hTxt, P - 4, y);
  const hw = ctx.measureText(hTxt).width;
  ctx.fillStyle = COL.soft; ctx.font = `600 ${story ? 36 : 32}px ${MAN}`;
  ctx.fillText(hours === 1 ? "година" : hours % 10 >= 2 && hours % 10 <= 4 && (hours % 100 < 12 || hours % 100 > 14) ? "години" : "годин", P + hw + 18, y - (story ? 62 : 50));
  ctx.fillText("разом перед екраном", P + hw + 18, y - (story ? 16 : 10));
  // Праворуч: фільми / серії (порожній рядок не показуємо)
  const films = d.movies.length, eps = d.epCount;
  const right = [];
  if (films) right.push(plural(films, "фільм", "фільми", "фільмів"));
  if (eps) right.push(plural(eps, "серія", "серії", "серій"));
  ctx.textAlign = "right";
  right.forEach((t, k) => {
    ctx.fillStyle = k === 0 ? COL.text : COL.soft;
    ctx.font = k === 0 ? `800 ${story ? 40 : 34}px ${MAN}` : `600 ${story ? 34 : 30}px ${MAN}`;
    const yy = right.length === 1 ? y - (story ? 40 : 30) : y - (k === 0 ? (story ? 62 : 50) : (story ? 16 : 10));
    ctx.fillText(t, W - P, yy);
  });
  ctx.textAlign = "left";

  // Нижній блок: фільм періоду + жанр
  const footerH = story ? 300 : 230;
  const gridTop = y + (story ? 60 : 44), gridBottom = H - footerH - (story ? 40 : 24);
  const gap = items.length > 30 ? 10 : 16;
  const MAXP = 60;
  const shown = items.length > MAXP ? items.slice(-MAXP + 1) : items;
  const extra = items.length - shown.length;
  const cells = shown.length + (extra ? 1 : 0);
  const g = bestGrid(cells, W - 2 * P, gridBottom - gridTop, gap);
  const gridW = g.cols * g.cw + (g.cols - 1) * gap;
  const gridH = g.rows * g.ch + (g.rows - 1) * gap;
  const gx = (W - gridW) / 2, gy = gridTop + (gridBottom - gridTop - gridH) / 2;
  const imgs = withPosters ? await Promise.all(shown.map((it) => loadImg(it.poster ? `${IMG}w342${it.poster}` : ""))) : shown.map(() => null);
  const radius = Math.max(8, Math.min(18, g.cw * 0.08));
  // Неповний останній ряд — по центру
  const posOf = (i) => {
    const row = Math.floor(i / g.cols), lastRow = Math.floor((cells - 1) / g.cols);
    const inRow = row === lastRow ? cells - lastRow * g.cols : g.cols;
    const shift = row === lastRow ? (g.cols - inRow) * (g.cw + gap) / 2 : 0;
    return [gx + shift + (i % g.cols) * (g.cw + gap), gy + row * (g.ch + gap)];
  };
  shown.forEach((it, i) => {
    const [cx, cy] = posOf(i);
    ctx.save(); rr(ctx, cx, cy, g.cw, g.ch, radius); ctx.clip();
    const img = imgs[i];
    if (img) ctx.drawImage(img, cx, cy, g.cw, g.ch);
    else {
      ctx.fillStyle = COL.panel; ctx.fillRect(cx, cy, g.cw, g.ch);
      ctx.fillStyle = COL.soft; ctx.font = `700 ${Math.max(12, g.cw * 0.12)}px ${MAN}`;
      wrapLines(ctx, it.title, g.cw - 16, 4).forEach((l, k) => ctx.fillText(l, cx + 8, cy + g.ch - 12 - (wrapLines(ctx, it.title, g.cw - 16, 4).length - 1 - k) * g.cw * 0.15));
    }
    ctx.restore();
  });
  if (extra) {
    const [cx, cy] = posOf(shown.length);
    ctx.fillStyle = COL.panel; rr(ctx, cx, cy, g.cw, g.ch, radius); ctx.fill();
    ctx.fillStyle = COL.accent; ctx.font = `700 ${g.cw * 0.28}px ${UNB}`; ctx.textAlign = "center";
    ctx.fillText(`+${extra}`, cx + g.cw / 2, cy + g.ch / 2 + g.cw * 0.1); ctx.textAlign = "left";
  }

  // Картки внизу
  const fy = H - footerH - 6;
  const cardH = story ? 180 : 130, colW = (W - 2 * P - 20) / 2;
  const card = (cx, label, value, sub) => {
    ctx.fillStyle = COL.panel; rr(ctx, cx, fy, colW, cardH, 26); ctx.fill();
    ctx.fillStyle = COL.muted; ctx.font = `700 ${story ? 26 : 22}px ${MAN}`;
    spaced(ctx, label, cx + 28, fy + (story ? 52 : 40), 2);
    ctx.fillStyle = COL.text; ctx.font = `800 ${story ? 38 : 32}px ${MAN}`;
    wrapLines(ctx, value, colW - 56, story ? 2 : 1).forEach((l, k) => ctx.fillText(l, cx + 28, fy + (story ? 104 : 84) + k * (story ? 44 : 38)));
    if (sub && !story) return;
    if (sub) { ctx.fillStyle = COL.accent; ctx.font = `700 ${story ? 28 : 24}px ${MAN}`; ctx.fillText(sub, cx + 28, fy + cardH - 26); }
  };
  card(P, r.mode === "year" ? "🏆 ФІЛЬМ РОКУ" : "🏆 ФІЛЬМ МІСЯЦЯ", d.best ? d.best.title : "—", d.best ? `${ratingAvg(d.best).toFixed(1)} / 10` : "");
  card(P + colW + 20, "🎭 УЛЮБЛЕНИЙ ЖАНР", d.topGenre ? d.topGenre[0] : "—", d.topGenre ? plural(d.topGenre[1], "перегляд", "перегляди", "переглядів") : "");

  // Підпис
  ctx.fillStyle = COL.muted; ctx.font = `600 22px ${MAN}`;
  ctx.fillText("Постери: TMDB", P, H - (story ? 60 : 54));
  ctx.textAlign = "right"; ctx.fillText("кіно·вдвох", W - P, H - (story ? 60 : 54)); ctx.textAlign = "left";
}

async function drawCollagePreview() {
  const canvas = document.getElementById("collage");
  if (!canvas) return;
  const loading = document.getElementById("collage-loading");
  try {
    await renderCollage(canvas, true);
    canvas.toDataURL(); // перевірка: чи дозволив браузер «зберігати» постери з TMDB
    S.collageNoPosters = false;
  } catch (e) {
    // Якщо браузер заблокував постери (CORS), малюємо без них, щоб картинку все одно можна було зберегти
    S.collageNoPosters = true;
    await renderCollage(canvas, false);
    const err = document.getElementById("collage-error");
    if (err) { err.textContent = "Браузер не дозволив використати постери з TMDB, тому колаж зібрано з назвами замість картинок."; err.hidden = false; }
  }
  if (loading) loading.remove();
}

async function saveCollage(share) {
  const canvas = document.getElementById("collage");
  if (!canvas) return;
  const r = S.recap;
  const name = `kino-vdvoh-${r.mode === "year" ? r.y : `${r.y}-${String(r.m + 1).padStart(2, "0")}`}-${S.collage.fmt}.png`;
  let blob;
  try {
    blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("empty"))), "image/png"));
  } catch {
    return alertMsg("Не вдалося зібрати картинку");
  }
  const file = new File([blob], name, { type: "image/png" });
  if (share && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Кіно·Вдвох" }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  if (share) alertMsg("Поділитися тут не вийшло — картинку збережено");
}

// ---------- Статистика ----------
function statsView() {
  const all = itemsArr();
  const watched = all.filter((i) => i.status === "watched");
  const movies = watched.filter((i) => i.type === "movie");
  const shows = all.filter((i) => i.type === "tv" && i.status === "watched");
  let episodes = 0, minutes = 0;
  for (const it of all) {
    if (it.type === "movie" && it.status === "watched") minutes += it.runtime || 0;
    if (it.type === "tv") {
      const vals = Object.values(it.progress || {});
      episodes += vals.length;
      minutes += vals.reduce((a, v) => a + (v || it.runtime || 0), 0);
    }
  }
  const a = me(), b = partner();
  const avgOf = (uid) => {
    // Оцінки партнера рахуємо лише там, де ти теж оцінив, щоб статистика не розкривала «сліпі» оцінки
    const v = all.filter((i) => uid === a || i.ratings?.[a] != null).map((i) => i.ratings?.[uid]).filter((x) => x != null);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const both = all.filter((i) => i.ratings?.[a] != null && i.ratings?.[b] != null);
  const match = both.length ? Math.round((both.filter((i) => Math.abs(i.ratings[a] - i.ratings[b]) <= 1).length / both.length) * 100) : null;
  const diff = both.map((i) => ({ i, d: Math.abs(i.ratings[a] - i.ratings[b]) })).sort((x, y) => y.d - x.d)[0];
  const genres = {};
  watched.forEach((i) => (i.genres || []).forEach((g) => (genres[g] = (genres[g] || 0) + 1)));
  const top = Object.entries(genres).sort((x, y) => y[1] - x[1]).slice(0, 5);
  const maxG = top[0]?.[1] || 1;
  const avA = avgOf(a), avB = b ? avgOf(b) : null;
  const bar = (label, val, cls) => `<div class="col gap6"><div class="between small"><b class="${cls}">${esc(label)}</b>
    <b>${val != null ? `${val.toFixed(1)} середня` : "ще немає оцінок"}</b></div>
    <span class="bar thick ${cls}"><span style="width:${(val || 0) * 10}%"></span></span></div>`;

  return `
  <h1 class="h1">Статистика</h1>
  ${recapHTML()}
  <h2 class="section-title">За весь час</h2>
  <div class="hero-stat"><span class="small"><b>Разом перед екраном</b></span>
    <span class="huge">${Math.round(minutes / 60)} год</span>
    ${minutes >= 1440 ? `<span class="small">це ≈ ${(minutes / 1440).toFixed(1)} доби</span>` : ""}</div>
  <div class="facts">${fact("фільмів", movies.length)}${fact("серіалів", shows.length)}${fact("серій", episodes)}</div>
  <section class="card col gap12"><h2>Хто суворіший?</h2>
    ${bar(nameOf(a), avA, "c-me")}
    ${b ? bar(nameOf(b), avB, "c-her") : ""}
    ${match != null ? `<span class="muted small">Збіг смаків: <b class="text">${match}%</b> — оцінки різняться не більше ніж на 1 бал (з ${both.length} спільно оцінених)</span>` : `<span class="muted small">Збіг смаків з'явиться, коли ви обоє оціните хоча б один фільм.</span>`}
  </section>
  ${top.length ? `<section class="card col gap10"><h2>Улюблені жанри</h2>${top.map(([g, n]) =>
    `<div class="genre"><span>${esc(g)}</span><span class="bar"><span style="width:${(n / maxG) * 100}%"></span></span><b>${n}</b></div>`).join("")}</section>` : ""}
  ${diff && diff.d > 0 ? `<section class="sec"><h2>Де найбільше розійшлись</h2>${itemRow(diff.i, `різниця ${diff.d} бал.`)}</section>` : ""}
  ${!all.length ? `<div class="empty muted">Статистика з'явиться, коли ви щось подивитесь і оціните.</div>` : ""}`;
}

// ---------- Профіль ----------
function profileView() {
  const p = partner();
  return `
  <h1 class="h1">Профіль</h1>
  <div class="card col gap12">
    <div class="row"><span class="av me">${initial(nameOf(me()))}</span><div class="col"><b>${esc(nameOf(me()))}</b><span class="muted small">${esc(S.user.email)}</span></div></div>
    ${p ? `<div class="row"><span class="av her">${initial(nameOf(p))}</span><div class="col"><b>${esc(nameOf(p))}</b><span class="muted small">Партнер(ка)</span></div></div>`
      : `<p class="small">Ти поки сам(а). Надішли цей код партнеру: нехай зареєструється й обере «Приєднатися».</p>`}
    <div class="code-box"><span class="muted small">Код пари</span><b class="code">${esc(S.couple.id)}</b>
      <button class="btn" data-action="copy-code">Скопіювати</button></div>
  </div>
  <form class="card col gap10" data-form="profile-name">
    <h2>Моє ім'я</h2>
    <div class="row wrap-row">
      <label class="field grow"><span class="sr">Ім'я</span>
        <input name="name" data-keep="1" maxlength="30" required value="${esc(nameOf(me()))}"></label>
      <button class="btn" type="submit">Зберегти</button>
    </div>
  </form>
  <form class="card col gap10" data-form="change-pw">
    <h2>Змінити пароль</h2>
    <label class="field">Поточний пароль<input name="current" type="password" data-keep="1" required autocomplete="current-password"></label>
    <label class="field">Новий пароль<input name="next" type="password" data-keep="1" required minlength="6" autocomplete="new-password"></label>
    <label class="field">Повтори новий пароль<input name="repeat" type="password" data-keep="1" required minlength="6" autocomplete="new-password"></label>
    <p class="error" id="pw-error" hidden></p>
    <button class="btn" type="submit">Змінити пароль</button>
  </form>
  <section class="card col gap10">
    <h2>Наші підписки</h2>
    <span class="muted small">Відміть сервіси, які у вас є. Тоді на головній з'явиться підбірка «На ваших підписках», а в списках — позначки, що де доступно.</span>
    <div class="chips" id="subs-picker"><span class="muted small">Завантаження сервісів…</span></div>
    <span class="tmdb-note">Дані про сервіси в Україні: JustWatch.</span>
  </section>
  <div class="card col gap8 small">
    <b>Як встановити як застосунок</b>
    <span class="muted">iPhone (Safari): «Поділитися» → «На екран Додому».</span>
    <span class="muted">Android (Chrome): меню ⋮ → «Додати на головний екран».</span>
  </div>
  <section class="card col gap10">
    <h2>Резервна копія</h2>
    <span class="muted small">Усі ваші фільми, статуси, оцінки й коментарі у файлі. CSV відкривається в Excel чи Google Таблицях, JSON — повна технічна копія.</span>
    <div class="row wrap-row">
      <button class="btn" data-action="export-csv">Завантажити CSV</button>
      <button class="btn ghost" data-action="export-json">Повна копія (JSON)</button>
    </div>
    <div class="divider-line"></div>
    <h2>Імпорт</h2>
    <div id="import-box">${importBoxHTML()}</div>
  </section>
  <button class="btn ghost danger" data-action="logout">Вийти з акаунта</button>
  <p class="version">Кіно·Вдвох · версія ${APP_VERSION}</p>
  <p class="tmdb-note">Дані про фільми та постери: <a href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>.
  This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
}

// ---------- Трейлер ----------
function pickTrailer(d) {
  const v = (d.videos?.results || []).filter((x) => x.site === "YouTube" && /^[\w-]{6,20}$/.test(x.key || ""));
  const score = (x) => (x.type === "Trailer" ? 4 : x.type === "Teaser" ? 2 : 0) + (x.iso_639_1 === "uk" ? 2 : 0) + (x.official ? 1 : 0);
  return v.sort((a, b) => score(b) - score(a))[0] || null;
}

function trailerBlock(d) {
  const t = pickTrailer(d);
  if (!t) {
    const q = `${d.title || d.name} ${yearOf(d.release_date || d.first_air_date)} трейлер`;
    return `<a class="btn" href="${esc(youtubeTrailerUrl(q))}" target="_blank" rel="noopener">▶ Знайти трейлер на YouTube</a>`;
  }
  const open = S.trailerOpen[d.id];
  if (open) {
    return `<div class="trailer"><iframe src="https://www.youtube-nocookie.com/embed/${esc(open)}?autoplay=1&rel=0"
      title="Трейлер" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`;
  }
  return `<button class="btn" data-action="trailer" data-key="${esc(t.key)}">▶ Дивитись трейлер${t.iso_639_1 === "uk" ? " (укр.)" : ""}</button>`;
}

// ---------- Де подивитись (дані JustWatch через TMDB) ----------
const PROVIDER_GROUPS = [["flatrate", "За підпискою"], ["free", "Безкоштовно"], ["ads", "З рекламою"], ["rent", "Оренда"], ["buy", "Купити"]];

function providersBlock(d) {
  const r = d["watch/providers"]?.results?.[REGION];
  const subs = new Set(S.couple?.subs || []);
  const head = `<h2>Де подивитись в Україні</h2>`;
  const note = `<span class="tmdb-note">Дані: JustWatch. Натисни на сервіс — відкриється сторінка з переходом у нього.</span>`;
  const title = d.title || d.name || "";
  const megogo = `<div class="prov-row"><span class="muted small">Перевірити вручну</span><div class="provs">
    <a class="prov${subs.has(MEGOGO_ID) ? " mine" : ""}" href="${esc(megogoUrl(title))}" target="_blank" rel="noopener"><span class="prov-txt">MEGOGO</span><span>Шукати в MEGOGO</span></a></div></div>`;
  if (!r) return `<section class="sec">${head}<p class="muted small">У JustWatch немає даних для України про цей ${d.title ? "фільм" : "серіал"}.</p>${megogo}${note}</section>`;
  const mine = (r.flatrate || []).filter((p) => subs.has(p.provider_id));
  const link = typeof r.link === "string" && r.link.startsWith("https://") ? r.link : "https://www.themoviedb.org/";
  const rows = PROVIDER_GROUPS.filter(([k]) => r[k]?.length).map(([k, label]) => `
    <div class="prov-row"><span class="muted small">${label}</span><div class="provs">
      ${r[k].map((p) => `<a class="prov${subs.has(p.provider_id) ? " mine" : ""}" href="${esc(link)}" target="_blank" rel="noopener" title="${esc(p.provider_name)}">
        ${p.logo_path ? `<img src="${esc(img(p.logo_path, "w92"))}" alt="" loading="lazy">` : ""}<span>${esc(p.provider_name)}</span></a>`).join("")}
    </div></div>`).join("");
  return `<section class="sec">${head}
    ${mine.length ? `<div class="banner ok">Є на вашій підписці: <b>${esc(mine.map((p) => p.provider_name).join(", "))}</b></div>` : ""}
    ${rows || `<p class="muted small">Немає даних.</p>`}${megogo}${note}</section>`;
}

function providersOf(type, id) {
  return tmdb(`${type}/${id}/watch/providers`).then((d) => d.results?.[REGION] || null);
}

// Позначки «є на підписці» у списках
async function loadAvail() {
  const subs = new Set(jwSubs());
  const els = [...document.querySelectorAll("[data-avail]")];
  if (!subs.size) return;
  for (const el of els) {
    const [type, id] = el.dataset.avail.split("/");
    providersOf(type, id).then((r) => {
      const names = (r?.flatrate || []).filter((p) => subs.has(p.provider_id)).map((p) => p.provider_name);
      if (names.length && document.body.contains(el)) {
        el.textContent = `Є на підписці: ${names.join(", ")}`;
        el.classList.add("on");
      }
    }).catch(() => {});
  }
}

// ---------- Підписки пари ----------
async function loadSubsPicker() {
  const box = document.getElementById("subs-picker");
  if (!box) return;
  let list;
  try {
    const [m, t] = await Promise.all([
      tmdb("watch/providers/movie", { watch_region: REGION }),
      tmdb("watch/providers/tv", { watch_region: REGION })
    ]);
    const map = new Map();
    for (const p of [...(m.results || []), ...(t.results || [])]) if (!map.has(p.provider_id)) map.set(p.provider_id, p);
    list = [...map.values()].sort((a, b) => (a.display_priorities?.[REGION] ?? a.display_priority ?? 999) - (b.display_priorities?.[REGION] ?? b.display_priority ?? 999));
  } catch (e) {
    if (document.body.contains(box)) box.innerHTML = `<span class="error small">Не вдалося завантажити список сервісів</span>`;
    return;
  }
  if (!document.body.contains(box)) return;
  const subs = new Set(S.couple?.subs || []);
  // Спершу обрані, далі найпопулярніші в Україні
  const top = [...list.filter((p) => subs.has(p.provider_id)), ...list.filter((p) => !subs.has(p.provider_id)).slice(0, 30)];
  const mg = subs.has(MEGOGO_ID);
  box.innerHTML = `<button class="chip prov-chip${mg ? " on" : ""}" aria-pressed="${mg}" data-action="sub" data-id="${MEGOGO_ID}"><span class="prov-txt sm">MG</span>MEGOGO <span class="muted">(лише пошук)</span></button>` + top.map((p) => `<button class="chip prov-chip${subs.has(p.provider_id) ? " on" : ""}" aria-pressed="${subs.has(p.provider_id)}"
    data-action="sub" data-id="${p.provider_id}">${p.logo_path ? `<img src="${esc(img(p.logo_path, "w92"))}" alt="">` : ""}${esc(p.provider_name)}</button>`).join("")
    || `<span class="muted small">Для України сервісів не знайдено</span>`;
}

async function toggleSub(id) {
  const on = (S.couple?.subs || []).includes(id);
  try {
    await updateDoc(doc(db, "couples", S.couple.id), { subs: on ? arrayRemove(id) : arrayUnion(id) });
  } catch (e) {
    alertMsg(`Не вдалося зберегти: ${e.code || e.message}`);
  }
}

// ---------- Підбірка «На ваших підписках» на головній ----------
function subsSection() {
  const subs = jwSubs();
  if (!subs.length && (S.couple?.subs || []).includes(MEGOGO_ID)) {
    return `<section class="sec"><h2>На ваших підписках</h2>
      <p class="muted small">Для MEGOGO підбірка недоступна: про його каталог немає відкритих даних. На картці кожного фільму є кнопка «Шукати в MEGOGO».</p></section>`;
  }
  if (!subs.length) {
    return `<section class="sec"><h2>На ваших підписках</h2>
      <p class="muted small">Відміть у <a href="#/profile" class="link">Профілі</a> свої сервіси (наприклад, MEGOGO чи Max) — і тут з'явиться, що можна подивитись прямо зараз.</p></section>`;
  }
  const t = S.disc.type;
  return `<section class="sec"><h2>На ваших підписках</h2>
    <div class="chips">
      <button class="chip${t === "movie" ? " on" : ""}" aria-pressed="${t === "movie"}" data-action="disc-type" data-t="movie">Фільми</button>
      <button class="chip${t === "tv" ? " on" : ""}" aria-pressed="${t === "tv"}" data-action="disc-type" data-t="tv">Серіали</button>
      <button class="chip${S.disc.anim ? " on" : ""}" aria-pressed="${S.disc.anim}" data-action="disc-anim">Анімація</button>
    </div>
    <div class="hscroll" id="disc"><span class="muted small">Завантаження…</span></div></section>`;
}

function refreshDisc() {
  // Перемальовуємо лише чипи й підбірку, щоб не скидати решту головної
  const sec = document.getElementById("disc")?.closest("section");
  if (!sec) return render();
  sec.outerHTML = subsSection();
  loadDisc();
}

async function loadDisc() {
  const box = document.getElementById("disc");
  const subs = jwSubs();
  if (!box || !subs.length) return;
  const { type, anim } = S.disc;
  const key = `${type}|${anim}`;
  box.dataset.key = key;
  let list = [];
  try {
    const d = await tmdb(`discover/${type}`, {
      with_watch_providers: subs.join("|"), watch_region: REGION, sort_by: "popularity.desc",
      ...(anim ? { with_genres: "16" } : {})
    });
    list = d.results || [];
  } catch (e) {
    if (document.body.contains(box)) box.innerHTML = `<span class="error small">Не вдалося завантажити підбірку</span>`;
    return;
  }
  if (!document.body.contains(box) || box.dataset.key !== key) return;
  box.innerHTML = list.slice(0, 20).map((r) => {
    const title = type === "movie" ? r.title : r.name;
    const inList = S.items.get(itemKey(type, r.id));
    return posterTile(type, r.id, title, r.poster_path,
      inList ? { want: "у «Хочемо Лєрку»", watching: "дивимось", watched: "подивились" }[inList.status] : yearOf(type === "movie" ? r.release_date : r.first_air_date));
  }).join("") || `<span class="muted small">Нічого не знайшлось. Можливо, для України мало даних.</span>`;
}

// ---------- «Продовжити»: наступна серія ----------
async function loadNext() {
  for (const el of document.querySelectorAll("[data-next]")) {
    const it = S.items.get(el.dataset.next);
    if (!it) continue;
    try {
      const d = await tmdb(`tv/${it.tmdbId}`);
      const prog = it.progress || {};
      const seasons = (d.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0);
      let next = null;
      for (const s of seasons) {
        for (let e = 1; e <= s.episode_count && !next; e++) if (!prog[`${s.season_number}-${e}`]) next = { s: s.season_number, e };
        if (next) break;
      }
      if (!document.body.contains(el)) continue;
      if (!next) { el.innerHTML = `<span class="muted small">Усі серії, що вийшли, переглянуті</span>`; continue; }
      let title = "", min = it.runtime || 0;
      try {
        const season = await tmdb(`tv/${it.tmdbId}/season/${next.s}`);
        const ep = (season.episodes || []).find((x) => x.episode_number === next.e);
        if (ep) { title = ep.name || ""; min = ep.runtime || min; }
      } catch {}
      if (!document.body.contains(el)) continue;
      el.innerHTML = `<div class="grow col"><span class="small"><b>Наступна: S${next.s} · E${next.e}</b>${title ? ` «${esc(title)}»` : ""}</span>
        <span class="muted small">${min ? fmtMin(min) : ""}</span></div>
        <button class="btn sm" data-action="next-ep" data-id="${esc(it.id)}" data-s="${next.s}" data-e="${next.e}" data-min="${min}">${icon("check", 16)} Переглянули</button>`;
    } catch {
      if (document.body.contains(el)) el.innerHTML = "";
    }
  }
}

async function quickEpisode(docId, s, e, min) {
  const it = S.items.get(docId);
  if (!it) return;
  const ch = { [`progress.${s}-${e}`]: min || 0, [`progressAt.${s}-${e}`]: Date.now(), updatedAt: serverTimestamp() };
  const count = Object.keys(it.progress || {}).length + 1;
  if (it.episodes && count >= it.episodes) { ch.status = "watched"; ch.watchedAt = serverTimestamp(); }
  try {
    await updateDoc(doc(db, "couples", S.couple.id, "items", docId), ch);
    alertMsg(`S${s} · E${e} відмічено`);
  } catch (err) {
    alertMsg(`Не вдалося зберегти: ${err.code || err.message}`);
  }
}

// ---------- Профіль: ім'я та пароль ----------
async function saveName(name) {
  name = name.trim().slice(0, 30);
  if (!name) return alertMsg("Ім'я не може бути порожнім");
  if (name === nameOf(me())) return alertMsg("Ім'я не змінилось");
  try {
    await updateDoc(doc(db, "couples", S.couple.id), { [`names.${me()}`]: name });
    await setDoc(doc(db, "users", me()), { name }, { merge: true });
    document.activeElement?.blur();
    alertMsg("Ім'я збережено");
  } catch (e) {
    alertMsg(`Не вдалося зберегти: ${e.code || e.message}`);
  }
}

async function changePassword(form, f) {
  const errEl = form.querySelector("#pw-error");
  const showErr = (t) => { errEl.textContent = t; errEl.hidden = false; };
  errEl.hidden = true;
  const current = String(f.get("current") || "");
  const next = String(f.get("next") || "");
  if (next !== String(f.get("repeat") || "")) return showErr("Нові паролі не збігаються");
  if (next === current) return showErr("Новий пароль має відрізнятися від поточного");
  try {
    // Firebase вимагає нещодавнього входу для зміни пароля, тому спершу підтверджуємо поточний
    const cred = EmailAuthProvider.credential(S.user.email, current);
    await reauthenticateWithCredential(S.user, cred);
    await updatePassword(S.user, next);
    form.reset();
    document.activeElement?.blur();
    alertMsg("Пароль змінено");
  } catch (e) {
    const map = { ...AUTH_ERR, "auth/invalid-credential": "Поточний пароль неправильний", "auth/wrong-password": "Поточний пароль неправильний" };
    showErr(map[e.code] || e.code || e.message);
  }
}

async function forgotPassword(form) {
  const email = form?.querySelector('[name="email"]')?.value.trim();
  if (!email) return renderAuth("login", "Впиши email у поле вище, і ми надішлемо лист для скидання пароля");
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (e) {
    if (e.code === "auth/invalid-email") return renderAuth("login", AUTH_ERR[e.code]);
    if (e.code === "auth/network-request-failed") return renderAuth("login", AUTH_ERR[e.code]);
    // Інші помилки не показуємо, щоб не підказувати, чи існує такий акаунт
  }
  renderAuth("login");
  alertMsg("Якщо такий акаунт існує, лист для скидання пароля вже в пошті. Перевір і «Спам»");
}

// ---------- Кінопрокат в Україні ----------
function cinemaView() {
  return `
  <h1 class="h1">Кіно</h1>
  <p class="muted small">Що зараз у прокаті в Україні і що скоро вийде. Дані: TMDB, можуть бути неповними.</p>
  <a class="btn wide" href="${MULTIPLEX_URL}" target="_blank" rel="noopener">${icon("ticket", 20)} Розклад сеансів у Multiplex</a>
  <section class="sec"><h2>Зараз у кіно</h2><div class="grid-tiles" id="cinema-now"><span class="muted small">Завантаження…</span></div></section>
  <section class="sec"><h2>Скоро в кіно</h2><div class="grid-tiles" id="cinema-soon"><span class="muted small">Завантаження…</span></div></section>`;
}

const todayISO = () => new Date().toISOString().slice(0, 10);
const fmtDay = (iso) => new Date(iso).toLocaleDateString("uk-UA", { day: "numeric", month: "long" });

// Дата кінопрокату в Україні (тип 3 = театральний, 2 = обмежений)
function uaTheatrical(d) {
  const ua = (d.release_dates?.results || []).find((r) => r.iso_3166_1 === REGION);
  const dates = (ua?.release_dates || []).filter((r) => r.type === 3 || r.type === 2).map((r) => (r.release_date || "").slice(0, 10)).filter(Boolean).sort();
  return dates[0] || null;
}

function cinemaBlock(d) {
  const date = uaTheatrical(d);
  if (!date) return "";
  const days = (Date.parse(todayISO()) - Date.parse(date)) / 86400000;
  let text;
  if (days < 0) text = `У кіно в Україні з <b>${esc(fmtDay(date))}</b>`;
  else if (days <= 60) text = `Зараз у кіно в Україні (з ${esc(fmtDay(date))})`;
  else return ""; // прокат, найімовірніше, уже закінчився
  const title = d.title || d.original_title || "";
  return `<div class="cinema-box"><span class="small grow">${text}</span>
    <a class="btn sm" href="${esc(multiplexSearchUrl(title))}" target="_blank" rel="noopener">Знайти в Multiplex</a></div>`;
}

async function loadCinema() {
  const nowBox = document.getElementById("cinema-now");
  const soonBox = document.getElementById("cinema-soon");
  const tile = (r, sub) => posterTile("movie", r.id, r.title, r.poster_path, sub);
  try {
    const now = await tmdb("movie/now_playing", { region: REGION });
    if (nowBox && document.body.contains(nowBox)) {
      const list = (now.results || []).sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 20);
      nowBox.innerHTML = list.map((r) => tile(r, S.items.has(itemKey("movie", r.id)) ? "у вашому списку" : "")).join("")
;
      if (!list.length) nowBox.innerHTML = `<span class="muted small">Немає даних для України. <a class="link" href="${MULTIPLEX_URL}" target="_blank" rel="noopener">Відкрити Multiplex</a></span>`;
    }
  } catch {
    if (nowBox && document.body.contains(nowBox)) nowBox.innerHTML = `<span class="error small">Не вдалося завантажити</span>`;
  }
  try {
    const soon = await tmdb("movie/upcoming", { region: REGION });
    if (soonBox && document.body.contains(soonBox)) {
      const t = todayISO();
      const list = (soon.results || []).filter((r) => (r.release_date || "") > t)
        .sort((a, b) => a.release_date.localeCompare(b.release_date)).slice(0, 20);
      soonBox.innerHTML = list.map((r) => tile(r, `з ${fmtDay(r.release_date)}`)).join("")
        || `<span class="muted small">Немає даних про найближчі прем'єри в Україні</span>`;
    }
  } catch {
    if (soonBox && document.body.contains(soonBox)) soonBox.innerHTML = `<span class="error small">Не вдалося завантажити</span>`;
  }
}

// ---------- Обробка подій (делегування) ----------
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  switch (a) {
    case "reload": location.reload(); break;
    case "auth-mode": renderAuth(el.dataset.mode); break;
    case "forgot": forgotPassword(el.closest("form")); break;
    case "logout": await signOut(auth); location.hash = ""; break;
    case "create-couple": createCouple(); break;
    case "random": randomPick(); break;
    case "back": history.length > 1 ? history.back() : (location.hash = "#/"); break;
    case "status": setStatus(el.dataset.status); break;
    case "rate": rate(Number(el.dataset.val)); break;
    case "ep": toggleEp(el.dataset.s, el.dataset.e, Number(el.dataset.min)); break;
    case "season-all": toggleSeason(el.dataset.on === "1"); break;
    case "together": upsert({ togetherOnly: !curItem()?.togetherOnly }, "watching"); break;
    case "remove": removeItem(); break;
    case "season":
      S.season[S.current.data.id] = Number(el.dataset.n);
      render();
      break;
    case "list-tab": S.listTab = el.dataset.tab; render(); break;
    case "list-filter": S.listFilter = el.dataset.f; render(); break;
    case "trailer":
      S.trailerOpen[S.current.data.id] = el.dataset.key;
      render();
      break;
    case "sub": toggleSub(Number(el.dataset.id)); break;
    case "disc-type": S.disc.type = el.dataset.t; refreshDisc(); break;
    case "disc-anim": S.disc.anim = !S.disc.anim; refreshDisc(); break;
    case "next-ep": quickEpisode(el.dataset.id, el.dataset.s, el.dataset.e, Number(el.dataset.min)); break;
    case "export-csv": exportCSV(); break;
    case "recap-mode": S.recap.mode = el.dataset.mode; render(); break;
    case "recap-prev": shiftRecap(-1); break;
    case "recap-next": shiftRecap(1); break;
    case "col-fmt": S.collage.fmt = el.dataset.v; render(); break;
    case "col-kind": S.collage.kind = el.dataset.v; render(); break;
    case "col-save": saveCollage(false); break;
    case "col-share": saveCollage(true); break;
    case "export-json": exportJSON(); break;
    case "imp-run": runImport(); break;
    case "imp-reset": S.imp = { stage: "idle", overwrite: false, defaultStatus: S.imp.defaultStatus }; updateImportBox(); break;
    case "copy-code":
      try { await navigator.clipboard.writeText(S.couple.id); alertMsg("Код скопійовано"); }
      catch { alertMsg(`Код: ${S.couple.id}`); }
      break;
  }
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-form]");
  if (!form) return;
  e.preventDefault();
  const f = new FormData(form);
  const kind = form.dataset.form;
  const btn = form.querySelector('[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    if (kind === "login") {
      await signInWithEmailAndPassword(auth, f.get("email").trim(), f.get("password"));
    } else if (kind === "register") {
      S.pendingName = f.get("name").trim();
      await createUserWithEmailAndPassword(auth, f.get("email").trim(), f.get("password"));
    } else if (kind === "join") {
      await joinCouple(String(f.get("code") || ""));
    } else if (kind === "profile-name") {
      await saveName(String(f.get("name") || ""));
    } else if (kind === "change-pw") {
      await changePassword(form, f);
    }
  } catch (err) {
    if (kind === "login" || kind === "register") renderAuth(kind, AUTH_ERR[err.code] || err.code || err.message);
  } finally {
    if (btn && document.body.contains(btn)) btn.disabled = false;
  }
});

document.addEventListener("input", (e) => {
  if (e.target.id === "q") onSearchInput(e.target.value);
  if (e.target.id === "lq") { S.listQuery = e.target.value; updateListBody(); }
});

document.addEventListener("change", (e) => {
  if (e.target.id === "lsort") { S.listSort = e.target.value; updateListBody(); return; }
  if (e.target.id === "imp-file") { handleImportFile(e.target.files?.[0]); return; }
  if (e.target.id === "imp-overwrite") { S.imp.overwrite = e.target.checked; updateImportBox(); return; }
  if (e.target.id === "imp-status") { S.imp.defaultStatus = e.target.value; return; }
  if (e.target.dataset?.change === "comment" && S.current) {
    const v = e.target.value.trim();
    upsert({ [`comments.${me()}`]: v ? v : deleteField() }, "watched");
  }
});

// Поки користувач друкує, живі оновлення відкладаються; застосовуємо їх, коли поле втратило фокус.
document.addEventListener("focusout", () => {
  setTimeout(() => {
    if (S.pendingRender) render();
  }, 0);
});

if (TOKEN_MISSING) {
  console.warn("TMDB_TOKEN не заданий у config.js — пошук не працюватиме.");
}
