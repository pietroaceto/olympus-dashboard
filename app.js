import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, collection, doc, addDoc, getDocs, deleteDoc, updateDoc, query, where,
  onSnapshot, writeBatch, arrayUnion, arrayRemove, serverTimestamp, setDoc,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

/* ------------------------------------------------------------------ *
 *  Costanti
 * ------------------------------------------------------------------ */
const MATCH_MIN = 90; // durata di una partita in minuti (serve a evitare sovrapposizioni)
const WEEK_DAYS = 6;  // lunedì–sabato (la domenica non c'è)
const TYPES = {
  M: { label: "Maschile", need: { M: 4, F: 0 } },
  X: { label: "Misto",    need: { M: 2, F: 2 } },
  F: { label: "Femminile", need: { M: 0, F: 4 } },
};

/* ------------------------------------------------------------------ *
 *  Utilità
 * ------------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);
function el(tag, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
// Se oggi è domenica (giorno non gestito) si parte dalla settimana successiva
const weekStartOf = (d) => mondayOf(d.getDay() === 0 ? addDays(d, 1) : d);
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const byName = (a, b) => a.cognome.localeCompare(b.cognome, "it") || a.nome.localeCompare(b.nome, "it");
const fmtLevel = (l) => (l === null || l === undefined || l === "" ? "–" : Number(l).toFixed(1));
const fmtWeekday = new Intl.DateTimeFormat("it-IT", { weekday: "short" });
const fmtDayMonth = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short" });
const fmtLong = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long" });

let toastTimer;
function toast(msg, ms = 4000) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
function explain(err) {
  if (err && err.code === "permission-denied") {
    return "permesso negato da Firestore. Pubblica le regole di firestore.rules (players, matches, availability, notes) e controlla che la tua email sia nell'elenco.";
  }
  return (err && (err.message || err.code)) || String(err);
}
// Restituisce true se l'operazione è riuscita, false (con messaggio d'errore) altrimenti
async function run(fn) {
  try { await fn(); return true; }
  catch (err) { console.error(err); toast("Errore: " + explain(err), 9000); return false; }
}

/* ------------------------------------------------------------------ *
 *  Stato
 * ------------------------------------------------------------------ */
const state = {
  players: new Map(),          // id -> {id, nome, cognome, sesso, livello, note}
  matches: [],                 // [{id, date, time, type, players:[ids], contacted:[ids]}]  (settimana visibile)
  avail: new Map(),            // "date_playerId" -> {date, playerId, status, from, to}
  weekStart: weekStartOf(new Date()),
  selectedMatchId: null,
  search: "",
  dragging: null,              // {pid, from:{kind:'panel'|'avail'|'match'|'contacted', ...}}
};
let pendingRender = false;
const todayStr = fmt(new Date());
const weekDates = () => Array.from({ length: WEEK_DAYS }, (_, i) => fmt(addDays(state.weekStart, i)));
const getAvail = (date, pid) => state.avail.get(`${date}_${pid}`);
const matchById = (id) => state.matches.find((m) => m.id === id);

/* ------------------------------------------------------------------ *
 *  Aperto/chiuso (collassabili) — ricordato nel browser
 * ------------------------------------------------------------------ */
const OPEN_STORE = "padel-open-v1";
let openState = new Map();
try { openState = new Map(Object.entries(JSON.parse(localStorage.getItem(OPEN_STORE) || "{}"))); } catch { /* ignora */ }
function saveOpen() { try { localStorage.setItem(OPEN_STORE, JSON.stringify(Object.fromEntries(openState))); } catch { /* ignora */ } }
const isOpen = (key, def) => (openState.has(key) ? openState.get(key) : def);
function setOpen(node, key, open) {
  openState.set(key, open);
  saveOpen();
  node.classList.toggle("collapsed", !open);
}
const toggleOpen = (node, key, def) => setOpen(node, key, !isOpen(key, def));

// Durante il trascinamento, un elemento chiuso si apre dopo 0,7 s per poterci rilasciare dentro
function hoverExpand(node, key) {
  let t = null;
  node.addEventListener("dragover", () => {
    if (!state.dragging || t || !node.classList.contains("collapsed")) return;
    t = setTimeout(() => { t = null; if (state.dragging) setOpen(node, key, true); }, 700);
  });
  node.addEventListener("dragleave", (e) => {
    if (t && !node.contains(e.relatedTarget)) { clearTimeout(t); t = null; }
  });
  node.addEventListener("drop", () => { clearTimeout(t); t = null; });
}

// Pannello giocatori e note (presenti nell'HTML): aperti di default
document.querySelectorAll("[data-collapse]").forEach((h) => {
  const key = h.dataset.collapse;
  const box = h.parentElement;
  box.classList.toggle("collapsed", !isOpen(key, true));
  h.addEventListener("click", () => toggleOpen(box, key, true));
});

