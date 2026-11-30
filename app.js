import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, collection, doc, addDoc, getDocs, deleteDoc, updateDoc, query, where,
  onSnapshot, writeBatch, arrayUnion, arrayRemove, serverTimestamp, setDoc, runTransaction,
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
  M: { label: "Maschile",  adj: "maschile",  need: { M: 4, F: 0 } },
  X: { label: "Misto",     adj: "mista",     need: { M: 2, F: 2 } },
  F: { label: "Femminile", adj: "femminile", need: { M: 0, F: 4 } },
};
const DAY_NAMES = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
const LEVEL_RANGE = 1; // intervallo proposto dal pulsante "Filtra livello" (media partita ±1)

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

// Icona Material Symbols (il nome è la "ligatura", es. "edit", "close")
function icon(name, cls = "") {
  const i = el("span", `material-symbols-outlined${cls ? " " + cls : ""}`, name);
  i.setAttribute("aria-hidden", "true");
  return i;
}
// Pulsante con sola icona
function iconBtn(name, title, onClick, cls = "") {
  const b = el("button", `icon-btn${cls ? " " + cls : ""}`);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.append(icon(name));
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
  return b;
}

// Snackbar: è un popover, così resta visibile anche sopra le finestre aperte
let toastTimer;
function toast(msg, ms = 4000) {
  const t = $("toast");
  t.textContent = msg;
  try { if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch { t.hidden = false; }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { try { t.hidePopover(); } catch { t.hidden = true; } }, ms);
}

/* ------------------------------------------------------------------ *
 *  Menu a comparsa (stile Material): un solo menu aperto alla volta
 * ------------------------------------------------------------------ */
function openMenu(anchor, items) {
  const menu = $("menu");
  // con una finestra modale aperta il menu deve stare dentro di lei, altrimenti non è cliccabile
  const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
  if (menu.parentElement !== host) host.append(menu);
  menu.replaceChildren(...items.map(({ icon: ic, label, onClick }) => {
    const b = el("button", "menu-item");
    b.type = "button";
    b.append(icon(ic), el("span", "", label));
    b.addEventListener("click", (e) => { e.stopPropagation(); menu.hidePopover(); onClick(); });
    return b;
  }));
  menu.showPopover();
  // posizione: sotto il pulsante, allineato a destra, senza uscire dallo schermo
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
  const top = r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4;
  Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
}
addEventListener("scroll", () => { try { $("menu").hidePopover(); } catch { /* chiuso */ } }, true);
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
  focusDay: null,              // data del giorno aperto in vista espansa
  search: "",
  filterDay: "",               // "" oppure indice 0–5 (lun–sab)
  filterMin: "",
  filterMax: "",
  pairs: {},                   // "idA_idB" -> {n, sum}: voti di equilibrio delle partite giocate insieme
  todos: [],                   // [{id, text, done}]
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
let unsubMisc = [];
const onErr = (err) => { console.error(err); toast("Errore di lettura dati: " + explain(err), 9000); };