/* ------------------------------------------------------------------ *
 *  Login
 * ------------------------------------------------------------------ */
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  if (String(firebaseConfig.apiKey).includes("INCOLLA_QUI")) {
    $("login-error").textContent = "Configurazione mancante: incolla la tua firebaseConfig in firebase-config.js.";
    return;
  }
  try {
    await signInWithEmailAndPassword(auth, $("email").value.trim(), $("password").value);
  } catch (err) {
    console.error(err);
    const msgs = {
      "auth/invalid-credential": "Email o password non corretti, oppure l'utente non esiste in Firebase Authentication (Build > Authentication > Users).",
      "auth/invalid-email": "Indirizzo email non valido.",
      "auth/operation-not-allowed": "Accesso con email/password non abilitato: attivalo in Authentication > Sign-in method.",
      "auth/too-many-requests": "Troppi tentativi: attendi qualche minuto e riprova.",
      "auth/network-request-failed": "Errore di rete: controlla la connessione.",
      "auth/invalid-api-key": "API key non valida: controlla firebase-config.js.",
      "auth/unauthorized-domain": "Dominio non autorizzato: aggiungilo in Authentication > Settings > Authorized domains.",
    };
    $("login-error").textContent = msgs[err.code] || `Errore di accesso: ${err.code || err.message}`;
  }
});
$("logout").addEventListener("click", () => signOut(auth));

let unsubPlayers = null;
let unsubNotes = null;
let unsubWeek = [];
const onErr = (err) => { console.error(err); toast("Errore di lettura dati: " + explain(err), 9000); };

onAuthStateChanged(auth, (user) => {
  $("login").hidden = !!user;
  $("app").hidden = !user;
  if (user) {
    $("user-email").textContent = user.email;
    subscribePlayers();
    subscribeNotes();
    subscribeWeek();
  } else {
    if (unsubPlayers) unsubPlayers();
    unsubPlayers = null;
    if (unsubNotes) unsubNotes();
    unsubNotes = null;
    unsubWeek.forEach((f) => f());
    unsubWeek = [];
  }
});

function subscribePlayers() {
  if (unsubPlayers) unsubPlayers();
  unsubPlayers = onSnapshot(collection(db, "players"), (snap) => {
    state.players = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    render();
  }, onErr);
}

function subscribeWeek() {
  unsubWeek.forEach((f) => f());
  unsubWeek = [];
  state.matches = [];
  state.avail = new Map();
  const dates = weekDates();
  const [start, end] = [dates[0], dates[WEEK_DAYS - 1]];
  const qM = query(collection(db, "matches"), where("date", ">=", start), where("date", "<=", end));
  const qA = query(collection(db, "availability"), where("date", ">=", start), where("date", "<=", end));
  unsubWeek.push(onSnapshot(qM, (snap) => {
    state.matches = snap.docs.map((d) => {
      const x = d.data();
      return { id: d.id, ...x, players: x.players || [], contacted: x.contacted || [] };
    });
    render();
  }, onErr));
  unsubWeek.push(onSnapshot(qA, (snap) => {
    state.avail = new Map(snap.docs.map((d) => [d.id, d.data()]));
    render();
  }, onErr));
  render();
}

function changeWeek(delta) {
  state.weekStart = delta === 0 ? weekStartOf(new Date()) : addDays(state.weekStart, delta * 7);
  state.selectedMatchId = null;
  subscribeWeek();
}
$("prev-week").addEventListener("click", () => changeWeek(-1));
$("next-week").addEventListener("click", () => changeWeek(1));
$("today-week").addEventListener("click", () => changeWeek(0));
$("player-search").addEventListener("input", (e) => { state.search = e.target.value.trim().toLowerCase(); renderPlayers(); });

/* ------------------------------------------------------------------ *
 *  Note generali (un unico documento condiviso, salvataggio automatico)
 * ------------------------------------------------------------------ */
const notesRef = doc(db, "notes", "general");
const notesBox = $("general-notes");
let notesTimer;

function subscribeNotes() {
  if (unsubNotes) unsubNotes();
  unsubNotes = onSnapshot(notesRef, (snap) => {
    if (snap.metadata.hasPendingWrites) return;
    if (document.activeElement === notesBox) return; // non sovrascrivere mentre scrivi
    notesBox.value = snap.exists() ? (snap.data().text || "") : "";
  }, onErr);
}
async function saveNotes() {
  $("notes-status").textContent = "Salvataggio…";
  const ok = await run(() => setDoc(notesRef, {
    text: notesBox.value,
    updatedAt: serverTimestamp(),
    updatedBy: auth.currentUser.email,
  }));
  $("notes-status").textContent = ok ? "Salvato" : "Salvataggio non riuscito";
}
notesBox.addEventListener("input", () => {
  $("notes-status").textContent = "Modifiche non salvate…";
  clearTimeout(notesTimer);
  notesTimer = setTimeout(saveNotes, 800);
});
notesBox.addEventListener("blur", () => {
  if ($("notes-status").textContent.startsWith("Modifiche")) { clearTimeout(notesTimer); saveNotes(); }
});

/* ------------------------------------------------------------------ *
 *  Regole di dominio
 * ------------------------------------------------------------------ */
function sexCount(ids) {
  const cnt = { M: 0, F: 0 };
  ids.forEach((id) => { const p = state.players.get(id); if (p) cnt[p.sesso]++; });
  return cnt;
}

// Un giocatore può entrare nella partita m? (sesso, posti liberi, nessuna sovrapposizione)
function checkJoin(pid, m, excludeMatchId = null) {
  const p = state.players.get(pid);
  if (!p) return { ok: false, reason: "Giocatore non trovato" };
  if (m.players.includes(pid)) return { ok: false, reason: "È già in questa partita", same: true };
  const need = TYPES[m.type].need;
  const cnt = sexCount(m.players);
  if (cnt[p.sesso] >= need[p.sesso]) {
    const who = p.sesso === "M" ? "uomini" : "donne";
    return { ok: false, reason: need[p.sesso] === 0
      ? `Partita ${TYPES[m.type].label.toLowerCase()}: non sono ammesse ${who}`
      : `Posti per ${who} esauriti` };
  }
  const start = toMin(m.time);
  const clash = state.matches.find((o) =>
    o.id !== m.id && o.id !== excludeMatchId && o.date === m.date &&
    o.players.includes(pid) && Math.abs(toMin(o.time) - start) < MATCH_MIN);
  if (clash) return { ok: false, reason: `${p.nome} è già in partita alle ${clash.time}` };
  return { ok: true };
}

// Un giocatore può essere aggiunto ai contattati della partita m?
function checkContact(pid, m) {
  const p = state.players.get(pid);
  if (!p) return { ok: false, reason: "Giocatore non trovato" };
  if (m.players.includes(pid)) return { ok: false, reason: "È già in questa partita", same: true };
  if (m.contacted.includes(pid)) return { ok: false, reason: "È già tra i contattati", same: true };
  if (TYPES[m.type].need[p.sesso] === 0) {
    const who = p.sesso === "M" ? "uomini" : "donne";
    return { ok: false, reason: `Partita ${TYPES[m.type].label.toLowerCase()}: non sono ammesse ${who}` };
  }
  return { ok: true };
}

// Criteri del filtro a destra: sesso + orario + stato del giorno
function eligibleFor(m, p) {
  if (!checkJoin(p.id, m).ok) return false;
  const a = getAvail(m.date, p.id);
  if (a && a.status === "unavailable") return false;
  if (a && a.status === "available") {
    const s = toMin(m.time);
    if (a.from && s < toMin(a.from)) return false;
    if (a.to && s + MATCH_MIN > toMin(a.to)) return false;
  }
  return true;
}

function availLabel(a) {
  if (!a) return "Nessuna risposta";
  if (a.status === "unavailable") return "Indisponibile";
  return a.from || a.to ? `Disponibile ${a.from || "…"}–${a.to || "…"}` : "Disponibile";
}

/* ------------------------------------------------------------------ *
 *  Scritture (batch)
 * ------------------------------------------------------------------ */
const availRef = (date, pid) => doc(db, "availability", `${date}_${pid}`);
const matchRef = (id) => doc(db, "matches", id);

function bRemoveFromMatchesOnDate(b, date, pid) {
  state.matches.filter((m) => m.date === date && m.players.includes(pid))
    .forEach((m) => b.update(matchRef(m.id), { players: arrayRemove(pid) }));
}
// win: "keep" (mantiene la fascia attuale) oppure {from,to}
function bSetAvail(b, date, pid, status, win = "keep") {
  const cur = getAvail(date, pid);
  let from = "", to = "";
  if (status === "available") {
    if (win === "keep") { if (cur && cur.status === "available") { from = cur.from || ""; to = cur.to || ""; } }
    else { from = win.from || ""; to = win.to || ""; }
  }
  b.set(availRef(date, pid), { date, playerId: pid, status, from, to });
  if (status === "unavailable") bRemoveFromMatchesOnDate(b, date, pid);
}
function bClearAvail(b, date, pid) {
  b.delete(availRef(date, pid));
  bRemoveFromMatchesOnDate(b, date, pid);
}

/* ------------------------------------------------------------------ *
 *  Drag & drop
 * ------------------------------------------------------------------ */
function startDrag(e, node, pid, from) {
  state.dragging = { pid, from };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", pid);
  requestAnimationFrame(() => node.classList.add("dragging"));
}
function clearDropClasses() {
  document.querySelectorAll(".over, .drop-ok, .drop-no").forEach((n) => n.classList.remove("over", "drop-ok", "drop-no"));
}
function endDrag() {
  state.dragging = null;
  clearDropClasses();
  if (pendingRender) { pendingRender = false; render(); }
}