onAuthStateChanged(auth, (user) => {
  $("login").hidden = !!user;
  $("app").hidden = !user;
  if (user) {
    $("user-email").textContent = user.email;
    subscribePlayers();
    subscribeNotes();
    subscribeMisc();
    subscribeWeek();
  } else {
    unsubMisc.forEach((f) => f());
    unsubMisc = [];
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

// Documenti della collezione "notes" usati come archivio condiviso (le regole lo permettono già)
const pairsRef = doc(db, "notes", "pairs");
const todoRef = doc(db, "notes", "todo");

function subscribeMisc() {
  unsubMisc.forEach((f) => f());
  unsubMisc = [
    onSnapshot(pairsRef, (snap) => {
      state.pairs = snap.exists() ? (snap.data().pairs || {}) : {};
      render();
    }, onErr),
    onSnapshot(todoRef, (snap) => {
      state.todos = snap.exists() ? (snap.data().items || []) : [];
      renderTodos();
    }, onErr),
  ];
}

function changeWeek(delta) {
  state.weekStart = delta === 0 ? weekStartOf(new Date()) : addDays(state.weekStart, delta * 7);
  state.selectedMatchId = null;
  if (dayDialog.open) dayDialog.close();
  subscribeWeek();
}
$("prev-week").addEventListener("click", () => changeWeek(-1));
$("next-week").addEventListener("click", () => changeWeek(1));
$("today-week").addEventListener("click", () => changeWeek(0));
$("player-search").addEventListener("input", (e) => { state.search = e.target.value.trim().toLowerCase(); renderPlayers(); });

// Filtri dell'elenco giocatori: giorno e livello
DAY_NAMES.forEach((n, i) => $("filter-day").append(new Option(n, String(i))));
for (let l = 0; l <= 7; l += 0.5) {
  $("filter-min").append(new Option(l.toFixed(1), String(l)));
  $("filter-max").append(new Option(l.toFixed(1), String(l)));
}
$("filter-day").addEventListener("change", (e) => { state.filterDay = e.target.value; renderPlayers(); });
$("filter-min").addEventListener("change", (e) => { state.filterMin = e.target.value; renderPlayers(); });
$("filter-max").addEventListener("change", (e) => { state.filterMax = e.target.value; renderPlayers(); });
$("filter-reset").addEventListener("click", () => {
  state.filterDay = state.filterMin = state.filterMax = "";
  $("filter-day").value = $("filter-min").value = $("filter-max").value = "";
  renderPlayers();
});

/* ------------------------------------------------------------------ *
 *  Vista espansa di un giorno: finestra grande quasi quanto la pagina.
 *  Il pannello giocatori viene spostato dentro la finestra (e rimesso
 *  al suo posto alla chiusura), così il drag & drop continua a funzionare.
 * ------------------------------------------------------------------ */
const dayDialog = $("day-dialog");
function openDay(date) {
  state.focusDay = date;
  $("day-panel-slot").append($("players-panel"));
  render();
  if (!dayDialog.open) dayDialog.showModal();
}
dayDialog.addEventListener("close", () => {
  state.focusDay = null;
  $("days").after($("players-panel"));
  render();
});
// clic sullo sfondo scuro = chiudi
dayDialog.addEventListener("click", (e) => { if (e.target === dayDialog) dayDialog.close(); });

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

const hasLevel = (p) => p.livello !== null && p.livello !== undefined && p.livello !== "";

// Livello medio dei giocatori già in partita (null se nessuno ha un livello)
function matchLevel(m) {
  const lv = m.players.map((id) => state.players.get(id)).filter((p) => p && hasLevel(p)).map((p) => Number(p.livello));
  return lv.length ? lv.reduce((s, x) => s + x, 0) / lv.length : null;
}

// Il giocatore gioca di solito in quel giorno (0 = lun) o è segnato disponibile in quella data?
function playsOnDay(p, i) {
  if ((p.giorni || []).includes(i)) return true;
  const a = getAvail(weekDates()[i], p.id);
  return !!a && a.status === "available";
}

/* ------------------------------------------------------------------ *
 *  Affinità: voti di equilibrio (1–5) delle partite già giocate.
 *  Per ogni coppia si tiene somma e numero dei voti in notes/pairs,
 *  così lo storico resta anche dopo la Pulizia delle partite vecchie.
 * ------------------------------------------------------------------ */
const pairKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

// > 0: in passato ha giocato partite ben riuscite con questi giocatori; < 0: il contrario
function affinity(pid, others) {
  let score = 0;
  for (const o of others) {
    if (o === pid) continue;
    const s = state.pairs[pairKey(pid, o)];
    if (s && s.n > 0) score += (s.sum - 3 * s.n) / (s.n + 1); // 3 = voto neutro; pochi voti pesano meno
  }
  return score;
}

function applyPairs(pairs, ids, rating, sign) {
  if (!rating) return;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const k = pairKey(ids[i], ids[j]);
      const s = pairs[k] || { n: 0, sum: 0 };
      s.n += sign;
      s.sum += sign * rating;
      if (s.n <= 0) delete pairs[k]; else pairs[k] = s;
    }
  }
}

// Cliccare la stella già selezionata toglie il voto
async function rateMatch(m, r) {
  const ok = await run(() => runTransaction(db, async (tx) => {
    const ms = await tx.get(matchRef(m.id));
    const ps = await tx.get(pairsRef);
    if (!ms.exists()) return;
    const cur = ms.data();
    const oldR = cur.rating || null;
    const newR = oldR === r ? null : r;
    const ids = [...(cur.players || [])];
    const pairs = ps.exists() ? (ps.data().pairs || {}) : {};
    applyPairs(pairs, cur.ratedPlayers || [], oldR, -1); // toglie il voto precedente
    applyPairs(pairs, ids, newR, +1);
    tx.set(pairsRef, { pairs, updatedAt: serverTimestamp() });
    tx.update(matchRef(m.id), { rating: newR, ratedPlayers: newR ? ids : [] });
  }));
  if (ok) toast("Voto salvato");
}

/* ------------------------------------------------------------------ *
 *  WhatsApp
 * ------------------------------------------------------------------ */
// Numero in formato internazionale senza "+" (wa.me lo richiede così). Senza prefisso si assume l'Italia.
function waNumber(tel) {
  const raw = String(tel || "").trim();
  let d = raw.replace(/\D/g, "");
  if (!d) return "";
  if (raw.startsWith("+")) return d;
  if (d.startsWith("00")) return d.slice(2);
  return d.length <= 10 ? "39" + d : d;
}
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function inviteText(p, m) {
  return `Ciao ${p.nome}! Ci sei ${fmtLong.format(parse(m.date))} alle ${m.time} per una partita ${TYPES[m.type].adj}?`;
}

function waLink(p, m) {
  const n = waNumber(p.telefono);
  return `https://wa.me/${n}` + (m ? `?text=${encodeURIComponent(inviteText(p, m))}` : "");
}

// Messaggio da incollare nei gruppi (*grassetto* e _corsivo_ sono la formattazione di WhatsApp)
function matchText(m) {
  const t = TYPES[m.type] || TYPES.X;
  const found = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const pool = { M: found.filter((p) => p.sesso === "M"), F: found.filter((p) => p.sesso === "F") };
  const order = [...Array(t.need.M).fill("M"), ...Array(t.need.F).fill("F")];
  // un rigo per posto: i posti liberi restano "🎾" vuoti
  const rows = order.map((sx) => {
    const p = pool[sx].shift();
    return p ? `🎾 ${p.nome} ${p.cognome}` : "🎾";
  });
  const free = Math.max(0, 4 - m.players.length);
  const lines = [
    free ? "🟢 *PARTITA APERTA* 🟢" : "🔴 *PARTITA CHIUSA* 🔴",
    `📅 ${capFirst(fmtLong.format(parse(m.date)))}`,
    `🕙 Ore ${m.time}`,
    `👥 Partita ${t.adj}`,
  ];
  const lv = matchLevel(m);
  if (lv !== null) lines.push(`📊 Livello ~${lv.toFixed(1)}`);
  lines.push("", ...rows);
  if (free) lines.push("", `👉 Cerchiamo ancora ${free} giocator${free === 1 ? "e" : "i"}!`);
  return lines.join("\n");
}

async function copyMatch(m) {
  try {
    await navigator.clipboard.writeText(matchText(m));
    toast("Messaggio copiato: incollalo nel gruppo WhatsApp");
  } catch (err) {
    console.error(err);
    toast("Copia non riuscita: il browser non ha dato il permesso agli appunti");
  }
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
  if (opts.onRemove) c.append(iconBtn("close", opts.removeTitle || "Rimuovi", opts.onRemove, "sm"));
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
  $("days").replaceChildren(...dates.map((date) => dayColumn(date)));
  if (state.focusDay) $("day-view").replaceChildren(dayColumn(state.focusDay, true));
}

// ex = vista espansa del singolo giorno (tutto aperto di default, chiavi separate)
function dayColumn(date, ex = false) {
  const d = parse(date);
  const key = `day:${date}`;
  const col = el("div", "day" + (date === todayStr ? " today" : "") + (ex ? " expanded" : ""));
  if (!ex) col.classList.toggle("collapsed", !isOpen(key, true));

  const matches = state.matches.filter((m) => m.date === date).sort((a, b) => a.time.localeCompare(b.time));

  const head = el("div", "day-head" + (ex ? "" : " col-head"));
  const title = el("div", "day-title");
  const name = el("span", "day-name");
  name.append(el("strong", "", ex ? capFirst(fmtLong.format(d)) : fmtWeekday.format(d)));
  if (!ex) name.append(el("span", "dm", fmtDayMonth.format(d)));
  if (!ex) {
    name.title = "Apri la vista del giorno";
    name.addEventListener("click", (e) => { e.stopPropagation(); openDay(date); });
  }
  title.append(...(ex ? [] : [el("span", "chev")]), name);
  if (matches.length) title.append(el("span", "day-count", `${matches.length} partit${matches.length === 1 ? "a" : "e"}`));

  const btns = el("div", "btns");
  if (!ex && matches.length > 1) {
    btns.append(iconBtn("unfold_more", "Apri/chiudi tutte le partite del giorno", () => {
      const anyOpen = matches.some((m) => isOpen(`match:${m.id}`, false));
      matches.forEach((m) => openState.set(`match:${m.id}`, !anyOpen));
      if (!anyOpen) openState.set(key, true);
      saveOpen();
      render();
    }));
  }
  if (!ex) btns.append(iconBtn("open_in_full", "Apri la vista del giorno", () => openDay(date)));
  const add = el("button", "tonal");
  add.type = "button";
  add.append(icon("add"), el("span", "", "Partita"));
  add.addEventListener("click", (e) => { e.stopPropagation(); openMatchDialog(date); });
  btns.append(add);
  if (ex) btns.append(iconBtn("close", "Chiudi (Esc)", () => dayDialog.close()));
  head.append(title, btns);
  if (!ex) head.addEventListener("click", () => toggleOpen(col, key, true));

  const body = el("div", "day-body" + (ex ? "" : " col-body"));
  const box = el("div", "matches");
  if (!matches.length) box.append(el("div", "empty", "Nessuna partita"));
  matches.forEach((m) => box.append(matchCard(m, ex)));
  const zones = el("div", "zones");
  zones.append(
    zone(date, "available", "Disponibili", ex),
    zone(date, "unavailable", "Indisponibili", ex));
  body.append(box, zones);

  col.append(head, body);
  return col;
}

function ratingBox(m) {
  const box = el("div", "rating");
  box.append(el("span", "rating-label", "Equilibrio"));
  for (let i = 1; i <= 5; i++) {
    box.append(iconBtn("star", m.rating === i ? "Togli il voto" : `${i} su 5`, () => rateMatch(m, i),
      "star" + (m.rating && i <= m.rating ? " on" : "")));
  }
  box.addEventListener("click", (e) => e.stopPropagation());
  return box;
}

function matchCard(m, ex = false) {
  const t = TYPES[m.type] || TYPES.X;
  const key = `${ex ? "x" : ""}match:${m.id}`;
  const def = ex;
  const full = m.players.length >= 4;
  const card = el("div", `match ${full ? "full" : "open"}${m.id === state.selectedMatchId ? " selected" : ""}`);
  card.classList.toggle("collapsed", !isOpen(key, def));

  // intestazione sempre visibile: orario, tipo, posti occupati, contattati
  const head = el("div", "match-head col-head");
  const badge = (cls, ic, text, title) => {
    const b = el("span", `badge ${cls}`);
    b.title = title;
    if (ic) b.append(icon(ic));
    b.append(document.createTextNode(text));
    return b;
  };
  const more = iconBtn("more_vert", "Altre azioni", () => openMenu(more, [
    { icon: "edit", label: "Modifica partita", onClick: () => openMatchDialog(m.date, m) },
    { icon: "content_copy", label: "Copia per WhatsApp", onClick: () => copyMatch(m) },
  ]), "more");
  head.append(el("span", "chev"), el("span", "match-time", m.time), badge(`type-${m.type}`, "", t.label, "Tipo di partita"),
    badge("cnt", "group", `${m.players.length}/4`, "Giocatori in partita"));
  if (m.contacted.length) head.append(badge("ct", "call", String(m.contacted.length), "Contattati"));
  if (m.rating) head.append(badge("rt", "star", String(m.rating), "Voto di equilibrio"));
  head.append(more);
  head.addEventListener("click", () => toggleOpen(card, key, def));

  // corpo: slot dei giocatori e lista dei contattati
  const body = el("div", "match-body col-body");
  body.append(el("div", "match-status", full ? "Completa" : `In organizzazione · ${m.players.length}/4`));
  // il voto si dà a partita giocata (oggi o prima) e con almeno 2 giocatori
  if (m.date <= todayStr && m.players.length >= 2) body.append(ratingBox(m));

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
  body.append(slots, contactedBox(m, ex));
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

function contactedBox(m, ex = false) {
  const key = `${ex ? "x" : ""}contacted:${m.id}`;
  const def = ex;
  const box = el("div", "contacted");
  box.classList.toggle("collapsed", !isOpen(key, def));

  const items = m.contacted.map((id) => state.players.get(id)).filter(Boolean).sort(byName);
  const head = el("div", "contacted-head col-head");
  head.append(el("span", "chev"), document.createTextNode(`Contattati (${items.length})`));
  head.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(box, key, def); });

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

function zone(date, status, label, ex = false) {
  const key = `${ex ? "x" : ""}zone:${date}:${status}`;
  const def = ex;
  const z = el("div", `zone ${status}`);
  z.classList.toggle("collapsed", !isOpen(key, def));
  const items = dayPlayersByStatus(date, status);

  const head = el("div", "zone-head col-head");
  head.append(el("span", "chev"), document.createTextNode(`${label} (${items.length})`));
  head.addEventListener("click", () => toggleOpen(z, key, def));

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
  // partita selezionata: compatibili per sesso/orario/disponibilità.
  // Il livello NON filtra in automatico: si usano i filtri manuali (il banner propone media ±1).
  const lv = sel ? matchLevel(sel) : null;
  if (sel) arr = arr.filter((p) => eligibleFor(sel, p));
  // filtri manuali
  if (state.filterDay !== "") arr = arr.filter((p) => playsOnDay(p, Number(state.filterDay)));
  if (state.filterMin !== "") arr = arr.filter((p) => hasLevel(p) && Number(p.livello) >= Number(state.filterMin));
  if (state.filterMax !== "") arr = arr.filter((p) => hasLevel(p) && Number(p.livello) <= Number(state.filterMax));
  if (state.search) arr = arr.filter((p) => `${p.nome} ${p.cognome}`.toLowerCase().includes(state.search));
  $("filter-reset").hidden = state.filterDay === "" && state.filterMin === "" && state.filterMax === "";

  // consigli: affinità con chi è già in partita (dai voti di equilibrio)
  const aff = new Map();
  if (sel && sel.players.length) arr.forEach((p) => aff.set(p.id, affinity(p.id, sel.players)));
  arr.sort((a, b) => {
    if (sel) {
      const fa = aff.get(a.id) || 0, fb = aff.get(b.id) || 0;
      if (fa !== fb) return fb - fa; // prima i più affini
      const ra = getAvail(sel.date, a.id) ? 0 : 1, rb = getAvail(sel.date, b.id) ? 0 : 1;
      if (ra !== rb) return ra - rb; // poi chi ha già risposto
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
    if (lv !== null) txt.append(el("br"), el("span", "muted", `Livello medio della partita: ${lv.toFixed(1)}`));
    const btns = el("div", "banner-btns");
    const btn = el("button", "ghost", "Mostra tutti");
    btn.addEventListener("click", () => { state.selectedMatchId = null; render(); });
    btns.append(btn);
    if (lv !== null) {
      // propone media ±1 (arrotondata ai mezzi punti) impostando i filtri manuali
      const lo = Math.max(0, Math.floor((lv - LEVEL_RANGE) * 2) / 2);
      const hi = Math.min(7, Math.ceil((lv + LEVEL_RANGE) * 2) / 2);
      const f = el("button", "ghost", `Filtra livello ${lo.toFixed(1)}–${hi.toFixed(1)}`);
      f.title = "Imposta i filtri di livello a media partita ±1";
      f.addEventListener("click", () => {
        state.filterMin = $("filter-min").value = String(lo);
        state.filterMax = $("filter-max").value = String(hi);
        renderPlayers();
      });
      btns.append(f);
    }
    banner.append(txt, btns);
  } else {
    banner.hidden = true;
  }
  $("players-count").textContent = sel ? `(${arr.length}/${total})` : `(${total})`;

  const load = new Map();
  state.matches.forEach((m) => m.players.forEach((id) => load.set(id, (load.get(id) || 0) + 1)));

  const cards = arr.map((p) => playerCard(p, sel, load.get(p.id) || 0, aff.get(p.id) || 0));
  if (!cards.length) {
    cards.push(el("div", "empty", total ? "Nessun giocatore corrisponde" : "Nessun giocatore: aggiungine uno con “+ Giocatore”"));
  }
  const top = list.scrollTop;
  list.replaceChildren(...cards);
  list.scrollTop = top;
}

const AFFINITY_SHOW = 0.3; // soglia per mostrare "consigliato" / "poco affine"

function waButton(p, sel) {
  const a = el("a", "wa");
  a.href = waLink(p, sel);
  a.target = "_blank";
  a.rel = "noopener";
  a.draggable = false;
  a.title = sel ? "Scrivi su WhatsApp (invito alla partita selezionata)" : "Scrivi su WhatsApp";
  // logo WhatsApp (tracciato da Simple Icons, licenza CC0)
  a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>';
  a.addEventListener("click", (e) => {
    e.stopPropagation();
    // con una partita selezionata il giocatore finisce tra i contattati
    if (sel && checkContact(p.id, sel).ok) {
      run(() => updateDoc(matchRef(sel.id), { contacted: arrayUnion(p.id) }));
    }
  });
  return a;
}

function playerCard(p, sel, nMatches, aff = 0) {
  const c = el("div", `pcard sex-${p.sesso}`);
  c.draggable = true;
  const top = el("div", "pcard-top");
  top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`));
  if (aff >= AFFINITY_SHOW) top.append(Object.assign(icon("thumb_up", "aff good"), { title: "Consigliato: ha giocato partite equilibrate con chi è già in partita" }));
  else if (aff <= -AFFINITY_SHOW) top.append(Object.assign(icon("thumb_down", "aff bad"), { title: "Poco affine: partite sbilanciate con chi è già in partita" }));
  if (waNumber(p.telefono)) top.append(waButton(p, sel));
  top.append(el("span", "chip-level", fmtLevel(p.livello)));
  const meta = el("div", "pcard-meta");
  meta.append(el("span", "", p.sesso === "M" ? "♂ Uomo" : "♀ Donna"));
  if (p.giorni && p.giorni.length) {
    meta.append(el("span", "", [...p.giorni].sort().map((i) => DAY_NAMES[i]).join(" ")));
  }
  if (sel) {
    const a = getAvail(sel.date, p.id);
    meta.append(el("span", a ? `st-${a.status}` : "", availLabel(a)));
    if (sel.contacted.includes(p.id)) { const s = el("span", "st-contacted"); s.append(icon("call"), document.createTextNode("contattato")); meta.append(s); }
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
    f.elements.telefono.value = p.telefono || "";
    f.elements.note.value = p.note || "";
  }
  f.querySelectorAll('input[name="giorni"]').forEach((cb) => { cb.checked = !!p && (p.giorni || []).includes(Number(cb.value)); });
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
    telefono: fd.get("telefono").trim(),
    giorni: fd.getAll("giorni").map(Number),
    note: fd.get("note").trim(),
  };
  if (data.telefono && !waNumber(data.telefono)) { toast("Numero di telefono non valido"); return; }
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

/* ------------------------------------------------------------------ *
 *  TODO list condivisa (documento notes/todo)
 * ------------------------------------------------------------------ */
// Ogni modifica rilegge la lista dentro una transazione, così due persone non si sovrascrivono
async function editTodos(fn) {
  await run(() => runTransaction(db, async (tx) => {
    const s = await tx.get(todoRef);
    const items = s.exists() ? (s.data().items || []) : [];
    tx.set(todoRef, { items: fn(items), updatedAt: serverTimestamp(), updatedBy: auth.currentUser.email });
  }));
}

function renderTodos() {
  const items = [...state.todos].sort((a, b) => Number(a.done) - Number(b.done));
  const open = items.filter((t) => !t.done).length;
  $("todo-count").textContent = items.length ? `(${open})` : "";
  $("todo-clear").hidden = !items.some((t) => t.done);
  const rows = items.map((t) => {
    const li = el("li", t.done ? "done" : "");
    const cb = Object.assign(el("input"), { type: "checkbox", checked: !!t.done, title: "Fatto" });
    cb.addEventListener("change", () => editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: cb.checked } : x))));
    const x = iconBtn("close", "Elimina", () => editTodos((xs) => xs.filter((y) => y.id !== t.id)), "sm");
    li.append(cb, el("span", "todo-text", t.text), x);
    return li;
  });
  $("todo-list").replaceChildren(...(rows.length ? rows : [el("li", "empty", "Niente da fare 🎉")]));
}

$("todo-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("todo-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await editTodos((xs) => [...xs, { id, text, done: false }]);
});
$("todo-clear").addEventListener("click", () => editTodos((xs) => xs.filter((t) => !t.done)));