// Giorno diverso = il giocatore viene spostato (esce dal giorno di origine).
// Stesso giorno = cambia solo stato/posizione. Dal pannello = copia.
async function dropOnZone(d, date, status) {
  const { pid, from } = d;
  const b = writeBatch(db);
  if (from.kind === "avail" && from.date !== date) bClearAvail(b, from.date, pid);
  if (from.kind === "match") {
    const src = matchById(from.matchId);
    if (src) {
      b.update(matchRef(src.id), { players: arrayRemove(pid) });
      if (src.date !== date) bClearAvail(b, src.date, pid);
    }
  }
  if (from.kind === "contacted") b.update(matchRef(from.matchId), { contacted: arrayRemove(pid) });
  bSetAvail(b, date, pid, status, "keep");
  await run(() => b.commit());
}

async function dropOnMatch(d, m) {
  const { pid, from } = d;
  const chk = checkJoin(pid, m, from.kind === "match" ? from.matchId : null);
  if (!chk.ok) { if (!chk.same) toast(chk.reason); return; }
  const b = writeBatch(db);
  if (from.kind === "match") {
    const src = matchById(from.matchId);
    if (src) {
      b.update(matchRef(src.id), { players: arrayRemove(pid) });
      if (src.date !== m.date) bClearAvail(b, src.date, pid);
    }
  } else if (from.kind === "avail" && from.date !== m.date) {
    bClearAvail(b, from.date, pid);
  } else if (from.kind === "contacted" && from.matchId !== m.id) {
    b.update(matchRef(from.matchId), { contacted: arrayRemove(pid) });
  }
  const cur = getAvail(m.date, pid);
  if (!cur || cur.status !== "available") bSetAvail(b, m.date, pid, "available", "keep");
  // se era tra i contattati di questa partita, ora è un giocatore confermato
  b.update(matchRef(m.id), { players: arrayUnion(pid), contacted: arrayRemove(pid) });
  await run(() => b.commit());
  if (cur && cur.status === "available") {
    const s = toMin(m.time);
    if ((cur.from && s < toMin(cur.from)) || (cur.to && s + MATCH_MIN > toMin(cur.to))) {
      toast("Attenzione: la partita è fuori dalla fascia oraria indicata dal giocatore");
    }
  }
}

// Lista dei contattati di una partita: non cambia la disponibilità del giocatore
async function dropOnContacted(d, m) {
  const { pid, from } = d;
  const chk = checkContact(pid, m);
  if (!chk.ok) { if (!chk.same) toast(chk.reason); return; }
  const b = writeBatch(db);
  if (from.kind === "match") {
    const src = matchById(from.matchId);
    if (src) b.update(matchRef(src.id), { players: arrayRemove(pid) });
  } else if (from.kind === "contacted" && from.matchId !== m.id) {
    b.update(matchRef(from.matchId), { contacted: arrayRemove(pid) });
  }
  b.update(matchRef(m.id), { contacted: arrayUnion(pid) });
  await run(() => b.commit());
}

// Trascinare sul pannello dei giocatori = togliere dal giorno / dalla partita / dai contattati
async function dropOnPanel(d) {
  const { pid, from } = d;
  const b = writeBatch(db);
  if (from.kind === "avail") bClearAvail(b, from.date, pid);
  else if (from.kind === "match") b.update(matchRef(from.matchId), { players: arrayRemove(pid) });
  else if (from.kind === "contacted") b.update(matchRef(from.matchId), { contacted: arrayRemove(pid) });
  else return;
  await run(() => b.commit());
}

const panel = $("players-panel");
panel.addEventListener("dragover", (e) => {
  if (!state.dragging || state.dragging.from.kind === "panel") return;
  e.preventDefault();
  panel.classList.add("over");
});
panel.addEventListener("dragleave", (e) => { if (!panel.contains(e.relatedTarget)) panel.classList.remove("over"); });
panel.addEventListener("drop", (e) => {
  e.preventDefault();
  const d = state.dragging;
  clearDropClasses();
  if (d) dropOnPanel(d);
});

/* ------------------------------------------------------------------ *
 *  Rendering
 * ------------------------------------------------------------------ */
function render() {
  if (state.dragging) { pendingRender = true; return; }
  const dates = weekDates();
  const s = parse(dates[0]), e = parse(dates[WEEK_DAYS - 1]);
  $("week-label").textContent = `${fmtDayMonth.format(s)} – ${fmtDayMonth.format(e)} ${e.getFullYear()}`;
  renderDays(dates);
  renderPlayers();
}

function playerChip(p, from, opts = {}) {
  const c = el("div", `chip sex-${p.sesso}`);
  c.draggable = true;
  c.title = `${p.nome} ${p.cognome}${p.note ? " — " + p.note : ""}`;
  c.append(el("span", "chip-name", `${p.cognome} ${p.nome}`));
  if (opts.sub) c.append(el("span", "chip-sub", opts.sub));
  c.append(el("span", "chip-level", fmtLevel(p.livello)));
  if (opts.onRemove) {
    const x = el("button", "icon", "×");
    x.title = opts.removeTitle || "Rimuovi";
    x.addEventListener("click", (ev) => { ev.stopPropagation(); opts.onRemove(); });
    c.append(x);
  }
  c.addEventListener("click", (ev) => { ev.stopPropagation(); if (opts.onClick) opts.onClick(); });
  c.addEventListener("dragstart", (ev) => startDrag(ev, c, p.id, from));
  c.addEventListener("dragend", endDrag);
  return c;
}

function dayPlayersByStatus(date, status) {
  const inMatch = new Set(state.matches.filter((m) => m.date === date).flatMap((m) => m.players));
  const out = [];
  for (const a of state.avail.values()) {
    if (a.date !== date || a.status !== status) continue;
    const p = state.players.get(a.playerId);
    if (!p) continue;
    if (status === "available" && inMatch.has(p.id)) continue; // già in una partita
    out.push({ p, a });
  }
  return out.sort((x, y) => byName(x.p, y.p));
}

function renderDays(dates) {
  const cols = dates.map((date) => dayColumn(date));
  $("days").replaceChildren(...cols);
}

function dayColumn(date) {
  const d = parse(date);
  const key = `day:${date}`;
  const col = el("div", "day" + (date === todayStr ? " today" : ""));
  col.classList.toggle("collapsed", !isOpen(key, true));

  const matches = state.matches.filter((m) => m.date === date).sort((a, b) => a.time.localeCompare(b.time));

  const head = el("div", "day-head col-head");
  const title = el("div", "day-title");
  title.append(el("span", "chev"), el("strong", "", fmtWeekday.format(d)), el("span", "dm", fmtDayMonth.format(d)));
  if (matches.length) title.append(el("span", "day-count", `${matches.length} partit${matches.length === 1 ? "a" : "e"}`));

  const btns = el("div", "btns");
  if (matches.length > 1) {
    const all = el("button", "ghost", "⇅");
    all.title = "Apri/chiudi tutte le partite del giorno";
    all.addEventListener("click", (e) => {
      e.stopPropagation();
      const anyOpen = matches.some((m) => isOpen(`match:${m.id}`, false));
      matches.forEach((m) => openState.set(`match:${m.id}`, !anyOpen));
      if (!anyOpen) openState.set(key, true);
      saveOpen();
      render();
    });
    btns.append(all);
  }
  const add = el("button", "ghost", "+ Partita");
  add.addEventListener("click", (e) => { e.stopPropagation(); openMatchDialog(date); });
  btns.append(add);
  head.append(title, btns);
  head.addEventListener("click", () => toggleOpen(col, key, true));

  const body = el("div", "day-body col-body");
  const box = el("div", "matches");
  if (!matches.length) box.append(el("div", "empty", "Nessuna partita"));
  matches.forEach((m) => box.append(matchCard(m)));
  body.append(box,
    zone(date, "available", "Disponibili"),
    zone(date, "unavailable", "Indisponibili"));

  col.append(head, body);
  return col;
}

function matchCard(m) {
  const t = TYPES[m.type] || TYPES.X;
  const key = `match:${m.id}`;
  const full = m.players.length >= 4;
  const card = el("div", `match ${full ? "full" : "open"}${m.id === state.selectedMatchId ? " selected" : ""}`);
  card.classList.toggle("collapsed", !isOpen(key, false));

  // intestazione sempre visibile: orario, tipo, posti occupati, contattati
  const head = el("div", "match-head col-head");
  const tg = el("button", "icon tg");
  tg.append(el("span", "chev"));
  tg.title = "Apri/chiudi partita";
  tg.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(card, key, false); });
  const edit = el("button", "icon edit", "✎");
  edit.title = "Modifica partita";
  edit.addEventListener("click", (e) => { e.stopPropagation(); openMatchDialog(m.date, m); });
  head.append(tg, el("span", "match-time", m.time), el("span", `badge type-${m.type}`, t.label),
    Object.assign(el("span", "badge cnt", `${m.players.length}/4`), { title: "Giocatori in partita" }));
  if (m.contacted.length) {
    head.append(Object.assign(el("span", "badge ct", `📞 ${m.contacted.length}`), { title: "Contattati" }));
  }
  head.append(edit);
  head.addEventListener("click", () => toggleOpen(card, key, false));

  // corpo: slot dei giocatori e lista dei contattati
  const body = el("div", "match-body col-body");
  body.append(el("div", "match-status", full ? "Completa" : `In organizzazione · ${m.players.length}/4`));

  const slots = el("div", "slots");
  const found = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const pool = { M: found.filter((p) => p.sesso === "M"), F: found.filter((p) => p.sesso === "F") };
  const order = [...Array(t.need.M).fill("M"), ...Array(t.need.F).fill("F")];
  order.forEach((sx) => {
    const p = pool[sx].shift();
    if (p) slots.append(matchChip(p, m));
    else slots.append(el("div", "slot-empty", sx === "M" ? "♂ posto libero" : "♀ posto libero"));
  });
  [...pool.M, ...pool.F].forEach((p) => slots.append(matchChip(p, m)));
  body.append(slots, contactedBox(m));
  card.append(head, body);

  // selezione = filtro giocatori compatibili
  card.addEventListener("click", () => {
    state.selectedMatchId = state.selectedMatchId === m.id ? null : m.id;
    render();
  });

  // drop sulla partita (giocatori confermati)
  hoverExpand(card, key);
  const checkFor = (d) => checkJoin(d.pid, m, d.from.kind === "match" ? d.from.matchId : null);
  card.addEventListener("dragover", (e) => {
    const d = state.dragging;
    if (!d) return;
    e.preventDefault();
    const chk = checkFor(d);
    card.classList.toggle("drop-ok", chk.ok);
    card.classList.toggle("drop-no", !chk.ok && !chk.same);
  });
  card.addEventListener("dragleave", (e) => {
    if (!card.contains(e.relatedTarget)) card.classList.remove("drop-ok", "drop-no");
  });
  card.addEventListener("drop", (e) => {
    e.preventDefault();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnMatch(d, m);
  });
  return card;
}

function matchChip(p, m) {
  return playerChip(p, { kind: "match", matchId: m.id }, {
    onClick: () => openPlayerDialog(p.id),
    onRemove: () => run(() => updateDoc(matchRef(m.id), { players: arrayRemove(p.id) })),
    removeTitle: "Togli dalla partita",
  });
}

function contactedBox(m) {
  const key = `contacted:${m.id}`;
  const box = el("div", "contacted");
  box.classList.toggle("collapsed", !isOpen(key, false));

  const items = m.contacted.map((id) => state.players.get(id)).filter(Boolean).sort(byName);
  const head = el("div", "contacted-head col-head");
  head.append(el("span", "chev"), document.createTextNode(`Contattati (${items.length})`));
  head.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(box, key, false); });

  const body = el("div", "col-body");
  if (!items.length) body.append(el("div", "empty", "Trascina qui i giocatori contattati"));
  items.forEach((p) => body.append(playerChip(p, { kind: "contacted", matchId: m.id }, {
    onClick: () => openPlayerDialog(p.id),
    onRemove: () => run(() => updateDoc(matchRef(m.id), { contacted: arrayRemove(p.id) })),
    removeTitle: "Togli dai contattati",
  })));
  box.append(head, body);

  // drop: le partite contenitrici non devono reagire
  hoverExpand(box, key);
  box.addEventListener("dragover", (e) => {
    const d = state.dragging;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const chk = checkContact(d.pid, m);
    box.classList.toggle("drop-ok", chk.ok);
    box.classList.toggle("drop-no", !chk.ok && !chk.same);
  });
  box.addEventListener("dragleave", (e) => {
    if (!box.contains(e.relatedTarget)) box.classList.remove("drop-ok", "drop-no");
  });
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnContacted(d, m);
  });
  box.addEventListener("click", (e) => e.stopPropagation());
  return box;
}

function zone(date, status, label) {
  const key = `zone:${date}:${status}`;
  const z = el("div", `zone ${status}`);
  z.classList.toggle("collapsed", !isOpen(key, false));
  const items = dayPlayersByStatus(date, status);

  const head = el("div", "zone-head col-head");
  head.append(el("span", "chev"), document.createTextNode(`${label} (${items.length})`));
  head.addEventListener("click", () => toggleOpen(z, key, false));

  const body = el("div", "zone-body col-body");
  if (!items.length) body.append(el("div", "empty", "Nessuno"));
  items.forEach(({ p, a }) => {
    const sub = status === "available" && (a.from || a.to) ? `${a.from || "…"}–${a.to || "…"}` : "";
    body.append(playerChip(p, { kind: "avail", date }, {
      sub,
      onClick: () => openStatusDialog(date, p.id),
      onRemove: () => run(async () => { const b = writeBatch(db); bClearAvail(b, date, p.id); await b.commit(); }),
      removeTitle: "Togli da questo giorno",
    }));
  });
  z.append(head, body);

  hoverExpand(z, key);
  z.addEventListener("dragover", (e) => { if (!state.dragging) return; e.preventDefault(); z.classList.add("over"); });
  z.addEventListener("dragleave", (e) => { if (!z.contains(e.relatedTarget)) z.classList.remove("over"); });
  z.addEventListener("drop", (e) => {
    e.preventDefault();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnZone(d, date, status);
  });
  return z;
}

function renderPlayers() {
  const list = $("players-list");
  const banner = $("filter-banner");
  const sel = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (state.selectedMatchId && !sel) state.selectedMatchId = null;

  let arr = [...state.players.values()];
  const total = arr.length;
  if (sel) arr = arr.filter((p) => eligibleFor(sel, p));
  if (state.search) arr = arr.filter((p) => `${p.nome} ${p.cognome}`.toLowerCase().includes(state.search));
  arr.sort((a, b) => {
    if (sel) {
      const ra = getAvail(sel.date, a.id) ? 0 : 1, rb = getAvail(sel.date, b.id) ? 0 : 1;
      if (ra !== rb) return ra - rb; // prima chi ha già risposto
    }
    return byName(a, b);
  });

  if (sel) {
    banner.hidden = false;
    const d = parse(sel.date);
    banner.replaceChildren();
    const txt = el("div");
    txt.append(
      document.createTextNode("Compatibili con "),
      Object.assign(el("strong"), { textContent: `${fmtWeekday.format(d)} ${fmtDayMonth.format(d)} · ${sel.time} · ${TYPES[sel.type].label}` }),
      document.createTextNode(` (${arr.length})`),
    );
    const btn = el("button", "ghost", "Mostra tutti");
    btn.addEventListener("click", () => { state.selectedMatchId = null; render(); });
    banner.append(txt, btn);
  } else {
    banner.hidden = true;
  }
  $("players-count").textContent = sel ? `(${arr.length}/${total})` : `(${total})`;

  const load = new Map();
  state.matches.forEach((m) => m.players.forEach((id) => load.set(id, (load.get(id) || 0) + 1)));

  const cards = arr.map((p) => playerCard(p, sel, load.get(p.id) || 0));
  if (!cards.length) {
    cards.push(el("div", "empty", total ? "Nessun giocatore corrisponde" : "Nessun giocatore: aggiungine uno con “+ Giocatore”"));
  }
  const top = list.scrollTop;
  list.replaceChildren(...cards);
  list.scrollTop = top;
}

function playerCard(p, sel, nMatches) {
  const c = el("div", `pcard sex-${p.sesso}`);
  c.draggable = true;
  const top = el("div", "pcard-top");
  top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`),
    el("span", "chip-level", fmtLevel(p.livello)));
  const meta = el("div", "pcard-meta");
  meta.append(el("span", "", p.sesso === "M" ? "♂ Uomo" : "♀ Donna"));
  if (sel) {
    const a = getAvail(sel.date, p.id);
    meta.append(el("span", a ? `st-${a.status}` : "", availLabel(a)));
    if (sel.contacted.includes(p.id)) meta.append(el("span", "st-contacted", "📞 contattato"));
  }
  if (nMatches) meta.append(el("span", "", `${nMatches} partit${nMatches === 1 ? "a" : "e"} in settimana`));
  c.append(top, meta);
  if (p.note) c.append(el("div", "pcard-note", p.note));
  c.addEventListener("click", () => openPlayerDialog(p.id));
  c.addEventListener("dragstart", (e) => startDrag(e, c, p.id, { kind: "panel" }));
  c.addEventListener("dragend", endDrag);
  return c;
}

/* ------------------------------------------------------------------ *
 *  Dialog: giocatore
 * ------------------------------------------------------------------ */
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-close]");
  if (c) c.closest("dialog").close();
});

let editingPlayerId = null;
$("add-player").addEventListener("click", () => openPlayerDialog());

function openPlayerDialog(pid = null) {
  editingPlayerId = pid;
  const f = $("player-form");
  f.reset();
  const p = pid ? state.players.get(pid) : null;
  $("player-dialog-title").textContent = p ? "Modifica giocatore" : "Nuovo giocatore";
  $("player-delete").hidden = !p;
  if (p) {
    f.elements.nome.value = p.nome;
    f.elements.cognome.value = p.cognome;
    f.elements.sesso.value = p.sesso;
    f.elements.livello.value = p.livello ?? "";
    f.elements.note.value = p.note || "";
  }
  $("player-dialog").showModal();
}

$("player-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    nome: fd.get("nome").trim(),
    cognome: fd.get("cognome").trim(),
    sesso: fd.get("sesso"),
    livello: fd.get("livello") === "" ? null : Number(fd.get("livello")),
    note: fd.get("note").trim(),
  };
  if (!data.nome || !data.cognome) return;

  const old = editingPlayerId ? state.players.get(editingPlayerId) : null;
  if (old && old.sesso !== data.sesso && state.matches.some((m) => m.players.includes(old.id))) {
    toast("Per cambiare il sesso togli prima il giocatore dalle partite");
    return;
  }
  const saved = await run(() => editingPlayerId
    ? updateDoc(doc(db, "players", editingPlayerId), data)
    : addDoc(collection(db, "players"), { ...data, createdAt: serverTimestamp() }));
  if (saved) $("player-dialog").close(); // se fallisce resta aperta e mostra l'errore
});

$("player-delete").addEventListener("click", async () => {
  const pid = editingPlayerId;
  const p = state.players.get(pid);
  if (!p || !confirm(`Eliminare ${p.nome} ${p.cognome}? Verrà tolto anche da partite, contattati e disponibilità.`)) return;
  const deleted = await run(async () => {
    const [a, mp, mc] = await Promise.all([
      getDocs(query(collection(db, "availability"), where("playerId", "==", pid))),
      getDocs(query(collection(db, "matches"), where("players", "array-contains", pid))),
      getDocs(query(collection(db, "matches"), where("contacted", "array-contains", pid))),
    ]);
    const b = writeBatch(db);
    a.forEach((d) => b.delete(d.ref));
    mp.forEach((d) => b.update(d.ref, { players: arrayRemove(pid) }));
    mc.forEach((d) => b.update(d.ref, { contacted: arrayRemove(pid) }));
    b.delete(doc(db, "players", pid));
    await b.commit();
  });
  if (deleted) $("player-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Dialog: partita
 * ------------------------------------------------------------------ */
let editingMatch = null;
let matchDate = null;

function openMatchDialog(date, m = null) {
  editingMatch = m;
  matchDate = date;
  const f = $("match-form");
  f.reset();
  $("match-dialog-title").textContent = m ? "Modifica partita" : "Nuova partita";
  $("match-dialog-date").textContent = fmtLong.format(parse(date));
  $("match-delete").hidden = !m;
  if (m) { f.elements.time.value = m.time; f.elements.type.value = m.type; }
  $("match-dialog").showModal();
}

$("match-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const time = fd.get("time");
  const type = fd.get("type");
  if (!time) return;

  if (!editingMatch) {
    const created = await run(() => addDoc(collection(db, "matches"), {
      date: matchDate, time, type, players: [], contacted: [],
      createdAt: serverTimestamp(), createdBy: auth.currentUser.email,
    }));
    if (!created) return;
  } else {
    const m = editingMatch;
    const need = TYPES[type].need;
    const cnt = sexCount(m.players);
    if (cnt.M > need.M || cnt.F > need.F) {
      toast("I giocatori già inseriti non sono compatibili con questo tipo di partita");
      return;
    }
    const s = toMin(time);
    for (const id of m.players) {
      const clash = state.matches.find((o) => o.id !== m.id && o.date === m.date &&
        o.players.includes(id) && Math.abs(toMin(o.time) - s) < MATCH_MIN);
      if (clash) {
        const p = state.players.get(id);
        toast(`${p ? p.nome : "Un giocatore"} è già in partita alle ${clash.time}`);
        return;
      }
    }
    const updated = await run(() => updateDoc(matchRef(m.id), { time, type }));
    if (!updated) return;
  }
  $("match-dialog").close();
});

$("match-delete").addEventListener("click", async () => {
  if (!editingMatch || !confirm("Eliminare questa partita? I giocatori resteranno disponibili nel giorno.")) return;
  if (state.selectedMatchId === editingMatch.id) state.selectedMatchId = null;
  const removed = await run(() => deleteDoc(matchRef(editingMatch.id)));
  if (removed) $("match-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Dialog: stato del giocatore nel giorno
 * ------------------------------------------------------------------ */
let statusCtx = null;
function toggleTimes() { $("status-times").hidden = $("status-form").elements.status.value !== "available"; }
$("status-form").elements.status.addEventListener("change", toggleTimes);

function openStatusDialog(date, pid) {
  const p = state.players.get(pid);
  if (!p) return;
  statusCtx = { date, pid };
  const a = getAvail(date, pid);
  const f = $("status-form");
  $("status-title").textContent = `${p.nome} ${p.cognome} · ${fmtLong.format(parse(date))}`;
  f.elements.status.value = a ? a.status : "";
  f.elements.from.value = a?.from || "";
  f.elements.to.value = a?.to || "";
  toggleTimes();
  $("status-dialog").showModal();
}

$("status-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { date, pid } = statusCtx;
  const fd = new FormData(e.target);
  const status = fd.get("status");
  const b = writeBatch(db);
  if (status === "") bClearAvail(b, date, pid);
  else bSetAvail(b, date, pid, status, { from: fd.get("from"), to: fd.get("to") });
  const done = await run(() => b.commit());
  if (done) $("status-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Pulizia: si tengono solo gli ultimi 30 giorni (con backup JSON)
 *  Giocatori e note generali non vengono toccati.
 * ------------------------------------------------------------------ */
const KEEP_DAYS = 30;
$("cleanup").addEventListener("click", async () => {
  const cutoff = fmt(addDays(new Date(), -KEEP_DAYS)); // si tiene da questa data in poi
  const cutoffTxt = parse(cutoff).toLocaleDateString("it-IT");
  await run(async () => {
    const [m, a] = await Promise.all([
      getDocs(query(collection(db, "matches"), where("date", "<", cutoff))),
      getDocs(query(collection(db, "availability"), where("date", "<", cutoff))),
    ]);
    if (m.empty && a.empty) {
      toast(`Niente da eliminare: non ci sono dati precedenti al ${cutoffTxt}.`);
      return;
    }
    if (!confirm(`Verranno eliminate ${m.size} partite e ${a.size} disponibilità precedenti al ${cutoffTxt}.\n\nPrima viene scaricato un file di backup. Continuare?`)) return;

    // 1) backup
    const backup = {
      exportedAt: new Date().toISOString(),
      before: cutoff,
      matches: m.docs.map((d) => ({ id: d.id, ...d.data() })),
      availability: a.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `backup-padel-prima-del-${cutoff}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    // 2) cancellazione a blocchi (limite Firestore: 500 operazioni per batch)
    const refs = [...m.docs, ...a.docs].map((d) => d.ref);
    for (let i = 0; i < refs.length; i += 400) {
      const b = writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => b.delete(r));
      await b.commit();
    }
    toast(`Eliminate ${m.size} partite e ${a.size} disponibilità precedenti al ${cutoffTxt}.`, 7000);
  });
});
