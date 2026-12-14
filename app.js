import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, collection, doc, addDoc, getDocs, getDoc, deleteDoc, updateDoc, query, where,
  onSnapshot, writeBatch, arrayUnion, arrayRemove, serverTimestamp, setDoc, runTransaction, deleteField,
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
  M: { label: "Maschile",  short: "Masch.", adj: "maschile",  need: { M: 4, F: 0 } },
  X: { label: "Misto",     short: "Misto",  adj: "mista",     need: { M: 2, F: 2 } },
  F: { label: "Femminile", short: "Femm.",  adj: "femminile", need: { M: 0, F: 4 } },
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
  // il manubrio degli allenamenti: l'icona "exercise" è in diagonale, si mette in orizzontale e piena
  const i = el("span", `material-symbols-outlined${cls ? " " + cls : ""}${name === "exercise" ? " ic-dumbbell" : ""}`, name);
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
// action (facoltativa): {label, onClick(button)} → pulsante sulla destra della snackbar
let toastTimer;
const UNDO_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd+Z" : "Ctrl+Z";
let undoAction = null; // annullamento offerto dalla snackbar visibile (vedi undoToast)
function toast(msg, ms = 4000, action = null) {
  undoAction = null;
  const t = $("toast");
  t.replaceChildren(el("span", "toast-msg", msg));
  if (action) {
    const b = el("button", "toast-action", action.label);
    b.type = "button";
    b.addEventListener("click", () => action.onClick(b));
    t.append(b);
  }
  try { if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch { t.hidden = false; }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
  // lettori di schermo: il messaggio passa anche da una regione "live" sempre presente
  const live = $("sr-live");
  live.textContent = "";
  setTimeout(() => { live.textContent = action ? `${msg}. ${action.label}: ${UNDO_KEY}` : msg; }, 60);
}
function hideToast() {
  clearTimeout(toastTimer);
  undoAction = null;
  const t = $("toast");
  try { t.hidePopover(); } catch { t.hidden = true; }
}

// Telefono: l'avviso in basso si nasconde trascinandolo verso il basso (un tocco su "Annulla" resta un tocco)
(() => {
  const t = $("toast");
  let g = null;
  const setY = (dy, anim) => {
    t.style.transition = anim ? "translate .18s ease-out, opacity .18s ease-out" : "none";
    t.style.translate = dy ? `0 ${dy}px` : ""; // "translate" si somma al transform del CSS (al PC è centrato con translateX)
    t.style.opacity = dy ? String(Math.max(0, 1 - dy / 120)) : "";
  };
  t.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) { g = null; return; }
    g = { y0: e.touches[0].clientY, x0: e.touches[0].clientX, t0: e.timeStamp, dy: 0, drag: false };
    clearTimeout(toastTimer); // mentre lo si tocca non sparisce da solo
  }, { passive: true });
  t.addEventListener("touchmove", (e) => {
    if (!g) return;
    const dy = e.touches[0].clientY - g.y0, dx = e.touches[0].clientX - g.x0;
    if (!g.drag) {
      if (dy < 6 || Math.abs(dx) > dy) return;
      g.drag = true;
      g.y0 += dy;
    }
    e.preventDefault();
    g.dy = Math.max(0, e.touches[0].clientY - g.y0);
    setY(g.dy, false);
  }, { passive: false });
  const end = (e) => {
    if (!g) return;
    const { drag, dy, t0 } = g;
    g = null;
    if (!drag) { toastTimer = setTimeout(hideToast, 2500); return; } // solo un tocco: riparte il conto alla rovescia
    const fast = dy / Math.max(1, e.timeStamp - t0) > 0.5;
    if (dy > 40 || (fast && dy > 15)) {
      setY(160, true);
      setTimeout(() => { hideToast(); setY(0, false); }, 180);
    } else {
      setY(0, true);
      toastTimer = setTimeout(hideToast, 2500);
    }
  };
  t.addEventListener("touchend", end);
  t.addEventListener("touchcancel", end);
})();

// Annulla: dopo una rimozione la snackbar offre di rimettere com'era (anche con Ctrl/Cmd+Z)
function undoToast(msg, restore) {
  const doUndo = async () => {
    if (undoAction !== doUndo) return;
    hideToast();
    let note = null; // restore può restituire un messaggio (es. ripristino parziale)
    if (await run(async () => { note = await restore(); })) toast(note || "Ripristinato", note ? 7000 : 2500);
  };
  toast(msg, 8000, { label: "Annulla", onClick: (b) => { b.disabled = true; doUndo(); } });
  undoAction = doUndo;
}
document.addEventListener("keydown", (e) => {
  if (!undoAction || e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
  if (e.target.closest("input, textarea, select, [contenteditable]")) return; // lì Ctrl+Z annulla la scrittura
  e.preventDefault();
  undoAction();
});

/* ------------------------------------------------------------------ *
 *  Menu a comparsa (stile Material): un solo menu aperto alla volta
 * ------------------------------------------------------------------ */
// opts: {cls: classe in più, align: "right" | "left", selected: indice da mostrare (menu che si scorre),
//        title: titolo (al telefono sempre; al PC solo con titlePc: true)}
// voci: {icon, label, onClick, danger, sep (riga sopra), checked (spunta alla scelta attiva), sub (riga piccola sotto)}
//       oppure {header: {name, email, initials, uid}} = testata non cliccabile (V52)
function openMenu(anchor, items, opts = {}) {
  const menu = $("menu");
  const sheet = isMobile(); // V52: al telefono il menu è un foglio dal basso, al PC resta ancorato al pulsante
  menu.className = "menu" + (opts.cls ? " " + opts.cls : "") + (sheet ? " sheet" : "");
  menu.setAttribute("role", "menu");
  menu.removeAttribute("aria-label");
  if (opts.title) menu.setAttribute("aria-label", opts.title);
  // con una finestra modale aperta il menu deve stare dentro di lei, altrimenti non è cliccabile
  const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
  if (menu.parentElement !== host) host.append(menu);
  const kids = [];
  if (sheet) kids.push(el("span", "menu-grip"));
  if (opts.title && (sheet || opts.titlePc)) kids.push(el("div", "menu-title", opts.title));
  // V52: la prima voce «pericolosa» sta in fondo e separata da una riga
  let seenDanger = false;
  items.forEach((it, idx) => {
    if (it.header) {
      const h = el("div", "menu-head");
      const av = el("span", "avatar", it.header.initials || "");
      if (it.header.uid && state.collab[it.header.uid] && Number.isInteger(state.collab[it.header.uid].color)) paint(av, it.header.uid);
      else { av.style.background = "var(--surface-3)"; av.style.color = "var(--on-surface-var)"; }
      const tx = el("span", "menu-head-tx");
      if (it.header.name) tx.append(el("strong", "", it.header.name));
      if (it.header.email) tx.append(el("span", "", it.header.email));
      h.append(av, tx);
      kids.push(h);
      return;
    }
    const { icon: ic, label, onClick, danger, checked, sub } = it;
    const sep = it.sep || (danger && !seenDanger && idx > 0 && !items[idx - 1].danger);
    if (danger) seenDanger = true;
    if (sep && kids.length && !kids[kids.length - 1].classList.contains("menu-head") && !kids[kids.length - 1].classList.contains("menu-title") && !kids[kids.length - 1].classList.contains("menu-grip")) kids.push(el("div", "menu-sep")); // V52: riga di separazione (un elemento a parte: il pulsante ritaglia i suoi pseudo-elementi)
    const b = el("button", "menu-item" + (danger ? " danger" : "") + (checked ? " checked" : "") + (ic ? "" : " no-ic")); // V25: sep = riga di separazione sopra la voce
    b.type = "button";
    b.setAttribute("role", checked !== undefined ? "menuitemradio" : "menuitem");
    if (checked !== undefined) b.setAttribute("aria-checked", String(!!checked));
    const lab = el("span", "menu-lab", label);
    if (sub) lab.append(el("small", "", sub));
    b.append(...(ic ? [icon(ic)] : []), lab);
    if (checked) b.append(icon("check", "menu-check"));
    b.addEventListener("click", (e) => { e.stopPropagation(); menu.hidePopover(); onClick(); });
    kids.push(b);
  });
  menu.replaceChildren(...kids);
  menu.style.transform = "";
  const r = anchor.getBoundingClientRect();
  if (sheet) {
    // V52: foglio a tutta larghezza in basso (posizione e misure dal CSS)
    ["left", "top", "width"].forEach((k) => menu.style.removeProperty(k));
    menu.showPopover();
  } else {
    // larghezza esplicita: come il campo per gli elenchi a scelta, altrimenti quanto il contenuto
    menu.style.width = opts.align === "left" ? `${Math.max(r.width, 120)}px` : "max-content";
    menu.showPopover();
    // posizione: sotto il pulsante, senza uscire dallo schermo
    const w = menu.offsetWidth, h = menu.offsetHeight;
    const x = opts.align === "left" ? r.left : r.right - w;
    const left = Math.max(8, Math.min(x, innerWidth - w - 8));
    const top = r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4;
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
  }
  if (opts.selected >= 0) {
    const sel = menu.querySelectorAll(".menu-item")[opts.selected];
    if (sel) { menu.scrollTop = sel.offsetTop - (menu.clientHeight - sel.offsetHeight) / 2; if (!sheet) sel.focus(); }
  }
}
// lo scorrimento della pagina chiude il menu (ma non quello dentro il menu stesso)
addEventListener("scroll", (e) => {
  const menu = $("menu");
  if (e.target instanceof Node && menu.contains(e.target)) return;
  try { menu.hidePopover(); } catch { /* chiuso */ }
}, true);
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
// SIDEBAR v12: stato delle schede in colonna (statistiche, scheda aperta, scorrimento da ripristinare)
let csId = null, colEditing = false, colScroll = 0, colHold = false;
let showAllSel = null; // V45: la partita su cui è stato premuto «Mostra tutti»
const state = {
  showAllForMatch: false,      // V45: «Mostra tutti» nella colonna Giocatori: i non compatibili in fondo, la partita resta selezionata
  players: new Map(),          // id -> {id, nome, cognome, sesso, livello, note}
  matches: [],                 // [{id, date, time, type, players:[ids], contacted:[ids]}]  (settimana visibile)
  avail: new Map(),            // "date_playerId" -> {date, playerId, status, from, to}
  upcomingAvail: new Map(),    // come avail, da oggi in poi (per le partite delle altre settimane)
  weekStart: weekStartOf(new Date()),
  selectedMatchId: null,
  pendingSelectId: null,       // partita appena creata, da selezionare quando arriva da Firestore
  pendingNoteId: null,         // partita di cui aprire la nota appena arriva (da una notifica)
  focusDay: null,              // data del giorno aperto in vista espansa
  panelDay: null,              // PC: giorno di cui il pannello mostra disponibili e indisponibili
  mobileDay: null,             // smartphone: giorno mostrato
  tab: "week",                 // smartphone: sezione aperta (week | players | notes | todo | open)
  search: "",
  filterDay: "",               // "" oppure indice 0–5 (lun–sab)
  filterMin: "",
  filterMax: "",
  filterSex: "",               // "" | "M" | "F"
  filterSide: "",              // "" | "S" | "D" (chi gioca da entrambi i lati va bene per tutti e due)
  freeDate: "",                // PLAYERS v7: "" | "YYYY-MM-DD" = solo chi è libero quel giorno
  filterIdle: "",              // "" | giorni minimi dall'ultima partita (14, 28)
  filterSit: "",               // V39: "" | "ok" (nessuna situazione attiva oggi) | "away" (fuori sede, assenti, infortunati)
  filterLunch: "",             // V37b: "" | "1" = solo chi è libero a pranzo (13–15)
  sortKey: "name", sortDir: "asc", // V51: criterio (name | level | games | last) e direzione (asc | desc)
  sortBy: "",                  // V51: derivato da sortKey/sortDir: "" = nome A–Z, altrimenti "<criterio>-<direzione>" (name-desc, level-desc, level-asc, games-desc, games-asc, last-desc, last-asc)
  pairs: {},                   // "idA_idB" -> {n, sum}: voti di equilibrio delle partite giocate insieme
  partners: {},                // "idA_idB" -> {g, rn, rsum, w1}: la coppia ha giocato insieme (w1 = vittorie)
  levels: {},                  // idGiocatore -> {lv, n, w, s, up, skip}: indizi dai risultati per rivedere il livello
  history: {},                 // notes/history: {players: {id: storico riassunto}, snooze: {id: data}} (partite già tolte dalla Pulizia)
  past: [],                    // partite giocate ancora presenti (prima di oggi), per lo storico recente
  contactedOpen: new Map(),    // tabellone PC: id partita -> lista dei contattati aperta/chiusa a mano
  availOpen: new Map(),        // tabellone PC: "data|available" / "data|unavailable" -> aperto/chiuso a mano
  upcoming: [],                // partite da oggi in poi, anche delle settimane dopo (per "Partite da completare")
  liveHist: {},                // storico calcolato da state.past
  matchups: {},                // "coppia1~coppia2" -> {g, rn, rsum, w1, w2}: coppie che si sono affrontate
  todos: [],                   // [{id, text, done, assignees:[uid]}]
  collab: {},                  // uid -> {email, name, phone}: collaboratori che usano il planner
  todoFilter: "all",           // "all" | "mine"
  notifs: [],                  // notifiche dell'utente collegato [{id, kind, from, text, todoId, at, read}]
  board: { items: {}, migrated: false }, // V44: notes/board, la bacheca di bigliettini
  loaded: {},                  // {notes, todos, collab, notifs}: dati già arrivati da Firestore
  dragging: null,              // {pid, from:{kind:'panel'|'avail'|'match'|'contacted', ...}}
  squads: {},                  // notes/teams: id -> {name, color, members:[ids]} (squadre degli allenamenti)
  pt: { coaches: {}, sync: null, aliases: {}, ignored: {} }, // notes/playtomic: allenatori delle lezioni e ultima importazione
  filterSquad: "",             // elenco giocatori: solo i componenti di questa squadra
  weekTr: [],                  // allenamenti della settimana mostrata (documenti "matches" con kind: "training")
  upTr: [],                    // allenamenti da oggi in poi
  pastTr: [],                  // allenamenti passati ancora nel database
  trainLive: {},               // conteggio allenamenti per giocatore da state.pastTr
};
let pendingRender = false;
// V40: ospiti = nomi scritti a mano che occupano un posto senza essere giocatori (m.guests); m.players resta solo di id veri
function guestsOf(m) { return ((m && m.guests) || []).filter(Boolean); }
function seats(m) { return m.players.length + guestsOf(m).length; }
function freeSeats(m) { return Math.max(0, 4 - seats(m)); }
const todayStr = fmt(new Date());
const weekDates = () => Array.from({ length: WEEK_DAYS }, (_, i) => fmt(addDays(state.weekStart, i)));
const rawAvail = (date, pid) => state.avail.get(`${date}_${pid}`) || state.upcomingAvail.get(`${date}_${pid}`);
// chi si allena quel giorno è indisponibile per le partite (vale più di una disponibilità scritta)
const getAvail = (date, pid) => {
  const t = trainingOf(date, pid);
  return t ? { date, playerId: pid, status: "unavailable", training: t } : rawAvail(date, pid);
};
// V27: «ha detto no» = è tra i contattati della partita e per quel giorno è segnato non disponibile (disponibilità scritta, non allenamento).
// Derivato: se torna disponibile, torna «in attesa». Nessun campo nuovo su Firestore.
const ctDeclined = (m, pid) => (m.contacted || []).includes(pid) && rawAvail(m.date, pid)?.status === "unavailable";
const ctPending = (m) => (m.contacted || []).filter((id) => !ctDeclined(m, id));
const ctNo = (m) => (m.contacted || []).filter((id) => ctDeclined(m, id));
// «3 contattati · 1 no» / «0 in attesa · 2 no»
function ctLabel(m) {
  const n = ctPending(m).length, k = ctNo(m).length;
  if (!n && !k) return "0 contattati";
  return (n || !k ? `${n} contattat${n === 1 ? "o" : "i"}` : "0 in attesa") + (k ? ` · ${k} no` : "");
}
// V27: riga compatta in fondo all'elenco dei contattati: «✕ No: Greco S., Sala G.». I nomi si aprono (profilo) e si trascinano come i contattati
// (fuori dal pannello = tolto dai contattati); il pulsante rapido «Contattato» della colonna destra fa lo stesso.
function ctNoLine(m, cls = "") {
  const ps = ctNo(m).map((id) => state.players.get(id)).filter(Boolean).sort(byName);
  if (!ps.length) return null;
  const line = el("div", "ct-no" + (cls ? " " + cls : ""));
  line.title = `Hanno detto di no (non disponibili ${fmtDayOnly.format(parse(m.date))})`;
  line.append(icon("close", "ct-no-ic"), el("span", "ct-no-l", "No:"));
  const nm = el("span", "ct-no-names");
  ps.forEach((p, i) => {
    if (i) nm.append(", ");
    const n = el("span", "ct-no-n", shortName(p).trim());
    n.draggable = true;
    n.title = `${p.nome} ${p.cognome} ha detto no · doppio clic: profilo · trascinalo fuori per toglierlo dai contattati`;
    n.addEventListener("dragstart", (ev) => { ev.stopPropagation(); startDrag(ev, n, p.id, { kind: "contacted", matchId: m.id }); });
    n.addEventListener("dragend", endDrag);
    n.addEventListener("click", (e) => { e.stopPropagation(); if (e.detail > 1) openPlayerDialog(p.id); else if (csOpen()) csShow(p.id); });
    nm.append(n);
  });
  line.append(nm);
  return line;
}
// cerca prima nella settimana mostrata, poi tra le partite da oggi in poi (scheda "Aperte" al telefono)
const matchById = (id) => state.matches.find((m) => m.id === id) || state.upcoming.find((m) => m.id === id);
// tutte le partite caricate (settimana mostrata + da oggi in poi), senza doppioni
const allMatches = () => [...state.matches, ...state.upcoming.filter((u) => !state.matches.some((m) => m.id === u.id))];

/* ------------------------------------------------------------------ *
 *  Allenamenti e squadre: dati
 *  Gli allenamenti sono documenti della raccolta "matches" con kind: "training"
 *  ({date, time, end, squadId, slotId, players}); arrivano con le partite e si
 *  tengono a parte, così non entrano mai nei conti delle partite.
 *  Le squadre stanno in notes/teams: {teams: {id: {name, color, members}}}.
 * ------------------------------------------------------------------ */
const isTraining = (m) => !!m && m.kind === "training";
function splitTrainings(list) {
  const games = [], tr = [];
  list.forEach((x) => (isTraining(x) ? tr : games).push(x));
  return [games, tr];
}
function allTrainings() {
  const seen = new Set(), out = [];
  [...state.weekTr, ...state.upTr, ...state.pastTr].forEach((t) => { if (!seen.has(t.id)) { seen.add(t.id); out.push(t); } });
  return out;
}
let trainIndex = new Map(); // "data_idGiocatore" -> primo allenamento di quel giorno
function rebuildTrainIndex() {
  trainIndex = new Map();
  allTrainings().sort((a, b) => a.time.localeCompare(b.time)).forEach((t) => t.players.forEach((pid) => {
    const k = `${t.date}_${pid}`;
    if (!trainIndex.has(k)) trainIndex.set(k, t);
  }));
}
function trainingOf(date, pid) { return trainIndex.get(`${date}_${pid}`) || null; }
function trainingsOn(date) { return allTrainings().filter((t) => t.date === date).sort((a, b) => a.time.localeCompare(b.time)); }

// Squadre (degli allenamenti: da non confondere con le coppie A/B dentro una partita)
// prima gli 8 colori di sempre (quelli già scelti restano uguali), poi gli altri
const SQUAD_COLORS = ["#0090ff", "#8e4ec6", "#12a594", "#f76b15", "#d6409f", "#46a758", "#e2a336", "#e5484d", "#3e63dd", "#00a2c7", "#ad7f58", "#60646c", "#e93d82", "#8f1f4b", "#1d6f42", "#0b5f73", "#b45309", "#5b2a86", "#7a8c1f", "#1e3a8a"];
// Colori già presi da squadre e allenatori, con il nome di chi li usa: ogni colore è di uno solo
function takenColors(exceptId = "") {
  const m = new Map();
  squadList().forEach((sq) => { if (sq.id !== exceptId) m.set(sq.color, sq.name); });
  Object.entries(state.pt.coaches || {}).forEach(([id, c]) => { if (id !== exceptId && c.color) m.set(c.color, c.name || "Allenatore"); });
  return m;
}
function squadById(id) {
  const s = id && state.squads[id];
  return s ? { id, name: s.name || "Squadra", color: s.color || SQUAD_COLORS[0], members: s.members || [],
    slots: s.slots || [], skip: s.skip || [] } : null;
}
// Orari fissi delle squadre: {id, dow (0 = lunedì), time, end}. Nel planning diventano slot vuoti
// "fantasma" (non salvati); l'allenamento vero nasce quando si aggiunge il primo giocatore.
const DOW_NAMES = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
const dowOf = (date) => (parse(date).getDay() + 6) % 7;
const slotTaken = (sq, slot, date) => allTrainings().some((t) => t.date === date &&
  (t.slotId === slot.id || (t.squadId === sq.id && t.time === slot.time)));
function slotGhostsOn(date) {
  if (date < todayStr) return [];
  const dow = dowOf(date);
  return squadList().flatMap((sq) => sq.slots
    .filter((s) => s.dow === dow && !sq.skip.includes(`${date}|${s.id}`) && !slotTaken(sq, s, date))
    .map((s) => ({ ghost: true, id: `ghost:${sq.id}:${s.id}:${date}`, kind: "training", date, time: s.time, end: s.end || "",
      squadId: sq.id, slotId: s.id, players: [] })));
}
// lo slot fisso a cui corrisponde un giorno e un orario (per il messaggio incollato)
function slotFor(date, time, squadId = "") {
  if (!date) return null;
  const dow = dowOf(date);
  const hits = squadList().filter((sq) => !squadId || sq.id === squadId).flatMap((sq) => sq.slots
    .filter((s) => s.dow === dow && (!time || s.time === time)).map((s) => ({ sq, slot: s })));
  return hits.length === 1 ? hits[0] : null;
}
const squadList = () => Object.keys(state.squads).map(squadById).sort((a, b) => a.name.localeCompare(b.name, "it"));
function squadDot(id, cls = "") {
  const d = el("span", `squad-dot ${cls}`);
  const sq = squadById(id);
  if (sq) { d.style.setProperty("--squad", sq.color); d.title = sq.name; } else d.classList.add("none");
  return d;
}
async function editSquads(fn) {
  return run(() => runTransaction(db, async (tx) => {
    const s = await tx.get(squadsRef);
    const teams = s.exists() ? (s.data().teams || {}) : {};
    tx.set(squadsRef, { teams: fn(teams), updatedAt: serverTimestamp(), updatedBy: auth.currentUser.email });
  }));
}

// Statistiche degli allenamenti, a parte da quelle delle partite: {n, first, last, teams: {idSquadra: n}}
function addTrainHist(h, t) {
  (t.players || []).forEach((pid) => {
    const x = h[pid] || (h[pid] = { n: 0, first: t.date, last: t.date, teams: {} });
    x.n++;
    if (t.date > x.last) x.last = t.date;
    if (t.date < x.first) x.first = t.date;
    if (t.squadId) x.teams[t.squadId] = (x.teams[t.squadId] || 0) + 1;
  });
}
function mergeTrain(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const out = { n: a.n + b.n, first: a.first < b.first ? a.first : b.first, last: a.last > b.last ? a.last : b.last, teams: { ...(a.teams || {}) } };
  Object.entries(b.teams || {}).forEach(([k, v]) => { out.teams[k] = (out.teams[k] || 0) + v; });
  return out;
}
const trainHistory = (pid) => mergeTrain(((state.history || {}).training || {})[pid], state.trainLive[pid]);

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
  // per gli elenchi con persone si ricorda anche quante ce n'erano quando è stato chiuso a mano
  if (openSeen.has(key)) openState.set(`${key}#n`, openSeen.get(key));
  else openState.delete(`${key}#n`);
  saveOpen();
  node.classList.toggle("collapsed", !open);
  const b = node.querySelector(":scope > .col-head .chev-btn");
  if (b) b.setAttribute("aria-expanded", String(open));
  node.querySelector(":scope > .col-head .match-select[aria-expanded]")?.setAttribute("aria-expanded", String(open)); // V28
}
// Freccia apri/chiudi come vero pulsante: raggiungibile con Tab, annunciata come "espanso/compresso"
function chevBtn(node, key, def, label) {
  const b = el("button", "chev-btn");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.setAttribute("aria-expanded", String(isOpen(key, def)));
  b.append(el("span", "chev"));
  b.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(node, key, def); });
  return b;
}
const toggleOpen = (node, key, def) => setOpen(node, key, !isOpen(key, def));
// Un elenco chiuso a mano resta chiuso finché il numero di persone non cambia:
// se arriva qualcuno (o il numero è diverso da quando è stato chiuso) torna al default (aperto se non è vuoto)
const openSeen = new Map();
function resetOpenOnFirst(key, n) {
  if (n > 0 && openState.get(key) === false && openState.get(`${key}#n`) !== n) {
    openState.delete(key);
    openState.delete(`${key}#n`);
    saveOpen();
  }
  openSeen.set(key, n);
}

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
  const chev = h.querySelector(".chev");
  if (chev) chev.replaceWith(chevBtn(box, key, true, `Apri/chiudi ${h.dataset.label || h.textContent.trim().replace(/\s*\(.*$/, "")}`));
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
// In alto: il nome del collaboratore collegato (dalla finestra Collaboratori); la mail se non ha ancora un nome
function renderUserName() {
  const u = auth.currentUser;
  if (!u) return;
  const name = (state.collab[u.uid]?.name || "").trim();
  const box = $("user-email");
  box.textContent = name || u.email;
  box.title = `${u.email}\nImpostazioni: come aprire WhatsApp`;
  // TOPBAR v5: cerchio con le iniziali (come gli avatar dei collaboratori)
  const av = $("avatar-btn");
  av.textContent = initials(name || u.email);
  // TOPBAR v5: finché i collaboratori non sono arrivati colorIdx ricadrebbe su un colore calcolato dall'uid (diverso da quello salvato): fondo neutro, poi il colore vero, una volta sola
  if (state.collab[u.uid] && Number.isInteger(state.collab[u.uid].color)) paint(av, u.uid);
  else { av.style.background = "var(--surface-3)"; av.style.color = "var(--on-surface-var)"; av.style.removeProperty("--tag-bg"); }
}
const onErr = (err) => { console.error(err); toast("Errore di lettura dati: " + explain(err), 9000); };

onAuthStateChanged(auth, (user) => {
  $("login").hidden = !!user;
  $("app").hidden = !user;
  if (user) {
    renderUserName();
    subscribePlayers();
    subscribeNotes();
    subscribeMisc();
    subscribeWeek();
    notifFirstLoad = true;
    state.loaded = {};
    registerMe();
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
    renderSnap();
    if ($("player-dialog").open || csId) psRefreshStats(); // STATS v11; SIDEBAR v12: anche il riquadro in colonna
  }, onErr);
}

function subscribeWeek() {
  unsubWeek.forEach((f) => f());
  unsubWeek = [];
  state.matches = [];
  state.avail = new Map();
  state.loaded.week = false; // finché non arrivano le partite non si giudicano le notifiche delle note
  const dates = weekDates();
  const [start, end] = [dates[0], dates[WEEK_DAYS - 1]];
  const qM = query(collection(db, "matches"), where("date", ">=", start), where("date", "<=", end));
  const qA = query(collection(db, "availability"), where("date", ">=", start), where("date", "<=", end));
  unsubWeek.push(onSnapshot(qM, (snap) => {
    const [games, tr] = splitTrainings(snap.docs.map((d) => {
      const x = d.data();
      return { id: d.id, ...x, players: x.players || [], contacted: x.contacted || [] };
    }));
    state.matches = games;
    state.weekTr = tr;
    rebuildTrainIndex();
    state.loaded.week = true;
    renderBell();
    if (state.pendingSelectId && matchById(state.pendingSelectId)) { selectNewMatch(state.pendingSelectId); return; }
    renderSnap();
  }, onErr));
  unsubWeek.push(onSnapshot(qA, (snap) => {
    state.avail = new Map(snap.docs.map((d) => [d.id, d.data()]));
    renderSnap();
  }, onErr));
  render();
}

// Documenti della collezione "notes" usati come archivio condiviso (le regole lo permettono già)
const pairsRef = doc(db, "notes", "pairs");
const historyRef = doc(db, "notes", "history");
const todoRef = doc(db, "notes", "todo");
const collabRef = doc(db, "notes", "collaborators");
const notifRef = doc(db, "notes", "notifications");
const squadsRef = doc(db, "notes", "teams"); // squadre degli allenamenti (non le coppie A/B delle partite)
const ptRef = doc(db, "notes", "playtomic");   // allenatori Playtomic {coaches: {id: {name, color}}, sync: {...}}
let notifFirstLoad = true;

function subscribeMisc() {
  unsubMisc.forEach((f) => f());
  unsubMisc = [
    onSnapshot(notifRef, (snap) => {
      const me = auth.currentUser?.uid;
      state.notifs = snap.exists() ? ((snap.data().inbox || {})[me] || []) : [];
      state.loaded.notifs = true;
      renderBell();
    }, onErr),
    onSnapshot(collabRef, (snap) => {
      state.collab = snap.exists() ? (snap.data().people || {}) : {};
      state.loaded.collab = true;
      renderUserName();
      renderTodos();
      renderBell();
      maybeMigrateNotes(); // V44
      renderBoard();
      if ($("collab-dialog").open) renderCollabDialog();
    }, onErr),
    onSnapshot(historyRef, (snap) => {
      state.history = snap.exists() ? snap.data() : {};
      renderSnap();
      if ($("player-dialog").open || csId) psRefreshStats(); // STATS v11; SIDEBAR v12: anche il riquadro in colonna
    }, onErr),
    // partite già giocate ancora nel database (la Pulizia tiene gli ultimi 30 giorni)
    onSnapshot(query(collection(db, "matches"), where("date", "<", todayStr)), (snap) => {
      [state.past, state.pastTr] = splitTrainings(snap.docs.map((d) => { const x = d.data(); return { id: d.id, ...x, players: x.players || [] }; }));
      const h = {};
      state.past.forEach((m) => addToHistory(h, m));
      state.liveHist = h;
      const th = {};
      state.pastTr.forEach((t) => addTrainHist(th, t));
      state.trainLive = th;
      rebuildTrainIndex();
      renderSnap();
      if ($("player-dialog").open || csId) psRefreshStats(); // STATS v11; SIDEBAR v12: anche il riquadro in colonna
    }, onErr),
    // partite da oggi in poi (qualsiasi settimana): la barra di destra mostra quelle ancora da completare
    onSnapshot(query(collection(db, "matches"), where("date", ">=", todayStr)), (snap) => {
      [state.upcoming, state.upTr] = splitTrainings(snap.docs.map((d) => { const x = d.data(); return { id: d.id, ...x, players: x.players || [], contacted: x.contacted || [] }; }));
      rebuildTrainIndex();
      renderSnap();
    }, onErr),
    onSnapshot(query(collection(db, "availability"), where("date", ">=", todayStr)), (snap) => {
      state.upcomingAvail = new Map(snap.docs.map((d) => [d.id, d.data()]));
      renderSnap();
    }, onErr),
    onSnapshot(pairsRef, (snap) => {
      const x = snap.exists() ? snap.data() : {};
      state.pairs = x.pairs || {};
      state.partners = x.partners || {};
      state.matchups = x.matchups || {};
      state.levels = x.levels || {};
      renderSnap();
    }, onErr),
    onSnapshot(squadsRef, (snap) => {
      state.squads = snap.exists() ? (snap.data().teams || {}) : {};
      renderSnap();
      if ($("squad-dialog").open) renderSquadMembers();
      if ($("training-dialog").open) { fillSquadSelect(); renderTrainingList(); }
      if ($("player-dialog").open) renderPlayerSquads();
    }, onErr),
    onSnapshot(ptRef, (snap) => {
      const x = snap.exists() ? snap.data() : {};
      state.pt = { coaches: x.coaches || {}, sync: x.sync || null, aliases: x.aliases || {}, ignored: x.ignored || {} }; // V49: aliases {ptNorm(nome): pid}, ignored {guestKey: true}
      renderSnap();
      if (typeof psAliasRender === "function") psAliasRender(); // V49
      if ($("pt-dialog").open) renderPtDialog();
      if ($("training-dialog").open) renderTrCoaches(); // V42
    }, onErr),
    onSnapshot(todoRef, (snap) => {
      state.todos = snap.exists() ? (snap.data().items || []) : [];
      state.loaded.todos = true;
      renderTodos();
      renderBell();
    }, onErr),
  ];
}

function changeWeek(delta) {
  state.weekStart = delta === 0 ? weekStartOf(new Date()) : addDays(state.weekStart, delta * 7);
  state.selectedMatchId = null;
  state.pendingSelectId = null;
  state.panelDay = null;
  state.mobileDay = null;
  if (dayDialog.open) dayDialog.close();
  if (state.focusDay && !isMobile()) state.focusDay = null; // V25: le frecce in alto portano alla settimana: l'agenda si chiude
  subscribeWeek();
  if (csId) csRefresh(); // V14: il riquadro mostra la settimana che si sta guardando
}
$("prev-week").addEventListener("click", () => changeWeek(-1));
$("next-week").addEventListener("click", () => changeWeek(1));
$("today-week").addEventListener("click", () => changeWeek(0));
$("player-search").addEventListener("input", (e) => { state.search = e.target.value.trim().toLowerCase(); renderPlayers(); });
// V40: Invio con 0 risultati e una partita selezionata (PC) = aggiungi quel nome come ospite
$("player-search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const sel = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (!sel || isMobile() || !guestOffer(sel, e.target.value)) return;
  if ($("players-list").querySelector(".pcard, .prow")) return; // ci sono risultati: niente
  e.preventDefault();
  $("players-list").querySelector(".guest-add")?.click();
});

// Filtri dell'elenco giocatori: giorno e livello
DAY_NAMES.forEach((n, i) => $("filter-day").append(new Option(n, String(i))));
for (let l = 0; l <= 7; l += 0.5) {
  $("filter-min").append(new Option(l.toFixed(1), String(l)));
  $("filter-max").append(new Option(l.toFixed(1), String(l)));
}
$("filter-day").addEventListener("change", (e) => { state.filterDay = e.target.value; renderPlayers(); });
$("filter-min").addEventListener("change", (e) => { state.filterMin = e.target.value; renderPlayers(); });
$("filter-max").addEventListener("change", (e) => { state.filterMax = e.target.value; renderPlayers(); });
// V51: ordine dell'elenco = criterio + direzione, ricordati in localStorage; il controllo visibile e il foglio filtri scrivono qui
const SORT_STORE = "padel-sort-players";
const SORT_KEYS = { // d0 = direzione predefinita del criterio; labels per direzione: [etichetta lunga, breve]
  name: { label: "Nome", d0: "asc", asc: ["dalla A alla Z", "A–Z"], desc: ["dalla Z alla A", "Z–A"] },
  level: { label: "Livello", d0: "desc", desc: ["dal più alto", "più alto"], asc: ["dal più basso", "più basso"] },
  games: { label: "Partite", d0: "desc", desc: ["dalle più", "più"], asc: ["dalle meno", "meno"] },
  last: { label: "Ultima partita", d0: "desc", desc: ["la più lontana", "più lontana"], asc: ["la più recente", "più recente"] },
};
function applySort(key, dir) { // niente rendering: lo stato e basta
  if (!SORT_KEYS[key]) key = "name";
  if (dir !== "asc" && dir !== "desc") dir = SORT_KEYS[key].d0;
  state.sortKey = key; state.sortDir = dir;
  state.sortBy = key === "name" && dir === "asc" ? "" : `${key}-${dir}`;
  try { localStorage.setItem(SORT_STORE, JSON.stringify({ k: key, d: dir })); } catch { /* ignora */ }
}
function setSort(key, dir) { applySort(key, dir); renderPlayers(); }
try { const o = JSON.parse(localStorage.getItem(SORT_STORE) || "null"); if (o && SORT_KEYS[o.k]) applySort(o.k, o.d); } catch { /* ignora */ }
$("filter-sort").addEventListener("change", (e) => { // il valore è "" (nome A–Z) o "<criterio>-<direzione>"
  const [k, d] = e.target.value ? e.target.value.split("-") : ["name", "asc"];
  setSort(k, d);
});
function sortInactive() { return !!state.selectedMatchId && !isMobile() && !!matchById(state.selectedMatchId); } // con una partita selezionata (PC) vincono i consigliati
function sortUi() {
  const k = SORT_KEYS[state.sortKey], dl = k[state.sortDir];
  const off = sortInactive();
  const b = $("sort-btn"), d = $("sort-dir");
  $("sort-lbl").textContent = k.label;
  $("sort-lbl").title = "";
  const note = off ? "Con una partita selezionata l'ordine è quello dei consigliati" : "";
  b.title = note || `Ordina per: ${k.label.toLowerCase()}`;
  b.setAttribute("aria-label", `Ordina per: ${k.label}${off ? ". " + note : ""}`);
  d.title = note || `${k.label}, ${dl[0]}. Inverti`;
  d.setAttribute("aria-label", `Ordine: ${dl[0]}. Inverti`);
  d.querySelector(".material-symbols-outlined").textContent = state.sortDir === "asc" ? "arrow_upward" : "arrow_downward";
  b.classList.toggle("dim", off); d.classList.toggle("dim", off);
  b.classList.toggle("set", !!state.sortBy); d.classList.toggle("set", !!state.sortBy);
}
$("sort-btn").addEventListener("click", () => {
  const items = Object.entries(SORT_KEYS).map(([key, k]) => ({
    checked: state.sortKey === key, label: k.label, // V52: spunta al posto del contorno di focus
    onClick: () => setSort(key, key === state.sortKey ? state.sortDir : k.d0),
  }));
  const i = Object.keys(SORT_KEYS).indexOf(state.sortKey);
  openMenu($("sort-btn"), items, { align: "left", selected: i, title: "Ordina per", titlePc: true });
});
$("sort-dir").addEventListener("click", () => setSort(state.sortKey, state.sortDir === "asc" ? "desc" : "asc"));
// FILTRI v8: foglio dal basso (telefono) o popover accanto al pulsante (PC), stesso contenuto
const filterSheet = $("filter-sheet");
function placeFilterPop() {
  if (isMobile() || filterSheet.classList.contains("incol")) { // SIDEBAR v12: in colonna non si posiziona
    if (!filterSheet.classList.contains("incol")) { filterSheet.style.left = filterSheet.style.top = filterSheet.style.maxHeight = ""; }
    return;
  }
  const r = $("filter-toggle").getBoundingClientRect();
  filterSheet.style.maxHeight = "";
  const w = filterSheet.offsetWidth, h = filterSheet.offsetHeight;
  const below = innerHeight - r.bottom - 16;
  // FILTRI v9: sotto il pulsante (bordo destro allineato) se sotto ci sono almeno 320px, altrimenti a sinistra del pulsante; mai sopra
  if (below >= 320) {
    const hh = Math.min(h, below);
    filterSheet.style.maxHeight = `${hh}px`;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    Object.assign(filterSheet.style, { left: `${left}px`, top: `${r.bottom + 8}px` });
  } else {
    const hh = Math.min(h, innerHeight - 16);
    filterSheet.style.maxHeight = `${innerHeight - 16}px`;
    const top = Math.max(8, Math.min(r.top, innerHeight - 8 - hh));
    Object.assign(filterSheet.style, { left: `${Math.max(8, r.left - w - 8)}px`, top: `${top}px` });
  }
}
function openFilterSheet() {
  fsShowPage(false, false);
  renderFilterState();
  if (!colMode()) { filterSheet.classList.remove("pop", "incol"); filterSheet.showModal(); }
  else cfOpen(); // SIDEBAR v12: al PC il pannello sta in cima alla colonna
  $("filter-toggle").setAttribute("aria-expanded", "true");
}
function closeFilterSheet() { if (filterSheet.open) filterSheet.close(); }
$("filter-toggle").addEventListener("click", () => { filterSheet.open ? closeFilterSheet() : openFilterSheet(); });
filterSheet.addEventListener("close", () => { fsShowPage(false, false); $("filter-toggle").setAttribute("aria-expanded", "false"); filterSheet.style.left = filterSheet.style.top = filterSheet.style.maxHeight = ""; cfAfterClose(); });
// PC: popover non modale, si chiude con Esc o con un clic fuori
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && filterSheet.open && filterSheet.classList.contains("incol") && !$("menu").matches(":popover-open") && !document.querySelector("dialog:modal")) {
    if (fsPage2) { fsBack(); return; } // FILTRI v9: prima si torna alla prima pagina
    closeFilterSheet(); $("filter-toggle").focus();
  }
});
// SIDEBAR v12: il pannello in colonna non si chiude con un clic fuori (resta finché non si preme Fine o ⚙)
addEventListener("resize", () => { if (filterSheet.open && filterSheet.classList.contains("incol") === isMobile()) closeFilterSheet(); });
// FILTRI v9: le righe con il valore a destra aprono una seconda pagina dentro il foglio; il valore vero sta nelle select nascoste
const FS_STATE = { "filter-day": "filterDay", "filter-min": "filterMin", "filter-max": "filterMax", "filter-sort": "sortBy" };
const fsMain = $("fs-page-main"), fsPick = $("fs-page-pick"), fsPages = filterSheet.querySelector(".fs-pages");
let fsPage2 = false, fsFrom = null, fsTimer = 0;
const fsReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// mostra la prima (two=false) o la seconda pagina; animate=false: cambio immediato
function fsShowPage(two, animate = true) {
  fsPage2 = two;
  clearTimeout(fsTimer);
  const h0 = fsPages.offsetHeight;
  const go = animate && !fsReduced() && filterSheet.open;
  fsMain.inert = two; fsPick.inert = !two;
  fsPages.classList.toggle("p2", two);
  fsPages.classList.toggle("fs-anim", go);
  fsPages.style.height = "";
  if (!go) return;
  const h1 = fsPages.offsetHeight;
  fsPages.style.height = `${h0}px`;
  fsPages.offsetHeight; // forza il calcolo prima della transizione
  fsPages.style.height = `${h1}px`;
  fsTimer = setTimeout(() => { fsPages.style.height = ""; fsPages.classList.remove("fs-anim"); }, 240);
}
function fsBack() {
  fsShowPage(false);
  if (fsFrom) fsFrom.focus({ preventScroll: true });
}
$("fs-back").addEventListener("click", fsBack);
filterSheet.addEventListener("cancel", (e) => { if (fsPage2) { e.preventDefault(); fsBack(); } }); // Esc al telefono
filterSheet.querySelectorAll(".fs-pick").forEach((row) => row.addEventListener("click", () => {
  const sel = $(row.dataset.for);
  fsFrom = row;
  $("fs-pick-title").textContent = sel.getAttribute("aria-label");
  $("fs-choices").replaceChildren(...[...sel.options].map((o) => {
    const on = o.value === sel.value;
    const b = el("button", "fs-row fs-choice" + (on ? " on" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    b.append(el("span", "fs-lbl", o.textContent));
    if (on) b.append(icon("check"));
    b.addEventListener("click", () => {
      sel.value = o.value; sel.dispatchEvent(new Event("change"));
      renderFilterState();
      fsBack();
    });
    return b;
  }));
  $("fs-page-pick").querySelector(".fs-body").scrollTop = 0;
  fsShowPage(true);
  const cur = $("fs-choices").querySelector(".on");
  if (cur) { cur.focus({ preventScroll: true }); cur.scrollIntoView({ block: "nearest" }); } else $("fs-back").focus({ preventScroll: true });
}));
// Sesso, lato, "non gioca da": scelte a pulsanti
const SEG_KEYS = { sex: "filterSex", side: "filterSide", idle: "filterIdle", lunch: "filterLunch", sit: "filterSit" }; // V37b: + «A pranzo»
filterSheet.querySelectorAll(".fp-seg").forEach((g) => g.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  state[SEG_KEYS[g.dataset.filter]] = b.dataset.v;
  renderPlayers();
}));
$("filter-reset").addEventListener("click", () => {
  state.filterDay = state.filterMin = state.filterMax = state.filterSex = state.filterSide = state.filterIdle = state.filterLunch = state.filterSit = state.filterSquad = state.freeDate = "";
  applySort("name", "asc"); // V51: Azzera riporta a Nome A–Z
  $("filter-day").value = $("filter-min").value = $("filter-max").value = $("filter-sort").value = "";
  renderPlayers();
});
// quanti filtri sono attivi (il numero sull'icona: si vede anche a pannello chiuso)
function activeFilterCount() {
  return [state.filterDay, state.filterMin || state.filterMax, state.filterSide, state.filterIdle, state.filterLunch, state.filterSit, state.filterSquad].filter((v) => v !== "").length; // PLAYERS v6b: sesso e «liberi oggi» sono nelle pastiglie, non contano sul pulsante
}
function renderFilterState() {
  filterSheet.querySelectorAll(".fp-seg").forEach((g) => {
    const v = state[SEG_KEYS[g.dataset.filter]];
    g.querySelectorAll("button[data-v]").forEach((b) => { b.classList.toggle("on", b.dataset.v === v); b.setAttribute("aria-pressed", String(b.dataset.v === v)); });
  });
  const n = activeFilterCount();
  $("filter-count").hidden = !n;
  $("filter-count").textContent = String(n);
  $("filter-toggle").classList.toggle("active", n > 0 || state.sortBy !== "");
  // FILTRI v8: valori sulle righe del foglio
  filterSheet.querySelectorAll(".fs-pick").forEach((row) => {
    const sel = $(row.dataset.for);
    sel.value = state[FS_STATE[row.dataset.for]];
    row.querySelector(".fs-val").textContent = sel.selectedOptions[0]?.textContent || "";
    row.classList.toggle("set", sel.value !== "");
  });
  $("filter-toggle").title = n ? `Filtri e ordine (${n} attiv${n === 1 ? "o" : "i"})` : "Filtri e ordine";
  $("filter-reset").disabled = !n && !state.sortBy && !state.filterSex && !state.freeDate; // PLAYERS v6b
  sortUi(); // V51
  fsumUpdate(); // V13
}

/* ------------------------------------------------------------------ *
 *  Vista espansa di un giorno: finestra grande quasi quanto la pagina.
 *  Il pannello giocatori viene spostato dentro la finestra (e rimesso
 *  al suo posto alla chiusura), così il drag & drop continua a funzionare.
 * ------------------------------------------------------------------ */
const dayDialog = $("day-dialog");
function openDay(date) {
  if (!isMobile()) { agOpen(date); return; } // V25: al PC l'agenda del giorno prende il posto delle colonne (la finestra resta per il telefono)
  state.focusDay = date;
  const sel = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (sel && sel.date !== date) state.selectedMatchId = null; // la selezione resta solo se è di questo giorno
  $("day-panel-slot").append($("players-panel"));
  render();
  if (!dayDialog.open) dayDialog.showModal();
}
dayDialog.addEventListener("close", () => {
  state.focusDay = null;
  $("side-col").prepend($("players-panel"));
  render();
});
// clic sullo sfondo scuro = chiudi
dayDialog.addEventListener("click", (e) => { if (e.target === dayDialog) dayDialog.close(); });

/* ------------------------------------------------------------------ *
 *  V44: Note = bacheca di bigliettini (documento notes/board)
 *  items: { "n-<ms>": {text, color, by, at, until, pinned, day, seen:{uid:ms}, archived} }
 *  Si scrive sempre il singolo campo items.<id>(.campo), mai tutto il documento.
 *  notes/general (vecchio foglio unico) si legge solo per la migrazione, una volta.
 * ------------------------------------------------------------------ */
const notesRef = doc(db, "notes", "general");
const boardRef = doc(db, "notes", "board");
const NB_COLORS = [["giallo", "Giallo"], ["verde", "Verde"], ["azzurro", "Azzurro"], ["rosa", "Rosa"]];
const NB_COLOR_STORE = "padel-note-color";
const nbExpanded = new Set(); // note con «Mostra tutto» aperto
let nbFlash = null; // {id, until}: bigliettino da evidenziare
let genNotes = null, genLoaded = false, boardLoaded = false, nbMigrating = false;

const nbMs = (v) => (v && v.toMillis ? v.toMillis() : Number.isFinite(v) ? v : 0);
const nbItems = () => Object.entries(state.board.items || {}).map(([id, n]) => ({ ...n, id }));
const nbExpired = (n) => !!n.until && n.until < todayStr;
const nbActive = (n) => !n.archived && !nbExpired(n);
const nbActiveList = () => nbItems().filter(nbActive).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || nbMs(b.at) - nbMs(a.at));
const nbColorOf = (n) => (NB_COLORS.some((c) => c[0] === n.color) ? n.color : "giallo");
const nbShortDay = (date) => { const d = parse(date); return `${fmtWeekday.format(d).replace(".", "")} ${d.getDate()}`; };

function subscribeNotes() {
  if (unsubNotes) unsubNotes();
  const u1 = onSnapshot(boardRef, (snap) => {
    const d = snap.exists() ? snap.data() : {};
    state.board = { items: d.items || {}, migrated: !!d.migrated };
    boardLoaded = true;
    state.loaded.notes = true;
    maybeMigrateNotes();
    renderBoard();
    renderBell(); // una menzione tolta o vista cambia il segno «@» e le notifiche
    renderSnap(); // le etichette sui giorni della Settimana
  }, onErr);
  const u2 = onSnapshot(notesRef, (snap) => {
    genNotes = snap.exists() ? snap.data() : null;
    genLoaded = true;
    maybeMigrateNotes();
  }, onErr);
  unsubNotes = () => { u1(); u2(); };
}

// Prima volta: il vecchio foglio unico diventa UNA nota (autore e data come erano), poi non si ripete (migrated: true)
async function maybeMigrateNotes() {
  if (nbMigrating || !boardLoaded || !genLoaded || !state.loaded.collab) return;
  if (state.board.migrated || Object.keys(state.board.items).length) return;
  const text = String(genNotes?.text || "").trim();
  if (!text) return;
  nbMigrating = true;
  const at = nbMs(genNotes.updatedAt) || Date.now();
  const by = Object.entries(state.collab).find(([, c]) => c.email === genNotes.updatedBy)?.[0] || "";
  await run(() => setDoc(boardRef, {
    migrated: true,
    items: { [`n-${at}`]: { text, color: "giallo", by, at, until: null, pinned: false, day: null, seen: {}, archived: false } },
  }, { merge: true }));
  nbMigrating = false;
}

const nbPath = (id, f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [`items.${id}.${k}`, v]));
const nbUpd = (id, f) => updateDoc(boardRef, nbPath(id, f)); // senza run: serve anche ad Annulla

function nbTag(ic, text) {
  const t = el("span", "nb-tag");
  t.append(icon(ic), document.createTextNode(text));
  return t;
}

function nbCard(n) {
  const me = auth.currentUser?.uid;
  const active = nbActive(n);
  const card = el("article", `nb-card c-${nbColorOf(n)}${active ? "" : " nb-old"}`);
  card.dataset.id = n.id;
  const tags = el("div", "nb-tags");
  if (n.pinned) tags.append(nbTag("push_pin", "In evidenza"));
  if (n.until) tags.append(nbTag("schedule", `${nbExpired(n) ? "scaduta" : "fino a"} ${nbShortDay(n.until)}`));
  if (n.day) tags.append(nbTag("event", `per ${nbShortDay(n.day)}`));
  if (tags.children.length) card.append(tags);

  const txt = el("div", "nb-text" + (nbExpanded.has(n.id) ? "" : " clamp"));
  txt.append(richText(n.text));
  card.append(txt);
  const more = el("button", "text-btn nb-more", nbExpanded.has(n.id) ? "Mostra meno" : "Mostra tutto");
  more.type = "button";
  more.hidden = !nbExpanded.has(n.id); // se il testo è lungo lo mostra nbFitClamp
  more.addEventListener("click", () => {
    if (nbExpanded.has(n.id)) nbExpanded.delete(n.id); else nbExpanded.add(n.id);
    txt.classList.toggle("clamp", !nbExpanded.has(n.id));
    more.textContent = nbExpanded.has(n.id) ? "Mostra meno" : "Mostra tutto";
    nbFitClamp();
  });
  card.append(more);

  // menzionati: chi lo è tu ha «Visto»; gli altri hanno un avatar con ✓ se hanno visto
  const ment = [...mentionsIn(n.text)].filter((u) => u !== n.by);
  const seen = n.seen || {};
  if (ment.length) {
    const row = el("div", "nb-ment");
    if (ment.includes(me)) {
      if (seen[me]) {
        const ok = el("span", "nb-seen");
        ok.append(icon("check"), document.createTextNode("Visto"));
        row.append(ok);
      } else {
        const b = el("button", "tonal nb-visto", "Visto");
        b.type = "button";
        b.setAttribute("aria-label", "Segna la nota come vista");
        b.addEventListener("click", () => nbSeen(n));
        row.append(b);
      }
    }
    const others = ment.filter((u) => u !== me);
    if (others.length) {
      const avs = el("span", "nb-avs");
      others.forEach((u) => {
        const nm = state.collab[u]?.name || "?";
        const a = paint(el("span", "avatar nb-av" + (seen[u] ? " seen" : ""), initials(nm)), u);
        a.title = seen[u] ? `${nm} ha visto` : `${nm} non ha ancora visto`;
        avs.append(a);
      });
      const names = others.filter((u) => seen[u]).map((u) => state.collab[u]?.name).filter(Boolean);
      row.append(avs, el("span", "nb-seen-txt", names.length ? `Visto da ${names.join(", ")}` : "Non ancora visto"));
    }
    card.append(row);
  }

  const foot = el("div", "nb-foot");
  const who = state.collab[n.by];
  const av = who ? paint(el("span", "avatar nb-av", initials(who.name)), n.by) : el("span", "avatar nb-av nb-av0", "?");
  foot.append(av, el("span", "nb-by", `${who ? who.name : "Staff"} · ${noteWhen(nbMs(n.at))}`));
  const mb = iconBtn("more_vert", "Azioni della nota", () => nbMenu(n, mb), "nb-menu");
  foot.append(mb);
  card.append(foot);
  // pressione lunga (menu del sistema) al telefono: stesso menu
  card.addEventListener("contextmenu", (e) => {
    if (!isMobile() || e.target.closest("button, a")) return;
    e.preventDefault();
    nbMenu(n, mb);
  });
  return card;
}

// «Mostra tutto» solo dove il testo è davvero tagliato
function nbFitClamp() {
  document.querySelectorAll("#nb-board .nb-card, #nb-archive .nb-card").forEach((c) => {
    const t = c.querySelector(".nb-text"), b = c.querySelector(".nb-more");
    if (!t || !b || !t.clientHeight) return;
    if (t.classList.contains("clamp")) b.hidden = !(t.scrollHeight > t.clientHeight + 1);
    else b.hidden = false;
  });
}
new ResizeObserver(() => nbFitClamp()).observe($("nb-board"));

function nbFold(box, key, defOpen, title, count, body) {
  const open = isOpen(key, defOpen);
  const head = el("button", "nb-fold-head");
  head.type = "button";
  head.setAttribute("aria-expanded", String(open));
  head.append(icon(open ? "expand_more" : "chevron_right"), el("span", "nb-fold-t", title), el("span", "nb-fold-n", `(${count})`));
  head.addEventListener("click", () => { openState.set(key, !open); saveOpen(); renderBoard(); });
  box.replaceChildren(head, ...(open ? [body] : []));
  box.hidden = false;
}

function renderBoard() {
  const board = $("nb-board");
  const all = nbItems();
  const act = nbActiveList();
  const old = all.filter((n) => !nbActive(n)).sort((a, b) => nbMs(b.at) - nbMs(a.at));
  $("notes-count").textContent = act.length ? String(act.length) : "";
  if (!all.length) {
    const e = el("div", "nb-empty");
    const b = el("button", "tonal", "Scrivi una nota");
    b.type = "button";
    b.addEventListener("click", () => openNbDialog());
    e.append(el("p", "", "Nessuna nota. Le note sono per lo staff: chiusure, avvisi, cose da sapere."), b);
    board.replaceChildren(e);
  } else if (!act.length) {
    board.replaceChildren(el("p", "nb-none", "Nessuna nota attiva."));
  } else board.replaceChildren(...act.map(nbCard));
  // archivio: scadute e archiviate, in fondo, richiudibile
  const arch = $("nb-archive");
  if (old.length) {
    const list = el("div", "nb-board nb-arch-list");
    list.append(...old.map(nbCard));
    nbFold(arch, "nb-archive", false, "Archivio", old.length, list);
  } else { arch.hidden = true; arch.replaceChildren(); }
  renderNbMatches();
  nbFitClamp();
  // il bigliettino appena raggiunto da una notifica resta evidenziato anche se la bacheca si ridisegna
  if (nbFlash && Date.now() < nbFlash.until) document.querySelector(`.nb-card[data-id="${CSS.escape(nbFlash.id)}"]`)?.classList.add("flash");
}

// Note delle partite (da oggi in poi): una riga ciascuna, tocco = si apre la nota
function renderNbMatches() {
  const box = $("nb-matches");
  const list = state.upcoming.filter((m) => m.nota && m.date >= todayStr)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  if (!list.length) { box.hidden = true; box.replaceChildren(); return; }
  const body = el("div", "nb-mlist");
  list.forEach((m) => {
    const r = el("button", "nb-mrow");
    r.type = "button";
    r.append(el("span", "nb-mwhen", `${nbShortDay(m.date)} · ${m.time}`), el("span", "nb-mtxt", m.nota));
    r.setAttribute("aria-label", `Nota della partita di ${fmtLong.format(parse(m.date))} alle ${m.time}: ${m.nota}`);
    r.addEventListener("click", () => { if (matchById(m.id)) openNoteDialog(m); else goToMatchNote({ date: m.date, matchId: m.id }); });
    body.append(r);
  });
  nbFold(box, "nb-matches", true, "Note sulle partite", list.length, body);
}

/* azioni di un bigliettino */
function nbMenu(n, anchor) {
  const arch = !nbActive(n);
  openMenu(anchor, [
    { icon: "edit", label: "Modifica", onClick: () => openNbDialog(n) },
    { icon: "push_pin", label: n.pinned ? "Togli in evidenza" : "Fissa in evidenza", onClick: () => run(() => nbUpd(n.id, { pinned: !n.pinned })) },
    { icon: "palette", label: "Colore", onClick: () => nbColorMenu(n, anchor) },
    { icon: "checklist", label: "Trasforma in promemoria", onClick: () => nbToTodo(n) },
    arch ? { icon: "unarchive", label: "Ripristina", onClick: () => nbRestore(n) } : { icon: "archive", label: "Archivia", onClick: () => nbArchive(n) },
    { icon: "delete", label: "Elimina", danger: true, sep: true, onClick: () => nbDelete(n) },
  ], { title: "Nota" });
}
function nbColorMenu(n, anchor) {
  openMenu(anchor, NB_COLORS.map(([k, label]) => ({
    icon: "circle", checked: nbColorOf(n) === k, label,
    onClick: () => { if (nbColorOf(n) !== k) run(() => nbUpd(n.id, { color: k })); },
  })), { cls: "nb-colors", title: "Colore della nota" });
}
async function nbArchive(n) {
  if (await run(() => nbUpd(n.id, { archived: true }))) undoToast("Nota archiviata", async () => { await nbUpd(n.id, { archived: false }); });
}
async function nbRestore(n) {
  const f = nbExpired(n) ? { archived: false, until: null } : { archived: false };
  if (await run(() => nbUpd(n.id, f))) toast(nbExpired(n) ? "Nota ripristinata, senza scadenza" : "Nota ripristinata");
}
async function nbDelete(n) {
  const old = { ...n };
  delete old.id;
  if (await run(() => updateDoc(boardRef, { [`items.${n.id}`]: deleteField() }))) {
    undoToast("Nota eliminata", async () => { await setDoc(boardRef, { items: { [n.id]: old } }, { merge: true }); });
  }
}
async function nbSeen(n) {
  const me = auth.currentUser.uid;
  if (!(await run(() => nbUpd(n.id, { [`seen.${me}`]: Date.now() })))) return;
  const ids = state.notifs.filter((x) => x.kind === "note" && x.noteId === n.id && !x.read).map((x) => x.id);
  if (ids.length) markRead(ids);
}
// Promemoria con gli assegnati = i menzionati (come scrivendo «@Nome» in un promemoria), poi la nota va in archivio
async function nbToTodo(n) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const text = String(n.text).replace(/\s*\n+\s*/g, " ").trim();
  const assignees = [...mentionsIn(n.text)];
  if (!(await editTodos((xs) => [...xs, { id, text, done: false, assignees }]))) return;
  pushNotifs(assignees, () => ({ kind: "todo", text, todoId: id }));
  if (!(await run(() => nbUpd(n.id, { archived: true })))) return;
  undoToast("Spostata nei promemoria", async () => {
    await editTodos((xs) => xs.filter((x) => x.id !== id));
    await nbUpd(n.id, { archived: false });
  });
}

/* scrivere / modificare: dialog come gli altri fogli */
let nbEditId = null;
const nbWeekEnd = () => fmt(addDays(mondayOf(parse(todayStr)), 5)); // sabato: l'ultimo giorno della settimana dell'app
const nbTomorrow = () => fmt(addDays(parse(todayStr), 1));
let nbKind = "none";
function nbSetUntil(k, date) {
  nbKind = k;
  document.querySelectorAll("#nb-until [data-k]").forEach((b) => { const on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  const inp = $("nb-until-date");
  inp.hidden = k !== "custom";
  if (k === "custom") { if (date) inp.value = date; else if (!inp.value) inp.value = nbTomorrow(); }
  const u = nbUntilValue();
  $("nb-until-hint").textContent = u ? `Resta in bacheca fino a ${fmtLong.format(parse(u))}, poi va nell'archivio.` : "Resta in bacheca finché non la archivi.";
}
function nbUntilValue() {
  return { none: null, today: todayStr, tomorrow: nbTomorrow(), week: nbWeekEnd(), custom: $("nb-until-date").value || null }[nbKind];
}
document.querySelectorAll("#nb-until [data-k]").forEach((b) => b.addEventListener("click", () => nbSetUntil(b.dataset.k)));
$("nb-until-date").addEventListener("input", () => nbSetUntil("custom"));
$("nb-day").addEventListener("input", () => { $("nb-day-clear").hidden = !$("nb-day").value; });
$("nb-day-clear").addEventListener("click", () => { $("nb-day").value = ""; $("nb-day-clear").hidden = true; });
$("nb-dots").replaceChildren(...NB_COLORS.map(([k, label]) => {
  const l = el("label", `nb-dot c-${k}`);
  const i = Object.assign(document.createElement("input"), { type: "radio", name: "nbcolor", value: k });
  i.setAttribute("aria-label", label);
  const s = el("span", "nb-dot-c");
  s.append(icon("check"));
  l.append(i, s, el("span", "nb-dot-n", label));
  return l;
}));
$("nb-text").addEventListener("input", () => { $("nb-err").hidden = true; $("nb-text").classList.remove("invalid"); });

function openNbDialog(n = null) {
  nbEditId = n ? n.id : null;
  $("nb-title").textContent = n ? "Modifica nota" : "Nuova nota";
  $("nb-text").value = n ? n.text : "";
  $("nb-err").hidden = true;
  $("nb-text").classList.remove("invalid");
  let col = n ? nbColorOf(n) : "giallo";
  if (!n) { try { const c = localStorage.getItem(NB_COLOR_STORE); if (NB_COLORS.some((x) => x[0] === c)) col = c; } catch { /* ignora */ } }
  document.querySelectorAll("#nb-dots input").forEach((i) => { i.checked = i.value === col; });
  const u = n ? n.until : null;
  $("nb-until-date").value = "";
  if (!u) nbSetUntil("none");
  else if (u === todayStr) nbSetUntil("today");
  else if (u === nbTomorrow()) nbSetUntil("tomorrow");
  else if (u === nbWeekEnd()) nbSetUntil("week");
  else nbSetUntil("custom", u);
  $("nb-day").value = n?.day || "";
  $("nb-day-clear").hidden = !$("nb-day").value;
  $("nb-pin").checked = !!n?.pinned;
  $("nb-dialog").showModal();
  const ta = $("nb-text");
  ta.focus();
  ta.selectionStart = ta.selectionEnd = ta.value.length;
}
$("nb-add").addEventListener("click", (e) => { e.stopPropagation(); openNbDialog(); });
$("nb-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("nb-text").value.trim();
  if (!text) { $("nb-err").hidden = false; $("nb-text").classList.add("invalid"); $("nb-text").focus(); return; }
  const me = auth.currentUser.uid;
  const color = document.querySelector("#nb-dots input:checked")?.value || "giallo";
  const f = { text, color, until: nbUntilValue(), day: $("nb-day").value || null, pinned: $("nb-pin").checked };
  const old = nbEditId ? state.board.items[nbEditId] : null;
  const id = nbEditId || `n-${Date.now()}`;
  const item = old ? f : { ...f, by: me, at: Date.now(), seen: {}, archived: false };
  if (!(await run(() => setDoc(boardRef, { items: { [id]: item } }, { merge: true })))) return;
  try { localStorage.setItem(NB_COLOR_STORE, color); } catch { /* ignora */ }
  $("nb-dialog").close();
  // avviso solo a chi è menzionato per la prima volta in questa nota (non a sé stessi)
  const before = mentionsIn(old ? old.text : "");
  const added = [...mentionsIn(text)].filter((u) => !before.has(u) && u !== me);
  if (added.length) {
    offerNotify(added, "Hai menzionato");
    pushNotifs(added, (u) => ({ kind: "note", noteId: id, text: mentionSnippet(text, u) }));
  } else toast(old ? "Nota salvata" : "Nota pubblicata", 2500);
});

// da una notifica o dall'etichetta sul giorno: porta al bigliettino (aprendo l'archivio se serve) e lo evidenzia
function goToBoardNote(id) {
  const n = id ? state.board.items[id] : null;
  if (id && !n) { toast("La nota non c'è più"); return; }
  if (state.tab !== "notes" && state.tab !== "todo" && isMobile()) setTab("notes");
  else if (isMobile() && state.tab === "todo") setTab("notes");
  const box = document.querySelector(".notes");
  setOpen(box, "notes", true);
  if (n && !nbActive({ ...n, id }) && !isOpen("nb-archive", false)) { openState.set("nb-archive", true); saveOpen(); renderBoard(); }
  nbFlash = id ? { id, until: Date.now() + 2000 } : null;
  const target = (id && document.querySelector(`.nb-card[data-id="${CSS.escape(id)}"]`)) || box;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("flash");
  void target.offsetWidth; // riavvia l'animazione
  target.classList.add("flash");
}

// etichetta sul giorno (Settimana): note attive «per quel giorno»
const nbDayNotes = (date) => nbActiveList().filter((n) => n.day === date);
function nbDayChip(date, cls = "") {
  const list = nbDayNotes(date);
  if (!list.length) return null;
  const first = list[0];
  const b = el("button", `nb-dchip c-${nbColorOf(first)} ${cls}`);
  b.type = "button";
  const t = list.length === 1 ? first.text.replace(/\s+/g, " ") : `${list.length} note`;
  b.title = list.map((n) => n.text.replace(/\s+/g, " ")).join("\n");
  b.setAttribute("aria-label", `Note del giorno: ${t}`);
  b.append(icon("sticky_note_2"), el("span", "nb-dt", t), el("span", "nb-dn", String(list.length)));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (list.length === 1) goToBoardNote(first.id);
    else openMenu(b, list.map((n) => ({ icon: "sticky_note_2", label: n.text.replace(/\s+/g, " ").slice(0, 48), onClick: () => goToBoardNote(n.id) })), { align: "left", title: "Note del giorno" });
  });
  return b;
}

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
  if (seats(m) >= 4) return { ok: false, reason: "La partita è completa" }; // V40: gli ospiti occupano posti
  const need = TYPES[m.type].need;
  const cnt = sexCount(m.players);
  if (cnt[p.sesso] >= need[p.sesso]) {
    const who = p.sesso === "M" ? "uomini" : "donne";
    return { ok: false, reason: need[p.sesso] === 0
      ? `Partita ${TYPES[m.type].label.toLowerCase()}: non sono ammesse ${who}`
      : `Posti per ${who} esauriti` };
  }
  const start = toMin(m.time);
  const clash = allMatches().find((o) =>
    o.id !== m.id && o.id !== excludeMatchId && o.date === m.date &&
    o.players.includes(pid) && Math.abs(toMin(o.time) - start) < MATCH_MIN);
  if (clash) return { ok: false, reason: `${p.nome} è già in partita alle ${clash.time}` };
  return { ok: true };
}

// Un giocatore può essere aggiunto ai contattati della partita m?
// fromMatchId: da dove arriva (se è già in questa partita, tornare tra i suoi contattati va bene)
function checkContact(pid, m, fromMatchId = null) {
  const p = state.players.get(pid);
  if (!p) return { ok: false, reason: "Giocatore non trovato" };
  if (m.players.includes(pid)) return fromMatchId === m.id ? { ok: true } : { ok: false, reason: "È già in questa partita", same: true };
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
  if (a && a.status === "available" && !winsFit(availWindows(a), toMin(m.time))) return false; // V37: fascia from/to OPPURE pranzo
  return true;
}

// V45: perché p non è compatibile con m (breve, per la riga). Rispecchia eligibleFor (checkJoin + disponibilità della data) e la condizione awayOn di renderPlayers.
function whyNotEligible(m, p) {
  const j = checkJoin(p.id, m);
  if (!j.ok) {
    if (j.same) return "è già in partita";
    if (/completa/.test(j.reason)) return "partita completa";
    if (/non sono ammess/.test(j.reason)) return p.sesso === "M" ? "uomo" : "donna";
    if (/esauriti/.test(j.reason)) return `posti ${p.sesso === "M" ? "uomini" : "donne"} esauriti`;
    const clash = /alle (\d{1,2}:\d{2})/.exec(j.reason);
    if (clash) return `gioca alle ${clash[1]}`;
    return "non compatibile";
  }
  const a = getAvail(m.date, p.id);
  if (a && a.status === "unavailable") return "non disponibile quel giorno";
  if (a && a.status === "available" && !winsFit(availWindows(a), toMin(m.time))) return `disponibile solo ${availWindows(a).map((w) => `${w.from || "…"}–${w.to || "…"}`).join(" + ")}`;
  const away = awayOn(p, m.date);
  if (away) return away.txt.charAt(0).toLowerCase() + away.txt.slice(1);
  return "non compatibile";
}

function availLabel(a, p = null, date = null) {
  if (!a) {
    if (!p || !date || !hasHabit(p)) return "Nessuna risposta";
    const ws = habitWindows(p, date);
    if (!ws.length) return "Di solito non disponibile";
    if (ws.some((w) => !w.from && !w.to)) return "Di solito disponibile";
    // V37: una fascia sola come prima («Di solito 18:00–22:00»); con il pranzo «Di solito 13–15 + 18–22»
    if (ws.length === 1 && habitDayWin(p, date)) return `Di solito ${ws[0].from || "…"}–${ws[0].to || "…"}`;
    return `Di solito ${winsText(ws)}`;
  }
  if (a.training) return `In allenamento alle ${a.training.time}`;
  if (a.status === "unavailable") return "Indisponibile";
  // V37: con il pranzo «Disponibile 18:00–22:00 + pranzo»
  const base = a.from || a.to ? `Disponibile ${a.from || "…"}–${a.to || "…"}` : "Disponibile";
  return a.pranzo ? `${base} + pranzo` : base; // V37b: anche «Disponibile + pranzo» (tutto il giorno compreso il pranzo)
}

const hasLevel = (p) => p.livello !== null && p.livello !== undefined && p.livello !== "";

// Livello medio dei giocatori già in partita (null se nessuno ha un livello)
function matchLevel(m) {
  const lv = m.players.map((id) => state.players.get(id)).filter((p) => p && hasLevel(p)).map((p) => Number(p.livello));
  return lv.length ? lv.reduce((s, x) => s + x, 0) / lv.length : null;
}

/* ------------------------------------------------------------------ *
 *  Lato di gioco: lato "D" (destra) | "S" (sinistra) | "X" (indifferente) | "" (non indicato)
 *  adatta = preferisce un lato ma all'occorrenza gioca anche dall'altro
 * ------------------------------------------------------------------ */
const SIDE_NAME = { D: "destra", S: "sinistra" };
// Badge "DX", "SX", "DX/SX"; con ⇄ se si adatta. null se il lato non è indicato
function sideBadge(p, cls = "side") {
  if (!p.lato) return null;
  const b = el("span", cls, p.lato === "X" ? "DX/SX" : p.lato === "D" ? "DX" : "SX");
  if (p.adatta) b.append(icon("swap_horiz"));
  b.title = p.lato === "X" ? "Gioca da entrambi i lati"
    : `Gioca a ${SIDE_NAME[p.lato]}` + (p.adatta ? ", si adatta anche all'altro lato" : " (solo questo lato)");
  return b;
}
const rigidSide = (p) => (p && (p.lato === "D" || p.lato === "S") && !p.adatta ? p.lato : null);

// Lati sbilanciati: nella coppia entrambi giocano SOLO dallo stesso lato.
// Senza coppie definite: più di due giocatori solo dallo stesso lato.
function sideClash(m) {
  if (!m.players.some((pid) => teamOf(m, pid))) {
    const ps = m.players.map((id) => state.players.get(id));
    for (const s of ["D", "S"]) {
      const n = ps.filter((p) => rigidSide(p) === s).length;
      if (n > 2) return `${n} giocano solo a ${SIDE_NAME[s]}`;
    }
    return null;
  }
  const msgs = [];
  for (const t of TEAMS) {
    const ids = teamIds(m, t);
    if (ids.length !== 2) continue;
    const [a, b] = ids.map((id) => rigidSide(state.players.get(id)));
    if (a && a === b) msgs.push(`Coppia ${t}: entrambi solo a ${SIDE_NAME[a]}`);
  }
  return msgs.join(" · ") || null;
}
// Lato che manca: il compagno già in coppia gioca a destra → serve chi gioca a sinistra (e viceversa)
function neededSide(m, team = null) {
  for (const t of team ? [team] : TEAMS) {
    const ids = teamIds(m, t);
    if (ids.length !== 1) continue;
    const p = state.players.get(ids[0]);
    if (p && (p.lato === "D" || p.lato === "S")) return p.lato === "D" ? "S" : "D";
  }
  return null;
}

/* ------------------------------------------------------------------ *
 *  Coppie: m.teams = {idGiocatore: "A" | "B"}, vuoto finché non si divide la
 *  partita in coppie. m.votes = {A: 1 | -1, B: …}: la coppia si è trovata bene o no.
 * ------------------------------------------------------------------ */
const TEAMS = ["A", "B"];
const otherTeam = (t) => (t === "A" ? "B" : "A");
const teamOf = (m, pid) => {
  const t = m.players.includes(pid) && m.teams ? m.teams[pid] : null;
  return t === "A" || t === "B" ? t : null;
};
const teamIds = (m, t) => m.players.filter((pid) => teamOf(m, pid) === t);
const unassigned = (m) => m.players.filter((pid) => !teamOf(m, pid));
const teamsComplete = (m) => teamIds(m, "A").length === 2 && teamIds(m, "B").length === 2;
// Le coppie compaiono solo quando lo staff le forma ("Dividi in coppie"); prima è un elenco di giocatori
const hasTeams = (m) => m.players.some((pid) => teamOf(m, pid));

// Può entrare nella coppia t? Due posti; nel misto un uomo e una donna
function teamCheck(m, pid, t) {
  const p = state.players.get(pid);
  const ids = teamIds(m, t).filter((x) => x !== pid);
  if (ids.length >= 2) return { ok: false, reason: `La coppia ${t} è già completa` };
  if (m.type === "X" && p && ids.some((x) => state.players.get(x)?.sesso === p.sesso)) {
    return { ok: false, reason: `Nel misto la coppia ${t} ha già ${p.sesso === "M" ? "un uomo" : "una donna"}` };
  }
  return { ok: true };
}
// Coppia per un giocatore aggiunto senza sceglierla: quella meno piena dove può entrare
function autoTeam(m, pid) {
  const ok = TEAMS.filter((t) => teamCheck(m, pid, t).ok);
  return ok.sort((a, b) => teamIds(m, a).length - teamIds(m, b).length)[0] || null;
}
const levelOf = (pid) => { const p = state.players.get(pid); return p && hasLevel(p) ? Number(p.livello) : null; };
// Livello medio della coppia (stessa scala dei giocatori), null se manca qualcuno o un livello
function teamLevel(ids) {
  if (ids.length !== 2) return null;
  const lv = ids.map(levelOf);
  return lv.includes(null) ? null : (lv[0] + lv[1]) / 2;
}
// Le tre divisioni possibili di 4 giocatori in 2 coppie (rispettando il misto), la più equilibrata prima
function splits(m) {
  const ids = m.players;
  if (ids.length !== 4) return [];
  const out = [[1, 2, 3], [2, 1, 3], [3, 1, 2]].map(([j, k, l]) => ({ A: [ids[0], ids[j]], B: [ids[k], ids[l]] }))
    .filter(({ A, B }) => m.type !== "X" || [A, B].every((c) => new Set(c.map((x) => state.players.get(x)?.sesso)).size === 2));
  out.forEach((x) => {
    const a = teamLevel(x.A), b = teamLevel(x.B);
    x.diff = a === null || b === null ? null : Math.abs(a - b);
  });
  return out.sort((x, y) => (x.diff ?? 99) - (y.diff ?? 99));
}
// La divisione più equilibrata che rispetta le coppie già decise (anche solo in parte), orientata su A / B
function formSplit(m) {
  const fits = (x) => m.players.every((pid) => !teamOf(m, pid) || x[teamOf(m, pid)].includes(pid));
  // tra le divisioni con differenza di livello piccola (fino a mezzo punto, o la migliore possibile)
  // si preferisce tenere insieme i compagni preferiti ed evitare le coppie che non hanno funzionato
  const all = splits(m);
  const lim = Math.max(all[0]?.diff ?? 0, 0.5);
  const bonus = (c) => (isFav(c[0], c[1]) ? 1 : 0) - (badPair(c[0], c[1]) ? 1 : 0);
  const near = (x) => x.diff === null || x.diff <= lim;
  all.sort((x, y) => Number(near(y)) - Number(near(x)) || (bonus(y.A) + bonus(y.B)) - (bonus(x.A) + bonus(x.B)) || (x.diff ?? 99) - (y.diff ?? 99));
  for (const x of all) {
    if (fits(x)) return x;
    const f = { A: x.B, B: x.A, diff: x.diff };
    if (fits(f)) return f;
  }
  return null;
}
// Scambio che equilibra meglio le coppie (almeno 0,25 di differenza in meno), oppure null
function swapSuggestion(m) {
  if (!teamsComplete(m)) return null;
  const A = teamIds(m, "A"), B = teamIds(m, "B");
  const a = teamLevel(A), b = teamLevel(B);
  if (a === null || b === null) return null;
  const cur = Math.abs(a - b);
  if (isFav(A[0], A[1]) || isFav(B[0], B[1])) return null; // non si separano i compagni preferiti
  const best = splits(m)[0];
  if (!best || best.diff === null || cur - best.diff < 0.25) return null;
  // la divisione migliore differisce da quella attuale per un giocatore per coppia
  const inA = new Set(best.A);
  const fromA = A.find((x) => !inA.has(x)), fromB = B.find((x) => inA.has(x));
  if (!fromA || !fromB) return null;
  return { fromA, fromB, diff: best.diff, cur };
}
// Ordine per il lato che manca: 0 gioca quel lato (o indifferente), 1 si adatta o non indicato, 2 solo l'altro lato
function sideRank(p, need) {
  if (!need) return 0;
  if (p.lato === need || p.lato === "X") return 0;
  if (!p.lato || p.adatta) return 1;
  return 2;
}

// Il giocatore gioca di solito in quel giorno (0 = lun) o è segnato disponibile in quella data?
function playsOnDay(p, i) {
  if ((p.giorni || []).includes(i) || lunchDays(p).includes(i)) return true; // V37: anche solo a pranzo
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

/* Statistiche per coppia (compagni) e per sfida (coppia contro coppia), in notes/pairs.
 * Ogni partita ricorda in "applied" cosa ha già registrato: a ogni modifica di voto o
 * risultato si toglie il vecchio contributo e si aggiunge il nuovo. */
const coupleKey = (ids) => pairKey(ids[0], ids[1]);
function matchupKey(A, B) {
  const a = coupleKey(A), b = coupleKey(B);
  return a < b ? { k: `${a}~${b}`, flip: false } : { k: `${b}~${a}`, flip: true };
}
// Coppia che ha vinto più set (null se pari o senza risultato)
function setsWinner(sets) {
  let a = 0, b = 0;
  (sets || []).forEach((x) => { if (x.a > x.b) a++; else if (x.b > x.a) b++; });
  return a > b ? "A" : b > a ? "B" : null;
}
// Chi ha vinto: dal punteggio se c'è, altrimenti dalla sola scelta dello staff ("ha vinto A")
const matchWinner = (m) => setsWinner(m.sets) || (m.winner === "A" || m.winner === "B" ? m.winner : null);
function statSnapshot(cur) {
  const players = [...(cur.players || [])];
  const t = cur.teams || {};
  const A = players.filter((x) => t[x] === "A"), B = players.filter((x) => t[x] === "B");
  const ok = A.length === 2 && B.length === 2;
  const v = cur.votes || {};
  const votes = ok ? { A: v.A === 1 || v.A === -1 ? v.A : 0, B: v.B === 1 || v.B === -1 ? v.B : 0 } : { A: 0, B: 0 };
  return { players, A: ok ? A : [], B: ok ? B : [], rating: cur.rating || null, winner: ok ? matchWinner(cur) : null, votes,
    lvl: ok ? levelEvidence(A, B, cur.sets, cur.rating, matchWinner(cur)) : null };
}
/* ------------------------------------------------------------------ *
 *  Livelli suggeriti dai risultati. Dal livello medio delle due coppie si
 *  ricava la quota di game attesa; il punteggio reale dice di quanti punti
 *  la coppia ha giocato sopra o sotto il previsto. La differenza si divide a
 *  metà tra i due compagni (e in negativo agli avversari). Niente cambia da
 *  solo: dopo abbastanza partite l'app propone, lo staff decide.
 * ------------------------------------------------------------------ */
const LV_SLOPE = 0.6;   // 1 punto di livello di differenza ≈ 65% dei game attesi
const LV_MIN_GAMES = 5; // partite con risultato prima di proporre un cambio
const LV_PRIOR = 3;     // prudenza: come se ci fossero 3 partite "come previsto"
const LV_WIN_SHARE = 0.6; // solo il vincitore, senza punteggio: come una vittoria normale (circa 12 game a 8)
const LV_WIN_WEIGHT = 0.5; // e conta la metà: dice meno di un punteggio vero
function levelEvidence(A, B, sets, rating, winner = null) {
  const la = teamLevel(A), lb = teamLevel(B);
  if (la === null || lb === null) return null;
  let share, wOnly = 1;
  if (sets && sets.length) {
    const ga = sets.reduce((t, x) => t + x.a, 0), gb = sets.reduce((t, x) => t + x.b, 0);
    if (ga + gb === 0) return null;
    share = Math.min(0.9, Math.max(0.1, ga / (ga + gb)));
  } else if (winner === "A" || winner === "B") {
    share = winner === "A" ? LV_WIN_SHARE : 1 - LV_WIN_SHARE;
    wOnly = LV_WIN_WEIGHT;
  } else return null;
  const implied = Math.log(share / (1 - share)) / LV_SLOPE; // differenza di livello che spiega il punteggio
  const d = Math.max(-2, Math.min(2, implied - (la - lb)));
  // il voto di equilibrio pesa: partita sbilanciata (1–2 stelle) = livelli più probabilmente sbagliati
  const w = (rating ? [1.5, 1.25, 1, 0.75, 0.5][rating - 1] : 1) * wOnly;
  const out = {};
  const r = (x) => Math.round(x * 1000) / 1000;
  A.forEach((pid) => { out[pid] = { lv: levelOf(pid), d: r(d / 2), w }; });
  B.forEach((pid) => { out[pid] = { lv: levelOf(pid), d: r(-d / 2), w }; });
  return out;
}
// Somma (o toglie) gli indizi; contano solo quelli raccolti con il livello attuale del giocatore
function applyLevels(levels, lvl, sign) {
  if (!levels || !lvl) return;
  Object.entries(lvl).forEach(([pid, e]) => {
    let a = levels[pid];
    if (!a || a.lv !== e.lv) {
      if (sign < 0) return; // il livello è già stato cambiato: quegli indizi non contano più
      a = { lv: e.lv, n: 0, w: 0, s: 0, up: 0 };
    }
    a.n += sign;
    a.w = Math.round((a.w + sign * e.w) * 1000) / 1000;
    a.s = Math.round((a.s + sign * e.w * e.d) * 1000) / 1000;
    if (e.d > 0) a.up += sign;
    if (a.n <= 0) delete levels[pid]; else levels[pid] = a;
  });
}
// {from, to, n, up} se i risultati suggeriscono un livello diverso (mezzo punto alla volta), altrimenti null
function levelSuggestion(p) {
  const a = state.levels[p.id];
  if (!a || !hasLevel(p) || Number(p.livello) !== a.lv || a.n < LV_MIN_GAMES) return null;
  if (a.skip && a.n < a.skip + 3) return null; // ignorato: si ripropone dopo altre 3 partite
  const adj = a.s / (a.w + LV_PRIOR);
  const step = Math.max(-0.5, Math.min(0.5, Math.round(adj * 2) / 2));
  const to = Math.max(0, Math.min(7, a.lv + step));
  return to === a.lv ? null : { from: a.lv, to, n: a.n, up: a.up };
}
function applyStats(st, snap, sign) {
  applyLevels(st.levels, snap.lvl, sign);
  applyPairs(st.pairs, snap.players || [], snap.rating, sign);
  const vt = snap.votes || {};
  if (!snap.A || snap.A.length !== 2 || snap.B.length !== 2 || (!snap.rating && !snap.winner && !vt.A && !vt.B)) return;
  const vote = (x, v) => { if (v === 1) x.up = (x.up || 0) + sign; if (v === -1) x.dn = (x.dn || 0) + sign; };
  const bump = (obj, k, f) => {
    const x = obj[k] || { g: 0, rn: 0, rsum: 0, w1: 0, w2: 0 };
    x.g += sign;
    if (snap.rating) { x.rn += sign; x.rsum += sign * snap.rating; }
    f(x);
    if (x.g <= 0) delete obj[k]; else obj[k] = x;
  };
  bump(st.partners, coupleKey(snap.A), (x) => { if (snap.winner === "A") x.w1 += sign; vote(x, vt.A); });
  bump(st.partners, coupleKey(snap.B), (x) => { if (snap.winner === "B") x.w1 += sign; vote(x, vt.B); });
  const { k, flip } = matchupKey(snap.A, snap.B);
  bump(st.matchups, k, (x) => {
    if (!snap.winner) return;
    if ((snap.winner === "A") !== flip) x.w1 += sign; else x.w2 += sign;
  });
}
// Statistiche delle coppie di questa partita senza il contributo della partita stessa ("già" = le altre volte)
function otherStats(m) {
  const A = teamIds(m, "A"), B = teamIds(m, "B");
  const st = { pairs: {}, partners: {}, matchups: {}, levels: null };
  [A, B].filter((x) => x.length === 2).map(coupleKey).forEach((k) => { if (state.partners[k]) st.partners[k] = { ...state.partners[k] }; });
  if (A.length === 2 && B.length === 2) { const { k } = matchupKey(A, B); if (state.matchups[k]) st.matchups[k] = { ...state.matchups[k] }; }
  if (m.applied) applyStats(st, m.applied, -1);
  return st;
}
// Precedenti tra le due coppie della partita, dal punto di vista di A
function matchupFor(m) {
  if (!teamsComplete(m)) return null;
  const A = teamIds(m, "A"), B = teamIds(m, "B");
  const { k, flip } = matchupKey(A, B);
  const x = otherStats(m).matchups[k];
  if (!x || !x.g) return null;
  return { g: x.g, avg: x.rn ? x.rsum / x.rn : null, winA: flip ? x.w2 : x.w1, winB: flip ? x.w1 : x.w2 };
}
// > 0 se in coppia con questo compagno ha giocato partite equilibrate o vinte
function partnerScore(pid, mate) {
  const x = state.partners[pairKey(pid, mate)];
  if (!x || !x.g) return 0;
  return (x.rn ? (x.rsum - 3 * x.rn) / (x.rn + 1) : 0) + (2 * x.w1 - x.g) * 0.5 / (x.g + 1) + ((x.up || 0) - (x.dn || 0)) / (x.g + 1);
}

/* ------------------------------------------------------------------ *
 *  Storico dei giocatori: tipo di partita, giorni, fasce orarie, compagni,
 *  vittorie. Si contano le partite complete (4 giocatori) già giocate.
 *  Le partite recenti si leggono dal database; quelle che la Pulizia
 *  cancella vengono prima riassunte in notes/history, così non si perdono.
 * ------------------------------------------------------------------ */
const SLOT_NAMES = { m: "mattina", p: "pomeriggio", e: "sera", n: "tarda sera" };
const WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const TYPE_NAMES = { M: "maschile", X: "misto", F: "femminile" };
const slotOf = (time) => { const h = toMin(time || "00:00") / 60; return h < 13 ? "m" : h < 18 ? "p" : h < 21 ? "e" : "n"; };
const dayIdx = (date) => (parse(date).getDay() + 6) % 7; // 0 = lunedì
const daysFrom = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const bump1 = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
function addToHistory(h, m) {
  if (!m.players || seats(m) < 4) return; // partita non completa: probabilmente non giocata
  const day = dayIdx(m.date), slot = slotOf(m.time);
  const win = teamsComplete(m) ? matchWinner(m) : null;
  m.players.forEach((pid) => {
    const x = h[pid] || (h[pid] = { n: 0, t: {}, d: {}, s: {}, hm: {}, dt: {}, mates: {}, w: 0, l: 0, first: m.date, last: m.date });
    x.n++;
    bump1(x.t, m.type); bump1(x.d, day); bump1(x.s, slot);
    // orario preciso di inizio, e giorno + orario ("1|19:30" = martedì alle 19:30)
    if (m.time) { bump1(x.hm || (x.hm = {}), m.time); bump1(x.dt || (x.dt = {}), `${day}|${m.time}`); }
    if (m.date > x.last) x.last = m.date;
    if (m.date < x.first) x.first = m.date;
    const t = teamOf(m, pid);
    if (!t) return;
    const mate = teamIds(m, t).find((o) => o !== pid);
    if (mate) bump1(x.mates, mate);
    if (win) { if (win === t) x.w++; else x.l++; }
  });
}
function mergeHist(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const out = { n: a.n + b.n, t: { ...a.t }, d: { ...a.d }, s: { ...a.s }, hm: { ...a.hm }, dt: { ...a.dt }, mates: { ...a.mates }, w: (a.w || 0) + (b.w || 0), l: (a.l || 0) + (b.l || 0),
    first: a.first < b.first ? a.first : b.first, last: a.last > b.last ? a.last : b.last };
  ["t", "d", "s", "hm", "dt", "mates"].forEach((k) => Object.entries(b[k] || {}).forEach(([kk, v]) => bump1(out[k], kk, v)));
  return out;
}
// Partite iniziate entro un'ora da "time" (e, se indicato, in quel giorno della settimana)
function nearTime(h, time, day = null) {
  const t0 = toMin(time);
  const src = day === null ? h.hm : h.dt;
  return Object.entries(src || {}).reduce((n, [k, v]) => {
    const [d, t] = day === null ? [null, k] : k.split("|");
    return n + ((day === null || Number(d) === day) && Math.abs(toMin(t) - t0) <= 60 ? v : 0);
  }, 0);
}
// Fascia di 2 ore con più partite: {from, to, n} (es. dalle 19 alle 21)
function peakWindow(h) {
  const byHour = Array(24).fill(0);
  Object.entries(h.hm || {}).forEach(([t, v]) => { byHour[Math.floor(toMin(t) / 60)] += v; });
  let best = null;
  for (let i = 0; i < 23; i++) {
    const n = byHour[i] + byHour[i + 1];
    if (!best || n > best.n || (n === best.n && byHour[i] > byHour[best.from])) best = { from: i, to: i + 2, n };
  }
  if (!best || !best.n) return null;
  if (!byHour[best.to - 1]) best.to--; // tutte nella stessa ora
  return { ...best, byHour };
}
const playerHistory = (pid) => mergeHist((state.history.players || {})[pid], state.liveHist[pid]);
const pct = (k, n) => Math.round((100 * k) / n);
// Le voci più frequenti di un conteggio, dalla più alta
const topOf = (o, nMax = 3) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, nMax);

/* Consigliati per una partita: tra i compatibili, chi ha livello vicino, gioca di solito
 * quel giorno, a quell'ora e quel tipo di partita, non gioca da un po' o è compagno
 * preferito di chi c'è già. Cambia solo l'ordine: chi entra lo decide la compatibilità. */
function recommendFor(m, p, weekLoad = 0) {
  if (habitFit(m, p) === "no") return null;
  if (awayOn(p, m.date)) return null; // V39: assente / infortunato / fuori sede non si consiglia
  let score = 0;
  const why = [];
  const lv = matchLevel(m);
  if (lv !== null && hasLevel(p)) {
    const d = Math.abs(Number(p.livello) - lv);
    if (d <= 1) score += 3 * (1 - d);
    if (d <= 0.5) why.push({ w: 3 * (1 - d), t: `livello ${fmtLevel(p.livello)}` });
  }
  const a = getAvail(m.date, p.id);
  if (a && a.status === "available") { score += 2; why.push({ w: 2, t: "ha dato disponibilità" }); }
  else if (habitFit(m, p) === "yes") { score += 1; why.push({ w: 1, t: "di solito libero a quell'ora" }); }
  const h = playerHistory(p.id);
  if (h && h.n >= 3) {
    // stesso giorno e orario (entro un'ora) almeno 2 volte vale di più; poi l'orario, poi il giorno
    const day = dayIdx(m.date), when = m.time.replace(":", ".");
    const same = h.dt ? nearTime(h, m.time, day) : 0, atTime = h.hm ? nearTime(h, m.time) : 0;
    const dayOk = (h.d[day] || 0) / h.n >= 0.3;
    if (same >= 2) { score += 2.5; why.push({ w: 2.5, t: `ha già giocato ${same} volte il ${WEEKDAYS[day]} verso le ${when}` }); }
    else if (h.hm && atTime / h.n >= 0.4) { score += 1.5 + (dayOk ? 0.5 : 0); why.push({ w: 1.5, t: `gioca spesso verso le ${when}` + (dayOk ? ` e di ${WEEKDAYS[day]}` : "") }); }
    else if (!h.hm && (h.s[slotOf(m.time)] || 0) / h.n >= 0.4) { score += 1; why.push({ w: 1, t: `gioca spesso di ${SLOT_NAMES[slotOf(m.time)]}` }); }
    else if (dayOk) { score += 1; why.push({ w: 1, t: `gioca spesso il ${WEEKDAYS[day]}` }); }
    if ((h.t[m.type] || 0) / h.n >= 0.5) { score += 1; why.push({ w: 1, t: `gioca spesso il ${TYPE_NAMES[m.type]}` }); }
  }
  if (h && h.last) {
    const days = daysFrom(h.last, m.date);
    if (days >= 10) { const b = Math.min(2, (days - 7) / 7); score += b; why.push({ w: b + 0.5, t: `non gioca da ${days} giorni` }); }
  }
  const fav = m.players.find((x) => isFav(p.id, x));
  if (fav) { score += 2; why.push({ w: 2.5, t: `preferito di ${state.players.get(fav)?.cognome}` }); }
  if (weekLoad) score -= 0.75 * weekLoad; // già in partita questa settimana: si fa spazio agli altri
  return { score, why: why.sort((x, y) => y.w - x.w).slice(0, 3).map((x) => x.t) };
}
const REC_MAX = 3, REC_MIN_SCORE = 3;

/* Consigliati per un giorno (vista espansa, nessuna partita selezionata): chi ha dato
 * disponibilità, chi gioca spesso quel giorno, chi di solito gioca ogni settimana ma
 * questa settimana non ancora. Chi è già in partita quel giorno o è indisponibile è già fuori. */
const DAY_REC_MAX = 5, DAY_REC_MIN = 2;
function recommendForDay(date, p, weekLoad = 0) {
  if (awayOn(p, date)) return { score: -99, why: [] }; // V39
  let score = 0;
  const why = [];
  const day = dayIdx(date);
  const a = getAvail(date, p.id);
  if (a && a.status === "available") { score += 2.5; why.push({ w: 3, t: "ha dato disponibilità" }); }
  else if ((p.giorni || []).includes(day) || lunchDays(p).includes(day)) { score += 1; why.push({ w: 1, t: `di solito libero il ${WEEKDAYS[day]}` }); }
  const h = playerHistory(p.id);
  if (h && h.n >= 3) {
    const k = h.d[day] || 0;
    if (k >= 2 && k / h.n >= 0.3) { const b = 1 + Math.min(1.5, k / h.n * 2); score += b; why.push({ w: b, t: `gioca spesso il ${WEEKDAYS[day]} (${k} volte)` }); }
    const perWeek = h.n / Math.max(1, daysFrom(h.first, h.last) / 7);
    if (!weekLoad && perWeek >= 0.6 && daysFrom(h.last, todayStr) <= 90) {
      score += 2;
      why.push({ w: 2.5, t: perWeek >= 1.5 ? `di solito ${Math.round(perWeek)} a settimana, questa ancora no` : "di solito gioca ogni settimana, questa ancora no" });
    }
  }
  if (weekLoad) score -= 0.5 * weekLoad; // già in partita in un altro giorno: un po' più in basso (chi ha dato disponibilità resta consigliato)
  return { score, why: why.sort((x, y) => y.w - x.w).slice(0, 2).map((x) => x.t) };
}
function topDayRecs(date, arr) {
  const load = new Map();
  state.matches.forEach((x) => x.players.forEach((id) => load.set(id, (load.get(id) || 0) + 1)));
  // chi è già stato contattato per una partita di quel giorno resta in elenco ma non tra i consigliati
  const contacted = new Set(state.matches.filter((x) => x.date === date).flatMap((x) => x.contacted || []));
  return new Map(arr.filter((p) => !contacted.has(p.id)).map((p) => [p, recommendForDay(date, p, load.get(p.id) || 0)]).filter(([, r]) => r.score >= DAY_REC_MIN)
    .sort((a, b) => b[1].score - a[1].score || byName(a[0], b[0])).slice(0, DAY_REC_MAX).map(([p, r]) => [p.id, r.why]));
}
// I migliori (al massimo 3) tra i candidati, come Map id -> motivi
function topRecs(m, arr) {
  if (!m || seats(m) >= 4) return new Map();
  const load = new Map();
  state.matches.forEach((x) => x.players.forEach((id) => load.set(id, (load.get(id) || 0) + 1)));
  return new Map(arr.map((p) => [p, recommendFor(m, p, load.get(p.id) || 0)]).filter(([, r]) => r && r.score >= REC_MIN_SCORE)
    .sort((a, b) => b[1].score - a[1].score).slice(0, REC_MAX).map(([p, r]) => [p.id, r.why]));
}

/* ------------------------------------------------------------------ *
 *  Compagni: p.compagni = [id] scelti dallo staff (sempre reciproci).
 *  In più l'app ricava dalle partite in coppia con chi si trova bene o male;
 *  quella parte si aggiorna da sola, i preferiti cambiano solo a mano.
 * ------------------------------------------------------------------ */
const favOf = (p) => (Array.isArray(p?.compagni) ? p.compagni.filter((id) => id !== p.id && state.players.has(id)) : []);
const isFav = (a, b) => a !== b && (favOf(state.players.get(a)).includes(b) || favOf(state.players.get(b)).includes(a));
// Quanto è andata bene la coppia: pollici, vittorie, voto di equilibrio
function partnerFit(x) {
  return (x.up || 0) - (x.dn || 0) + (2 * (x.w1 || 0) - x.g) * 0.5 + (x.rn ? (x.rsum / x.rn - 3) / 2 : 0);
}
// Coppia che non ha funzionato: almeno 2 pollici giù, più dei pollici su
function badPair(a, b) {
  const x = state.partners[pairKey(a, b)];
  return x && (x.dn || 0) >= 2 && x.dn > (x.up || 0) ? x : null;
}
function learnedPartners(pid) {
  const good = [], bad = [];
  state.players.forEach((o) => {
    if (o.id === pid) return;
    const x = state.partners[pairKey(pid, o.id)];
    if (!x || !x.g) return;
    const fit = partnerFit(x);
    if (badPair(pid, o.id) || (x.g >= 2 && fit <= -1)) bad.push({ p: o, x, fit });
    else if (x.g >= 2 && fit > 0.5) good.push({ p: o, x, fit });
  });
  good.sort((a, b) => b.fit - a.fit || byName(a.p, b.p));
  bad.sort((a, b) => a.fit - b.fit || byName(a.p, b.p));
  return { good: good.slice(0, 6), bad: bad.slice(0, 6) };
}
const partnerSummary = (x) => [`${x.g} insieme`, x.up ? `👍 ${x.up}` : "", x.dn ? `👎 ${x.dn}` : "",
  x.w1 ? `${x.w1} vint${x.w1 === 1 ? "a" : "e"}` : ""].filter(Boolean).join(" · ");
// Preferiti reciproci: si scrive su tutti e due i giocatori
function setFav(pid, other, on) {
  const b = writeBatch(db);
  const op = on ? arrayUnion : arrayRemove;
  b.update(doc(db, "players", pid), { compagni: op(other) });
  b.update(doc(db, "players", other), { compagni: op(pid) });
  return run(() => b.commit());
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
  const ok = await saveResult(m, (cur) => ({ rating: (cur.rating || null) === r ? null : r }));
  if (ok) toast("Voto salvato");
}

// Aggiorna voto e/o set della partita e, nella stessa transazione, le statistiche
function saveResult(m, change) {
  return run(() => runTransaction(db, async (tx) => {
    const ms = await tx.get(matchRef(m.id));
    const ps = await tx.get(pairsRef);
    if (!ms.exists()) return;
    const cur = ms.data();
    const upd = change(cur);
    const old = cur.applied || { players: cur.ratedPlayers || [], A: [], B: [], rating: cur.rating || null, winner: null };
    const next = statSnapshot({ ...cur, ...upd });
    const x = ps.exists() ? ps.data() : {};
    const st = { pairs: x.pairs || {}, partners: x.partners || {}, matchups: x.matchups || {}, levels: x.levels || {} };
    applyStats(st, old, -1); // toglie il contributo precedente
    applyStats(st, next, +1);
    tx.set(pairsRef, { ...st, updatedAt: serverTimestamp() });
    tx.update(matchRef(m.id), { ...upd, applied: next, ratedPlayers: next.rating ? next.players : [] });
  }));
}

/* Risultato: set come [{a, b}] (game della coppia A e della coppia B) */
let scoreMatchId = null;
function openScoreDialog(m) {
  scoreMatchId = m.id;
  const f = $("score-form");
  f.reset();
  const names = (t) => teamIds(m, t).map((x) => state.players.get(x)?.cognome || "?").join(" – ");
  $("score-sub").textContent = `${capFirst(fmtLong.format(parse(m.date)))} · ${m.time}`;
  $("score-a").textContent = `A: ${names("A")}`;
  $("score-b").textContent = `B: ${names("B")}`;
  (m.sets || []).forEach((x, i) => { if (i < 3) { f.elements[`a${i}`].value = x.a; f.elements[`b${i}`].value = x.b; } });
  const w = matchWinner(m);
  f.querySelectorAll('input[name="win"]').forEach((r) => { r.checked = r.value === w; });
  $("score-clear").hidden = !w && !(m.sets && m.sets.length);
  $("score-error").textContent = "";
  f.querySelectorAll("input").forEach((i) => i.classList.remove("invalid"));
  $("score-dialog").showModal();
  (f.querySelector('input[name="win"]:checked') || f.elements.a0).focus();
}
// legge i set; null (con messaggio sul campo) se qualcosa non va
function readSets() {
  const f = $("score-form");
  const sets = [];
  const err = (msg, ...inputs) => {
    $("score-error").textContent = msg;
    inputs.forEach((i) => i.classList.add("invalid"));
    inputs[0].focus();
    return null;
  };
  f.querySelectorAll("input").forEach((i) => i.classList.remove("invalid"));
  $("score-error").textContent = "";
  for (let i = 0; i < 3; i++) {
    const ia = f.elements[`a${i}`], ib = f.elements[`b${i}`];
    const va = ia.value.trim(), vb = ib.value.trim();
    if (!va && !vb) continue;
    if (!va || !vb) return err(`${i + 1}° set: scrivi i game di entrambe le coppie`, va ? ib : ia);
    const a = Number(va), b = Number(vb);
    if (![a, b].every((x) => Number.isInteger(x) && x >= 0 && x <= 7)) return err(`${i + 1}° set: i game vanno da 0 a 7`, ia, ib);
    if (a === b) return err(`${i + 1}° set: un set non può finire in parità`, ia, ib);
    sets.push({ a, b });
  }
  return sets; // può essere vuoto: basta il vincitore
}
$("score-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = matchById(scoreMatchId);
  const sets = readSets();
  if (!m || !sets) return;
  const f = $("score-form");
  const picked = f.querySelector('input[name="win"]:checked')?.value || null;
  const fromSets = setsWinner(sets);
  if (fromSets && picked && fromSets !== picked) {
    $("score-error").textContent = `Il punteggio dice che ha vinto la coppia ${fromSets}: correggi i set o il vincitore`;
    return;
  }
  const winner = fromSets || picked;
  if (!winner) {
    $("score-error").textContent = sets.length ? "Set pari: scegli chi ha vinto" : "Scegli chi ha vinto (il punteggio è facoltativo)";
    f.querySelector('input[name="win"]').focus();
    return;
  }
  if (await saveResult(m, () => ({ sets, winner }))) { $("score-dialog").close(); toast(sets.length ? "Risultato salvato" : `Vittoria della coppia ${winner} salvata`); }
});
$("score-clear").addEventListener("click", async () => {
  const m = matchById(scoreMatchId);
  if (m && await saveResult(m, () => ({ sets: [], winner: null }))) { $("score-dialog").close(); toast("Risultato cancellato"); }
});
/* ------------------------------------------------------------------ *
 *  Nota della partita (solo per lo staff, mai nel messaggio WhatsApp)
 *  match.nota = testo, notaBy = uid di chi l'ha scritta, notaAt = ms
 *  "Letta" è ricordato nel browser: matchId -> notaAt già visto.
 * ------------------------------------------------------------------ */
const NOTE_SEEN_STORE = "padel-note-seen-v1";
let noteSeen = {};
try { noteSeen = JSON.parse(localStorage.getItem(NOTE_SEEN_STORE) || "{}") || {}; } catch { /* ignora */ }
function markNoteSeen(m) {
  if (!m.nota || (noteSeen[m.id] || 0) >= (m.notaAt || 0)) return;
  noteSeen[m.id] = m.notaAt || Date.now();
  // si tengono solo le partite ancora in vista o recenti (al massimo 300 voci)
  const keys = Object.keys(noteSeen);
  if (keys.length > 300) keys.sort((a, b) => noteSeen[a] - noteSeen[b]).slice(0, keys.length - 300).forEach((k) => delete noteSeen[k]);
  try { localStorage.setItem(NOTE_SEEN_STORE, JSON.stringify(noteSeen)); } catch { /* ignora */ }
}
// nuova = scritta o cambiata da un altro collaboratore e non ancora aperta qui
const noteUnread = (m) => !!m.nota && !!m.notaBy && m.notaBy !== auth.currentUser?.uid && (noteSeen[m.id] || 0) < (m.notaAt || 0);
const fmtHM = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" });
const fmtDM = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short" });
function noteWhen(ts) {
  if (!ts) return "";
  const d = new Date(ts), day = fmt(d);
  const when = day === todayStr ? "oggi" : day === fmt(addDays(new Date(), -1)) ? "ieri" : fmtDM.format(d);
  return `${when} ${fmtHM.format(d)}`;
}
const noteAuthor = (m) => [state.collab[m.notaBy]?.name, noteWhen(m.notaAt)].filter(Boolean).join(", ");

let noteMatchId = null;
function openNoteDialog(m) {
  noteMatchId = m.id;
  $("note-sub").textContent = `${capFirst(fmtLong.format(parse(m.date)))} · ${m.time}`;
  $("note-text").value = m.nota || "";
  $("note-meta").textContent = m.nota ? `Scritta da ${noteAuthor(m)}` : "";
  $("note-meta").hidden = !m.nota;
  $("note-delete").hidden = !m.nota;
  $("note-dialog").showModal();
  const ta = $("note-text");
  // al telefono, se c'è già una nota, niente tastiera: prima la si legge
  if (!(isMobile() && m.nota)) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; }
  else { const d = $("note-dialog"); d.tabIndex = -1; d.focus(); }
  if (noteUnread(m)) { markNoteSeen(m); render(); }
}
$("note-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = matchById(noteMatchId);
  if (!m) { $("note-dialog").close(); return; }
  const text = $("note-text").value.trim();
  if (!text) { if (m.nota) await deleteNote(m); $("note-dialog").close(); return; }
  if (text === (m.nota || "")) { $("note-dialog").close(); return; }
  const me = auth.currentUser.uid, at = Date.now();
  const ok = await run(() => updateDoc(matchRef(m.id), { nota: text, notaBy: me, notaAt: at }));
  if (!ok) return;
  markNoteSeen({ id: m.id, nota: text, notaAt: at });
  $("note-dialog").close();
  // avviso solo a chi è menzionato per la prima volta in questa nota
  const before = mentionsIn(m.nota);
  const added = [...mentionsIn(text)].filter((uid) => !before.has(uid) && uid !== me);
  if (added.length) {
    offerNotify(added, "Hai menzionato");
    pushNotifs(added, (uid) => ({ kind: "match", matchId: m.id, date: m.date, time: m.time, text: mentionSnippet(text, uid) }));
  } else toast("Nota salvata");
});
async function deleteNote(m) {
  const old = { nota: m.nota, notaBy: m.notaBy, notaAt: m.notaAt };
  const ok = await run(() => updateDoc(matchRef(m.id), { nota: deleteField(), notaBy: deleteField(), notaAt: deleteField() }));
  if (ok) undoToast("Nota eliminata", () => updateDoc(matchRef(m.id), old));
}
$("note-delete").addEventListener("click", async () => {
  const m = matchById(noteMatchId);
  $("note-dialog").close();
  if (m && m.nota) await deleteNote(m);
});
attachMentions($("note-text"));

// passa da sola al campo successivo dopo la cifra
$("score-form").addEventListener("input", (e) => {
  const i = e.target;
  // si sta correggendo: via l'errore mostrato
  $("score-error").textContent = "";
  $("score-form").querySelectorAll("input.invalid").forEach((x) => x.classList.remove("invalid"));
  if (i.name === "win") return;
  // il vincitore segue il punteggio man mano che lo si scrive
  const f = $("score-form");
  const typed = [0, 1, 2].map((k) => ({ a: f.elements[`a${k}`].value.trim(), b: f.elements[`b${k}`].value.trim() }))
    .filter((x) => x.a !== "" && x.b !== "").map((x) => ({ a: Number(x.a), b: Number(x.b) }));
  const w = setsWinner(typed);
  if (w) f.querySelectorAll('input[name="win"]').forEach((r) => { r.checked = r.value === w; });
  if (i.tagName !== "INPUT" || !/^\d$/.test(i.value)) return;
  const all = [...$("score-form").querySelectorAll('input:not([name="win"])')];
  const next = all[all.indexOf(i) + 1];
  if (next) next.focus();
});

/* ------------------------------------------------------------------ *
 *  WhatsApp
 * ------------------------------------------------------------------ */
// logo WhatsApp (tracciato da Simple Icons, licenza CC0)
const WA_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>';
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

// Nei messaggi WhatsApp ci si rivolge al giocatore con il nickname, se c'è
const waName = (p) => (p.nickname || "").trim() || p.nome;
// es. "Ciao Marchino! Misto Lunedì 30 ore 20:00?" (maschile e femminile: "Partita"; oggi e domani per nome)
const fmtWeekdayFull = new Intl.DateTimeFormat("it-IT", { weekday: "long" });
function inviteText(p, m) {
  const d = parse(m.date);
  const now = new Date(); // calcolato ogni volta: l'app può restare aperta oltre la mezzanotte
  const when = m.date === fmt(now) ? "Oggi" : m.date === fmt(addDays(now, 1)) ? "Domani"
    : `${capFirst(fmtWeekdayFull.format(d))} ${d.getDate()}`;
  return `Ciao ${waName(p)}! ${m.type === "X" ? "Misto" : "Partita"} ${when} ore ${m.time}?`;
}

function waLink(p, m) {
  const n = waNumber(p.telefono);
  return `https://wa.me/${n}` + (m ? `?text=${encodeURIComponent(inviteText(p, m))}` : "");
}

/* Come aprire WhatsApp (scelta salvata su questo PC):
 *  - "app": WhatsApp Desktop/telefono con il link whatsapp:// → nessuna scheda nel browser
 *  - "web": WhatsApp Web, sempre nella stessa scheda (non se ne accumulano altre) */
const WA_MODE_STORE = "padel-wa-mode";
let waMode = "app";
try { waMode = localStorage.getItem(WA_MODE_STORE) || "app"; } catch { /* ignora */ }

function openWhatsApp(number, text = "") {
  const q = `phone=${number}` + (text ? `&text=${encodeURIComponent(text)}` : "");
  if (waMode === "web") {
    const w = window.open(`https://web.whatsapp.com/send?${q}`, "padel-whatsapp");
    if (w) w.focus();
  } else {
    window.location.href = `whatsapp://send?${q}`;
  }
}

// Menu sull'email in alto: scelta del modo di apertura
$("user-email").addEventListener("click", (e) => openWaModeMenu(e.currentTarget));
function openWaModeMenu(anchor) {
  const set = (mode) => {
    waMode = mode;
    try { localStorage.setItem(WA_MODE_STORE, mode); } catch { /* ignora */ }
    toast(mode === "app" ? "WhatsApp si aprirà nell'app installata" : "WhatsApp si aprirà in WhatsApp Web");
  };
  openMenu(anchor, [
    { icon: "smartphone", checked: waMode === "app", label: "WhatsApp: app installata", onClick: () => set("app") },
    { icon: "language", checked: waMode === "web", label: "WhatsApp: WhatsApp Web", onClick: () => set("web") },
  ], { title: "Come aprire WhatsApp", titlePc: true });
}

// Messaggio da incollare nei gruppi (*grassetto* e _corsivo_ sono la formattazione di WhatsApp)
function matchText(m) {
  const t = TYPES[m.type] || TYPES.X;
  const found = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const pool = { M: found.filter((p) => p.sesso === "M"), F: found.filter((p) => p.sesso === "F") };
  const order = [...Array(t.need.M).fill("M"), ...Array(t.need.F).fill("F")];
  // un rigo per posto: i posti liberi restano "🎾" vuoti; con le coppie definite, A contro B
  let rows;
  if (m.players.some((pid) => teamOf(m, pid)) && !unassigned(m).length) {
    const line = (t) => {
      const ids = teamIds(m, t);
      return [...ids.map((x) => { const p = state.players.get(x); return p ? `🎾 ${p.nome} ${p.cognome}` : "🎾"; }),
        ...Array(2 - ids.length).fill("🎾")];
    };
    rows = [...line("A"), "🆚", ...line("B")];
  } else {
    rows = order.map((sx) => {
      const p = pool[sx].shift();
      return p ? `🎾 ${p.nome} ${p.cognome}` : "🎾";
    });
  }
  guestsOf(m).forEach((g) => { const i = rows.indexOf("🎾"); if (i >= 0) rows[i] = `🎾 ${g}`; }); // V40: l'ospite occupa un posto, col nome scritto
  const free = freeSeats(m);
  const lines = [
    free ? "🟢 *PARTITA APERTA* 🟢" : "🔴 *PARTITA CHIUSA* 🔴",
    `📅 ${capFirst(fmtLong.format(parse(m.date)))}`,
    `🕙 Ore ${m.time}`,
    `👥 Partita ${t.adj}`,
  ];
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
  const cur = rawAvail(date, pid);
  let from = "", to = "", pranzo = false;
  if (status === "available") {
    if (win === "keep") { if (cur && cur.status === "available") { from = cur.from || ""; to = cur.to || ""; pranzo = !!cur.pranzo; } }
    else { from = win.from || ""; to = win.to || ""; pranzo = !!win.pranzo; }
    // V37b: «pranzo» = oltre alla fascia è libero anche 13–15; fascia vuota + pranzo = tutto il giorno compreso il pranzo (il «solo pranzo» è già 13:00–15:00 dal dialog)
  }
  b.set(availRef(date, pid), { date, playerId: pid, status, from, to, ...(pranzo ? { pranzo: true } : {}) });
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
  document.body.classList.add("is-dragging"); // V20: durante il trascinamento le pastiglie a zero delle testate compatte ricompaiono (sono bersagli)
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", pid);
  requestAnimationFrame(() => node.classList.add("dragging"));
}
function clearDropClasses() {
  document.querySelectorAll(".over, .drop-ok, .drop-no").forEach((n) => n.classList.remove("over", "drop-ok", "drop-no"));
}
function endDrag() {
  state.dragging = null;
  document.body.classList.remove("is-dragging"); // V20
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
  const ok = await run(() => b.commit());
  return ok;
}

// team: coppia scelta ("A"/"B"); senza, la coppia viene scelta da sola se c'è posto
async function dropOnMatch(d, m, team = null) {
  const { pid, from } = d;
  // dentro la stessa partita: cambia solo la coppia
  if (from.kind === "match" && from.matchId === m.id) return team ? moveToTeam(m, pid, team) : false;
  const chk = checkJoin(pid, m, from.kind === "match" ? from.matchId : null);
  if (!chk.ok) { if (!chk.same) toast(chk.reason); return false; }
  if (team) {
    const tc = teamCheck(m, pid, team);
    if (!tc.ok) { toast(tc.reason); return false; }
  }
  const t = team || (hasTeams(m) ? autoTeam(m, pid) : null);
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
  const cur = rawAvail(m.date, pid);
  if (!cur || cur.status !== "available") bSetAvail(b, m.date, pid, "available", "keep");
  // se era tra i contattati di questa partita, ora è un giocatore confermato
  // chi arriva dai contattati di questa stessa partita resta segnato: si può rimettere tra i contattati
  const fromCt = from.kind === "contacted" && from.matchId === m.id;
  b.update(matchRef(m.id), { players: arrayUnion(pid), contacted: arrayRemove(pid), [`teams.${pid}`]: t || deleteField(),
    ctConfirmed: fromCt ? arrayUnion(pid) : arrayRemove(pid) });
  const ok = await run(() => b.commit());
  const tr = trainingOf(m.date, pid);
  if (ok && tr) {
    const p = state.players.get(pid);
    toast(`Attenzione: ${p ? p.nome : "il giocatore"} si allena quel giorno alle ${tr.time}${squadById(tr.squadId) ? ` (${squadById(tr.squadId).name})` : ""}`, 5000);
  } else if (ok && awayOn(state.players.get(pid), m.date)) { // V39: aggiunto a mano, ma è fuori sede / assente / infortunato quel giorno: avviso morbido, niente blocco
    const p = state.players.get(pid);
    toast(`Attenzione: ${p.nome} ${p.cognome} — ${awayOn(p, m.date).txt.replace(/^./, (c) => c.toLowerCase())}`, 5000);
  } else if (cur && cur.status === "available") {
    if (!winsFit(availWindows(cur), toMin(m.time))) { // V37: dentro la fascia o dentro il pranzo
      toast("Attenzione: la partita è fuori dalla fascia oraria indicata dal giocatore");
    }
  }
  return ok;
}

// Lista dei contattati di una partita: non cambia la disponibilità del giocatore
async function dropOnContacted(d, m) {
  const { pid, from } = d;
  // dalla partita ai suoi stessi contattati: messo in partita per errore, torna in attesa di risposta
  if (from.kind === "match" && from.matchId === m.id) return backToContacted(m, pid);
  const chk = checkContact(pid, m);
  if (!chk.ok) { if (!chk.same) toast(chk.reason); return false; }
  const b = writeBatch(db);
  if (from.kind === "match") {
    const src = matchById(from.matchId);
    if (src) b.update(matchRef(src.id), { players: arrayRemove(pid) });
  } else if (from.kind === "contacted" && from.matchId !== m.id) {
    b.update(matchRef(from.matchId), { contacted: arrayRemove(pid) });
  }
  b.update(matchRef(m.id), { contacted: arrayUnion(pid) });
  const ok = await run(() => b.commit());
  return ok;
}

/* Coppie: spostare, scambiare, formare */
async function moveToTeam(m, pid, t) {
  if (teamOf(m, pid) === t) return false;
  const chk = teamCheck(m, pid, t);
  if (!chk.ok) { toast(chk.reason); return false; }
  return run(() => updateDoc(matchRef(m.id), { [`teams.${pid}`]: t }));
}
function swapPlayers(m, a, b) {
  const ta = teamOf(m, a), tb = teamOf(m, b);
  return run(() => updateDoc(matchRef(m.id), { [`teams.${a}`]: tb, [`teams.${b}`]: ta }));
}
function applySplit(m, { A, B }) {
  const upd = {};
  A.forEach((x) => { upd[`teams.${x}`] = "A"; });
  B.forEach((x) => { upd[`teams.${x}`] = "B"; });
  return run(() => updateDoc(matchRef(m.id), upd));
}
// "Dividi in coppie": la divisione più equilibrata per livello, poi si cambia con ⇄
async function splitTeams(m) {
  const fs = formSplit(m);
  if (!fs) { toast("Servono 4 giocatori compatibili per formare le coppie"); return; }
  if (await applySplit(m, fs)) toast("Coppie formate, le più equilibrate per livello: con ⇄ puoi cambiarle", 4000);
}
// "Togli le coppie": torna all'elenco; risultato e pollici delle coppie si tolgono (con Annulla)
async function clearTeams(m) {
  const prev = { teams: { ...(m.teams || {}) }, sets: m.sets || [], winner: m.winner || null, votes: { ...(m.votes || {}) } };
  const ok = await saveResult(m, () => ({ teams: {}, sets: [], winner: null, votes: {} }));
  if (!ok) return;
  undoToast(`Coppie tolte dalla partita delle ${m.time}`, async () => {
    if (!matchById(m.id)) throw new Error("la partita non c'è più");
    await saveResult(m, () => prev);
  });
}
// Pollice su / giù per la coppia t (di nuovo lo stesso = lo toglie)
async function voteTeam(m, t, v) {
  await saveResult(m, (cur) => {
    const votes = { ...(cur.votes || {}) };
    if (votes[t] === v) delete votes[t]; else votes[t] = v;
    return { votes };
  });
}
// Pulsante ⇄ su un giocatore in coppia: va nell'altra se c'è posto, altrimenti si sceglie con chi scambiarlo
function moveOrSwap(anchor, m, pid) {
  const t = teamOf(m, pid), o = otherTeam(t);
  if (teamCheck(m, pid, o).ok) { moveToTeam(m, pid, o); return; }
  const me = state.players.get(pid);
  const cands = teamIds(m, o).filter((x) => m.type !== "X" || state.players.get(x)?.sesso === me?.sesso);
  openMenu(anchor, cands.map((x) => ({
    icon: "swap_horiz", label: `Scambia con ${fullName(state.players.get(x))}`, onClick: () => swapPlayers(m, pid, x),
  })), { title: "Scambia con", titlePc: true });
}

/* Rimozioni con "Annulla": si ricorda com'era prima e lo rimette su richiesta */
const fullName = (p) => (p ? `${p.nome} ${p.cognome}` : "Il giocatore");
const tolto = (p) => (p && p.sesso === "F" ? "tolta" : "tolto");

async function removeFromMatch(m, pid) {
  const p = state.players.get(pid);
  if (!(await run(() => updateDoc(matchRef(m.id), { players: arrayRemove(pid), ctConfirmed: arrayRemove(pid) })))) return;
  undoToast(`${fullName(p)} ${tolto(p)} dalla partita delle ${m.time}`, async () => {
    const cur = matchById(m.id);
    if (!cur) throw new Error("la partita non c'è più");
    if (seats(cur) >= 4) throw new Error("nel frattempo la partita è stata completata");
    await updateDoc(matchRef(m.id), { players: arrayUnion(pid) });
  });
}

async function removeFromContacted(m, pid) {
  const p = state.players.get(pid);
  if (!(await run(() => updateDoc(matchRef(m.id), { contacted: arrayRemove(pid) })))) return;
  undoToast(`${fullName(p)} ${tolto(p)} dai contattati delle ${m.time}`, async () => {
    if (!matchById(m.id)) throw new Error("la partita non c'è più");
    await updateDoc(matchRef(m.id), { contacted: arrayUnion(pid) });
  });
}

// Contattato che risponde "non ci sono": resta tra i contattati (la traccia che gli si è scritto) ma segnato
// non disponibile per il giorno, quindi per tutte le partite di quel giorno diventa «ha detto no» (V27). Si può annullare.
async function contactedNotAvailable(m, pid) {
  const p = state.players.get(pid);
  const prevAvail = rawAvail(m.date, pid) ? { ...rawAvail(m.date, pid) } : null;
  const b = writeBatch(db);
  bSetAvail(b, m.date, pid, "unavailable"); // V27: i contattati non si toccano
  if (!(await run(() => b.commit()))) return;
  undoToast(`${fullName(p)} non c'è ${fmtLong.format(parse(m.date))}: ha detto no`, async () => {
    const u = writeBatch(db);
    if (prevAvail) u.set(availRef(m.date, pid), prevAvail); else u.delete(availRef(m.date, pid));
    await u.commit();
  });
}
// Contattato che risponde "ci sono": entra nella partita (stesse regole del trascinamento)
async function contactedConfirm(m, pid) {
  const p = state.players.get(pid);
  if (!(await dropOnMatch({ pid, from: { kind: "contacted", matchId: m.id } }, m))) return false; // V41: restituisce l'esito
  undoToast(`${fullName(p)} in partita alle ${m.time}`, async () => { await backToContacted(m, pid, true); });
  return true;
}
// Messo in partita per errore: esce dalla partita (e dalla coppia) e torna tra i contattati, in attesa di risposta
const wasContacted = (m, pid) => (m.ctConfirmed || []).includes(pid);
async function backToContacted(m, pid, quiet = false) {
  const p = state.players.get(pid);
  const team = teamOf(m, pid);
  const upd = { players: arrayRemove(pid), contacted: arrayUnion(pid), ctConfirmed: arrayRemove(pid), [`teams.${pid}`]: deleteField() };
  if (quiet) { await updateDoc(matchRef(m.id), upd); return true; } // annullamento: gli errori li mostra già l'avviso
  if (!(await run(() => updateDoc(matchRef(m.id), upd)))) return false;
  undoToast(`${fullName(p)} di nuovo tra i contattati delle ${m.time}`, async () => {
    const cur = matchById(m.id);
    if (!cur) throw new Error("la partita non c'è più");
    if (seats(cur) >= 4) throw new Error("nel frattempo la partita è stata completata");
    await updateDoc(matchRef(m.id), { players: arrayUnion(pid), contacted: arrayRemove(pid), ctConfirmed: arrayUnion(pid),
      ...(team ? { [`teams.${pid}`]: team } : {}) });
  });
  return true;
}
const backToCtBtn = (m, pid, cls = "") =>
  iconBtn("phone_callback", "Rimettilo tra i contattati (messo in partita per errore)", () => backToContacted(m, pid), `sm back-ct-btn${cls ? " " + cls : ""}`);
// i due pulsanti dei contattati: V verde piena = in partita, calendario barrato rosso = non c'è (negli indisponibili del giorno)
const contactBtns = (m, pid, cls = "") => {
  const s = cls ? " " + cls : "";
  // "non c'è" prima, "ci sta" ultimo: la risposta più frequente resta sotto il pollice, sul bordo destro
  return [
    iconBtn("person_off", "Non c'è: mettilo negli indisponibili del giorno", () => contactedNotAvailable(m, pid), `sm no-btn${s}`),
    iconBtn("check", "Ci sta: mettilo in partita", () => contactedConfirm(m, pid), `sm yes-btn${s}`),
  ];
};

// Togliere dal giorno cancella la disponibilità e toglie il giocatore dalle partite di quel giorno
async function clearFromDay(date, pid) {
  const p = state.players.get(pid);
  const prevAvail = rawAvail(date, pid) ? { ...rawAvail(date, pid) } : null;
  const inMatches = state.matches.filter((m) => m.date === date && m.players.includes(pid)).map((m) => m.id);
  const ok = await run(async () => { const b = writeBatch(db); bClearAvail(b, date, pid); await b.commit(); });
  if (!ok) return;
  const day = fmtLong.format(parse(date));
  undoToast(`${fullName(p)} ${tolto(p)} da ${day}${inMatches.length ? " e dalla sua partita" : ""}`, async () => {
    const b = writeBatch(db);
    if (prevAvail) b.set(availRef(date, pid), prevAvail);
    inMatches.forEach((id) => {
      const cur = matchById(id);
      if (cur && seats(cur) < 4) b.update(matchRef(id), { players: arrayUnion(pid) });
    });
    await b.commit();
  });
}

// Trascinare sul pannello dei giocatori = togliere dal giorno / dalla partita / dai contattati
async function dropOnPanel(d) {
  const { pid, from } = d;
  if (from.kind === "avail") await clearFromDay(from.date, pid);
  else if (from.kind === "match") { const m = matchById(from.matchId); if (m) await removeFromMatch(m, pid); }
  else if (from.kind === "contacted") { const m = matchById(from.matchId); if (m) await removeFromContacted(m, pid); }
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

// Trascinare un giocatore di una partita, un contattato o un disponibile/indisponibile e lasciarlo in un
// punto qualsiasi che non accetta il rilascio = toglierlo da lì (con "Annulla"). Esc o fuori dalla finestra: niente.
const outOfMatch = () => state.dragging && ["match", "contacted", "avail"].includes(state.dragging.from.kind);
document.addEventListener("dragover", (e) => {
  if (!outOfMatch() || e.defaultPrevented) return; // un bersaglio vero ha già accettato
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
});
document.addEventListener("drop", (e) => {
  if (!outOfMatch() || e.defaultPrevented) return; // già gestito da una partita, una zona o il pannello
  e.preventDefault();
  const d = state.dragging;
  clearDropClasses();
  dropOnPanel(d);
});

/* ------------------------------------------------------------------ *
 *  Rendering
 * ------------------------------------------------------------------ */
// V26: un solo salvataggio (partita + disponibilità) fa scattare 4-5 snapshot ravvicinati (settimana, da oggi in poi, per ognuno partite e
// disponibilità): ognuno rifaceva tutta la pagina (~10 render da ~10 ms in 100 ms). Gli snapshot ora si fondono in un render solo dopo 16 ms.
let snapRenderT = 0;
function renderSnap() {
  if (snapRenderT) return;
  snapRenderT = setTimeout(() => { snapRenderT = 0; render(); }, 16);
}
function render() {
  if (state.dragging) { pendingRender = true; return; }
  const dates = weekDates();
  const s = parse(dates[0]), e = parse(dates[WEEK_DAYS - 1]);
  $("week-label").textContent = `${fmtDayMonth.format(s)} – ${fmtDayMonth.format(e)} ${e.getFullYear()}`;
  const ws = matchesStatus(state.matches);
  $("week-status").replaceChildren(...(ws ? [ws] : []));
  // TOPBAR v5: riga di stato sotto «Settimana» (senza anno) e pastiglia «Oggi» solo se la settimana non contiene oggi
  $("wh-sub").replaceChildren(document.createTextNode(`${fmtDayMonth.format(s)} – ${fmtDayMonth.format(e)}`),
    ...(ws ? [document.createTextNode(" · "), ...[...ws.childNodes].map((n) => n.cloneNode(true))] : []));
  $("wh-today").hidden = dates.includes(todayStr);
  requestAnimationFrame(updateTopbar);
  renderDays(dates);
  renderCtx();
  renderPlayers();
  renderDayStrip(dates);
  renderOpenList();
  if (dlWhere) dlRefresh(); // V49
  if ($("picker").open) renderPicker();
  maybeLongPressHint(); // V29
  if (csId) csRefresh(); // V14: il riquadro statistiche segue partite e disponibilità (ogni snapshot rifà render)
}

// Telefono, scheda "Aperte": le partite da oggi in poi senza 4 giocatori, anche delle settimane dopo, per giorno
const fmtDayFull = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long" });
function dayLabel(date) {
  const now = new Date();
  if (date === fmt(now)) return "Oggi";
  if (date === fmt(addDays(now, 1))) return "Domani";
  return capFirst(fmtDayFull.format(parse(date)));
}
// REDESIGN v3: «Da completare» = la coda di ciò che manca, per urgenza, una riga per partita
const oq = { open: null }; // id della partita aperta nella coda (con i consigliati sotto)
const fmtWdShort = new Intl.DateTimeFormat("it-IT", { weekday: "short" });
// gruppo di urgenza di una data: oggi, domani, questa settimana, più avanti
function urgencyOf(date) {
  const t = parse(todayStr);
  if (date === todayStr) return 0;
  if (date === fmt(addDays(t, 1))) return 1;
  const sat = addDays(mondayOf(t), 5);
  if (date <= fmt(sat)) return 2;
  return 3;
}
const URG_LABEL = ["Oggi", "Domani", "Questa settimana", "Più avanti"];
// 4 «posti»: pieno blu/rosa per chi c'è, cerchio tratteggiato per ogni posto libero
function seatDots(m, cls = "") {
  const wrap = el("span", `seats ${cls}`);
  const free = freeSeats(m);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", free ? `${seats(m)} su 4, mancano ${free}` : "Completa");
  m.players.slice(0, 4).forEach((id) => { const p = state.players.get(id); wrap.append(el("span", `seat sex-${p ? p.sesso : "M"}`)); });
  guestsOf(m).slice(0, Math.max(0, 4 - m.players.length)).forEach(() => wrap.append(el("span", "seat guest"))); // V40: posto pieno, grigio neutro
  for (let i = 0; i < free; i++) wrap.append(el("span", "seat free"));
  return wrap;
}
// giocatori compatibili e consigliati per una partita: i consigliati dell'app per primi, poi chi ha dato disponibilità o è affine
// V34: i contattati (in attesa o no) non sono più consigliati; restano solo per ~1,2 s, con la conferma, quelli appena contattati da qui
const oqHold = new Set(); // "idPartita:idGiocatore" in conferma «Contattato · in attesa»
function queueRecs(m, max = 3) {
  const ct = new Set(m.contacted || []);
  const cands = [...state.players.values()].filter((p) => eligibleFor(m, p) && !awayOn(p, m.date) && (!ct.has(p.id) || oqHold.has(`${m.id}:${p.id}`))); // V39
  const recs = topRecs(m, cands);
  const ids = [...recs.keys()];
  const rank = (p) => (oqHold.has(`${m.id}:${p.id}`) ? -1 : 0) + (recs.has(p.id) ? ids.indexOf(p.id) : 10) + (getAvail(m.date, p.id)?.status === "available" ? 0 : habitFit(m, p) === "yes" ? 3 : habitFit(m, p) === "no" ? 6 : 4.5);
  const out = cands.sort((a, b) => rank(a) - rank(b) || byName(a, b)).slice(0, max);
  return out.map((p) => ({ p, why: recs.get(p.id) || null }));
}
// V34: dopo «Invita»/«Contattato» la riga resta ~1,2 s con la conferma, poi esce e sale il consigliato successivo
function oqConfirm(m, p) {
  const k = `${m.id}:${p.id}`;
  oqHold.add(k);
  setTimeout(() => { oqHold.delete(k); renderOpenList(); }, 1200);
}
// V34: «Serve un SX · livello medio 3.5» + «Contattati: Sala G. (in attesa) · Marini D. (no)»
function queueContext(m) {
  const bits = [];
  const need = pkNeed({ kind: "match", team: null }, m);
  if (need) bits.push(`Serve un ${need === "D" ? "DX" : "SX"}`);
  const lv = matchLevel(m);
  if (lv !== null) bits.push(`${bits.length ? "livello" : "Livello"} medio ${lv.toFixed(1)}`);
  const wrap = el("div", "oq-ctx");
  if (bits.length) wrap.append(el("div", "oq-ctx-l", bits.join(" · ")));
  const ct = [...ctPending(m).map((id) => [id, false]), ...ctNo(m).map((id) => [id, true])]
    .map(([id, no]) => [state.players.get(id), no]).filter(([p]) => p);
  if (ct.length) {
    const l = el("div", "oq-ctx-l oq-ctx-ct");
    l.append(document.createTextNode("Contattati: "));
    ct.forEach(([p, no], i) => {
      if (i) l.append(" · ");
      l.append(shortName(p).trim() + " ");
      l.append(el("span", no ? "oq-ctx-no" : "", no ? "(no)" : "(in attesa)"));
    });
    wrap.append(l);
  }
  return wrap.childNodes.length ? wrap : null;
}
function queueRecPanel(m) {
  const box = el("div", "oq-rec");
  box.append(el("div", "oq-rec-head", `Consigliati per le ${m.time}`));
  const ctx = queueContext(m);
  if (ctx) box.append(ctx);
  const list = queueRecs(m);
  if (!list.length) box.append(el("div", "oq-rec-empty", "Nessun giocatore compatibile libero."));
  list.forEach(({ p, why }) => {
    const row = el("div", `oq-pl sex-${p.sesso}`);
    const info = el("div", "oq-pl-info");
    const top = el("div", "oq-pl-top");
    top.append(el("span", "oq-pl-name", `${p.cognome} ${p.nome}`));
    const a = getAvail(m.date, p.id);
    const sub = el("div", "oq-pl-sub");
    sub.append(el("span", "chip-level", fmtLevel(p.livello)));
    const side = sideBadge(p);
    if (side) sub.append(side);
    // V34: il motivo solo se non ripete livello o lato già mostrati; altrimenti la disponibilità del giorno
    const w0 = why && why.length ? String(why[0]) : "";
    const useWhy = w0 && !/^livello/i.test(w0) && !/\b(lato|sinistra|destra)\b/i.test(w0);
    const whyEl = el("span", "oq-pl-why", useWhy ? capFirst(w0) : availLabel(a, p, m.date));
    if (!useWhy) {
      const as = a ? (a.training ? "" : a.status === "unavailable" ? "st-unavailable" : "st-available") : "";
      if (as) whyEl.classList.add(as);
    }
    sub.append(whyEl);
    info.append(top, sub);
    const acts = el("div", "oq-pl-acts");
    if (oqHold.has(`${m.id}:${p.id}`)) {
      // V34: conferma al posto dei pulsanti (stessa altezza, niente salti)
      const okEl = el("span", "oq-done");
      okEl.setAttribute("role", "status");
      okEl.append(icon("check_circle"), el("span", "", "Contattato · in attesa"));
      acts.append(okEl);
      row.append(info, acts);
      box.append(row);
      return;
    }
    const hasWa = !!waNumber(p.telefono);
    const main = el("button", "oq-main " + (hasWa ? "oq-invite" : "oq-ct"));
    main.type = "button";
    if (hasWa) {
      main.title = `Invita ${p.nome} ${p.cognome} su WhatsApp (poi è tra i contattati)`;
      main.setAttribute("aria-label", `Invita ${p.nome} ${p.cognome} su WhatsApp`);
      const w = el("span", "oq-wa-ic"); w.innerHTML = WA_SVG;
      main.append(w, el("span", "", "Invita"));
      main.addEventListener("click", (e) => {
        e.stopPropagation();
        oqConfirm(m, p);
        waInvite(p, m);
        renderOpenList();
      });
    } else {
      const cc = checkContact(p.id, m);
      main.append(icon("call"), el("span", "", "Segna contattato")); // V34: etichetta esplicita
      if (cc.ok) {
        main.title = `Segna ${p.nome} ${p.cognome} tra i contattati`;
        main.setAttribute("aria-label", `Segna ${p.nome} ${p.cognome} tra i contattati`);
        main.addEventListener("click", async (e) => {
          e.stopPropagation();
          oqConfirm(m, p);
          const ok = await dropOnContacted({ pid: p.id, from: { kind: "panel" } }, m);
          if (ok) { toast(`${p.nome} ${p.cognome} segnato tra i contattati`, 2500); renderOpenList(); }
          else { oqHold.delete(`${m.id}:${p.id}`); renderOpenList(); }
        });
      } else {
        main.disabled = true;
        main.title = cc.reason;
        main.setAttribute("aria-label", `Contattato non disponibile: ${cc.reason}`);
      }
    }
    const add = el("button", "oq-add");
    add.type = "button";
    const addLbl = `Aggiungi ${p.nome} ${p.cognome} alla partita delle ${m.time}`;
    const cj = checkJoin(p.id, m);
    add.append(icon("person_add"));
    if (cj.ok) {
      add.title = addLbl;
      add.setAttribute("aria-label", addLbl);
      add.addEventListener("click", async (e) => {
        e.stopPropagation();
        const ok = await dropOnMatch({ pid: p.id, from: { kind: "panel" } }, m, null);
        if (ok) toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} alla partita`, 2500);
      });
    } else {
      add.disabled = true;
      add.title = cj.reason;
      add.setAttribute("aria-label", `${addLbl}: non possibile, ${cj.reason}`);
    }
    acts.append(main, add);
    row.append(info, acts);
    box.append(row);
  });
  const more = el("div", "oq-rec-foot");
  const all = el("button", "oq-link");
  all.type = "button";
  all.append(icon("search"), el("span", "", "Vedi tutti"));
  all.addEventListener("click", (e) => { e.stopPropagation(); openPicker({ kind: "match", matchId: m.id }); });
  const go = el("button", "oq-link");
  go.type = "button";
  go.append(icon("open_in_new"), el("span", "", "Apri la partita"));
  go.addEventListener("click", (e) => {
    e.stopPropagation();
    state.mobileDay = m.date; // V28: la porta in vista e la apre, senza selezionarla
    const ws = weekStartOf(parse(m.date));
    if (!weekDates().includes(m.date)) state.weekStart = ws;
    openState.set(`match:${m.id}`, true); saveOpen();
    setTab("week"); scrollMainTop(false); render();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.querySelector(`.match[data-id="${m.id}"]`);
      if (c) c.scrollIntoView({ block: "center", behavior: "auto" });
    }));
  });
  more.append(all, go);
  box.append(more);
  return box;
}
function queueRow(m) {
  const t = TYPES[m.type] || TYPES.X;
  const free = freeSeats(m);
  const g = urgencyOf(m.date);
  const item = el("div", "oq-item" + (m.id === oq.open ? " open" : ""));
  const row = el("button", "oq-row");
  row.type = "button";
  row.setAttribute("aria-expanded", String(m.id === oq.open));
  const d = parse(m.date);
  const when = el("span", "oq-when");
  when.append(el("b", "oq-time", m.time), el("span", "oq-day", g <= 1 ? fmtWdShort.format(d).replace(".", "") : `${fmtWdShort.format(d).replace(".", "")} ${d.getDate()}`));
  const mid = el("span", "oq-mid");
  mid.append(el("span", `oq-type type-${m.type}`, t.label));
  const names = m.players.map((id) => state.players.get(id)).filter(Boolean).map((p) => p.cognome);
  const gNames = guestsOf(m); // V40
  const nmEl = el("span", "oq-names" + (names.length || gNames.length ? "" : " none"));
  if (names.length || gNames.length) [...names, ...gNames].forEach((n, i) => { if (i) nmEl.append(document.createTextNode(" · ")); nmEl.append(i < names.length ? document.createTextNode(n) : el("i", "oq-guest", n)); });
  else nmEl.textContent = "Nessun giocatore ancora";
  mid.append(nmEl);
  const miss = el("span", "oq-miss", `−${free}`);
  miss.title = `Mancano ${free} giocator${free === 1 ? "e" : "i"}`;
  const right = el("span", "oq-right");
  right.append(seatDots(m), miss);
  row.setAttribute("aria-label", `${m.time}, ${fmtLong.format(d)}, partita ${t.adj}, ${free === 1 ? "manca 1 giocatore" : `mancano ${free} giocatori`}. ${m.id === oq.open ? "Chiudi i consigliati" : "Mostra i consigliati"}`);
  row.append(when, mid, right);
  row.addEventListener("click", () => { oq.open = oq.open === m.id ? null : m.id; renderOpenList(); if (oq.open) item.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); });
  item.append(row);
  if (m.id === oq.open) item.append(queueRecPanel(m));
  item.dataset.id = m.id;
  return item;
}
// V38: riga di un allenamento incompleto in «Da fare» (telefono): fondo tinto della squadra, tocco = apre l'allenamento
function trainingQueueRow(t) {
  const { lk, ps, count, d, label, miss, playersInc } = trainingInfo(t);
  const g = urgencyOf(t.date);
  const item = el("div", "oq-item oq-tr-item");
  const row = el("button", "oq-row oq-tr" + (t.ghost ? " ghost" : ""));
  row.type = "button";
  if (lk.color) item.style.setProperty("--squad", lk.color); // V42: colore della squadra o dell'allenatore
  const when = el("span", "oq-when");
  when.append(el("b", "oq-time", t.time), el("span", "oq-day", g <= 1 ? fmtWdShort.format(d).replace(".", "") : `${fmtWdShort.format(d).replace(".", "")} ${d.getDate()}`));
  const mid = el("span", "oq-mid");
  const top = el("span", "oq-trname");
  top.append(icon(lk.ic), el("span", "", lk.name));
  mid.append(top, el("span", "oq-names" + (t.ghost ? " none" : ""), t.ghost ? "Chi si allena?" : ps.map((p) => p.cognome).join(" · ")));
  const right = el("span", "oq-right oq-trcount", count);
  if (miss && playersInc) { // V42: giocatori e allenatori mancano: «6/8» e accanto l'icona dell'allenatore
    const mi = icon("person_alert", "oq-trmiss");
    mi.title = `Manca ${miss} allenator${miss === 1 ? "e" : "i"}`;
    right.prepend(mi);
  } else if (miss) right.classList.add("oq-trcoach");
  row.setAttribute("aria-label", `${label}. Tocca per ${t.ghost ? "scegliere chi si allena" : "completare l'allenamento"}`);
  row.append(when, mid, right);
  row.addEventListener("click", () => openTrainingOf(t));
  item.append(row);
  item.dataset.id = t.id;
  return item;
}
// V24: il campo può essere fuori dal documento mentre un gruppo è in costruzione: si tiene il riferimento
let _todoForm = null;
const todoForm = () => _todoForm || (_todoForm = document.getElementById("todo-form"));
const todoInput = () => todoForm().querySelector("#todo-input");
let dfM = null; // V24: gruppo Promemoria del telefono
function renderOpenList() {
  const today = fmt(new Date());
  const open = state.upcoming.filter((m) => m.date >= today && seats(m) < 4)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // REDESIGN v4: il numero = partite incomplete di oggi e domani + cose da fare aperte assegnate a me
  const nb = $("nav-open-badge");
  const dfd = dfData();
  const trs = openTrainings(today); // V38: allenamenti incompleti di oggi / domani (lunedì se domani è domenica)
  const inj = injuryReview(); // V39: «Ancora infortunati?» conta come i promemoria miei
  const badgeN = open.filter((m) => urgencyOf(m.date) <= 1).length + trs.length + dfd.mineAssigned + inj.length; // V38
  nb.hidden = !badgeN;
  nb.textContent = String(badgeN);
  nb.setAttribute("aria-label", `${badgeN} da completare`);
  // su "Settimana": le partite di oggi che non hanno ancora 4 giocatori
  const todayOpen = open.filter((m) => m.date === today).length;
  const tb = $("nav-today-badge");
  tb.hidden = !todayOpen;
  tb.textContent = String(todayOpen);
  tb.closest("button").title = todayOpen ? `Oggi: ${todayOpen} partit${todayOpen === 1 ? "a" : "e"} da completare` : "Settimana";
  if (!isMobile()) { $("open-list").replaceChildren(); return; }
  if (oq.open && !open.some((m) => m.id === oq.open)) oq.open = null;
  const parts = [];
  const free = open.reduce((n, m) => n + freeSeats(m), 0);
  const head = el("header", "oq-title");
  head.append(el("h2", "", "Da fare"));
  // REDESIGN v4: riga di stato «5 partite · 15 posti liberi · 3 da fare» (le cose da fare aperte del filtro attivo)
  const sumBits = [];
  if (open.length) sumBits.push(`${open.length} partit${open.length === 1 ? "a" : "e"}`, `${free} post${free === 1 ? "o libero" : "i liberi"}`);
  if (trs.length) sumBits.push(`${trs.length} allenament${trs.length === 1 ? "o" : "i"}`); // V38
  if (dfd.count) sumBits.push(`${dfd.count} promemoria`);
  if (inj.length) sumBits.push(`${inj.length} infortunat${inj.length === 1 ? "o" : "i"} da ricontrollare`); // V39
  const allClear = !open.length && !trs.length && !dfd.totalOpen && !inj.length; // V38
  head.append(el("p", "oq-sum", sumBits.length ? sumBits.join(" · ") : "Tutto organizzato"));
  parts.push(head);
  if (allClear) {
    const e = el("div", "oq-empty");
    e.append(icon("task_alt"), el("strong", "", "Tutto organizzato"), el("span", "", "Nessuna partita da completare e niente da fare."));
    parts.push(e); // V24: il campo «Aggiungi…» sta nel gruppo Promemoria, sempre presente

  }
  // V24: gruppo persistente come al PC (campo condiviso #todo-form, nodo non ricreato: il fuoco e il testo scritto restano), richiudibile («todo-m»)
  const dfGroup = () => {
    if (!dfM) {
      const sec = el("section", "df-group df-m");
      sec.setAttribute("aria-label", "Promemoria");
      dfM = { sec, head: el("div", "df-head col-head"), list: el("div", "df-list") };
      dfM.head.dataset.collapse = "1";
      dfM.head.addEventListener("click", () => toggleOpen(sec, "todo-m", true));
      sec.append(dfM.head, dfM.list, todoForm());
    }
    if (todoForm().parentNode !== dfM.sec) dfM.sec.append(todoForm());
    dfM.sec.classList.toggle("collapsed", !isOpen("todo-m", true));
    if (!dfEditing) dfFill(dfM.head, dfM.list, dfd, false, dfM.sec);
    return dfM.sec;
  };
  // REDESIGN v4: ordine di urgenza: Oggi, Domani, Da fare, Questa settimana, Più avanti
  const order = [0, 1, "inj", "df", 2, 3];
  order.forEach((g) => {
    if (g === "inj") { // V39
      if (!inj.length) return;
      const grp = el("section", "oq-group oq-inj");
      const h = el("div", "oq-ghead");
      h.append(el("h3", "", "Ancora infortunati?"), el("span", "oq-gbadge", String(inj.length)));
      const box = el("div", "oq-list oq-inj-list");
      inj.forEach((p) => box.append(injuryRow(p)));
      grp.append(h, box);
      parts.push(grp);
      return;
    }
    if (g === "df") { parts.push(dfGroup()); return; }
    const list = open.filter((m) => urgencyOf(m.date) === g);
    const tl = trs.filter((t) => urgencyOf(t.date) === g); // V38
    if (!list.length && !tl.length) return;
    const grp = el("section", `oq-group g${g}`);
    const gl = list.reduce((n, m) => n + freeSeats(m), 0);
    const h = el("div", "oq-ghead");
    h.append(el("h3", "", URG_LABEL[g]));
    if (list.length) { h.append(el("span", "oq-gbadge", `−${gl}`)); h.lastChild.title = `${gl} post${gl === 1 ? "o libero" : "i liberi"}`; }
    grp.append(h);
    const box = el("div", "oq-list");
    // V38: partite e allenamenti insieme, in ordine di data e orario
    [...list.map((m) => ({ m })), ...tl.map((t) => ({ t }))]
      .sort((a, b) => (a.m || a.t).date.localeCompare((b.m || b.t).date) || (a.m || a.t).time.localeCompare((b.m || b.t).time))
      .forEach((x) => box.append(x.m ? queueRow(x.m) : trainingQueueRow(x.t)));
    grp.append(box);
    parts.push(grp);
  });
  // V24: il gruppo non si stacca mai dal DOM (togliere un nodo a fuoco lo fa perdere): si sostituiscono solo gli altri
  const ol = $("open-list");
  const gi = parts.indexOf(dfM?.sec);
  if (gi >= 0 && dfM.sec.parentNode === ol) {
    [...ol.childNodes].forEach((n) => { if (n !== dfM.sec) n.remove(); });
    parts.slice(0, gi).forEach((n) => ol.insertBefore(n, dfM.sec));
    parts.slice(gi + 1).forEach((n) => ol.append(n));
  } else ol.replaceChildren(...parts);
}

function playerChip(p, from, opts = {}) {
  const c = el("div", `chip sex-${p.sesso}`);
  c.draggable = true;
  c.title = `${p.nome} ${p.cognome}${p.note ? " — " + p.note : ""}`;
  // nome intero e iniziale: nelle colonne strette della settimana si mostra "Cognome N."
  const nm = el("span", "chip-name", `${p.cognome} `);
  nm.append(el("span", "cn-full", p.nome || ""), el("span", "cn-init", p.nome ? `${p.nome[0]}.` : ""));
  c.append(nm);
  if (opts.sub) c.append(el("span", "chip-sub", opts.sub));
  const side = sideBadge(p, "side chip-side");
  if (side) c.append(side);
  c.append(el("span", "chip-level", fmtLevel(p.livello)));
  (opts.extra || []).forEach((n) => c.append(n));
  if (opts.onRemove) c.append(iconBtn("close", opts.removeTitle || "Rimuovi", opts.onRemove, "sm rm-btn"));
  c.addEventListener("click", (ev) => { ev.stopPropagation(); if (opts.onClick) opts.onClick(); });
  c.addEventListener("dragstart", (ev) => startDrag(ev, c, p.id, from));
  c.addEventListener("dragend", endDrag);
  return c;
}

function dayPlayersByStatus(date, status) {
  const inMatch = new Set(allMatches().filter((m) => m.date === date).flatMap((m) => m.players));
  const out = [];
  // chi si allena quel giorno sta già nella scheda dell'allenamento (come chi è in partita): non va negli elenchi
  const trainees = new Set(trainingsOn(date).flatMap((t) => t.players));
  // la settimana mostrata, più i giorni da oggi in poi delle altre settimane (per la scheda Aperte)
  const all = new Map([...state.upcomingAvail, ...state.avail]);
  for (const a of all.values()) {
    if (a.date !== date || a.status !== status || trainees.has(a.playerId)) continue;
    const p = state.players.get(a.playerId);
    if (!p) continue;
    if (status === "available" && inMatch.has(p.id)) continue; // già in una partita
    out.push({ p, a });
  }
  if (status !== "available") return out.sort((x, y) => byName(x.p, y.p));
  // V30: disponibili in ordine cronologico: prima chi è libero tutto il giorno (nessun orario), poi per inizio
  // (solo la fine = libero da inizio giornata), a parità chi finisce prima, poi per nome
  const tm = (t, none) => { if (!t) return none; const v = toMin(t.includes(":") ? t : `${t}:00`); return Number.isNaN(v) ? none : v; };
  const key = (a) => (a.from || a.to ? [0, tm(a.pranzo && a.from && tm(a.from, 0) > 13 * 60 ? LUNCH.from : a.from, -1), tm(a.to, 1e4)] : [-1, -1, -1]); // V37: con il pranzo conta l'inizio del pranzo
  return out.sort((x, y) => {
    const kx = key(x.a), ky = key(y.a);
    return kx[0] - ky[0] || kx[1] - ky[1] || kx[2] - ky[2] || byName(x.p, y.p);
  });
}

function renderDays(dates) {
  if (!state.mobileDay || !dates.includes(state.mobileDay)) state.mobileDay = dates.includes(todayStr) ? todayStr : dates[0];
  const ag = !isMobile() && !!state.focusDay; // V25: agenda del giorno al posto delle colonne
  $("days").classList.toggle("tl", !isMobile() && !ag);
  $("days").classList.toggle("ag", ag);
  document.body.classList.toggle("ag-on", ag);
  if (!isMobile()) {
    if (ag) agRender(); else renderTimeline(dates);
    return;
  }
  $("days").replaceChildren(...dates.map((date) => {
    const col = dayColumn(date);
    col.classList.toggle("m-sel", date === state.mobileDay);
    return col;
  }));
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
    name.addEventListener("click", (e) => { e.stopPropagation(); if (!isMobile()) openDay(date); });
  }
  const label = el("div", "day-label");
  label.append(name);
  const status = matchesStatus(matches);
  if (status) label.append(status);
  title.append(...(ex ? [] : [chevBtn(col, key, true, `Apri/chiudi ${fmtLong.format(d)}`)]), label);

  const btns = el("div", "btns");
  if (ex) {
    const add = el("button", "tonal");
    add.type = "button";
    add.append(icon("add"), el("span", "", "Partita"));
    add.addEventListener("click", (e) => { e.stopPropagation(); openMatchDialog(date); });
    const addTr = el("button", "tonal");
    addTr.type = "button";
    addTr.append(icon("exercise"), el("span", "", "Allenamento"));
    addTr.addEventListener("click", (e) => { e.stopPropagation(); openTrainingDialog(date); });
    btns.append(addTr, add, iconBtn("close", "Chiudi (Esc)", () => dayDialog.close()));
  } else {
    // nella colonna stretta: azioni secondarie nel menu ⋮, "nuova partita" come icona
    const menuItems = [{ icon: "open_in_full", label: "Apri la vista del giorno", onClick: () => openDay(date) }];
    if (matches.length > 1) {
      menuItems.push({ icon: "unfold_more", label: "Apri/chiudi tutte le partite", onClick: () => {
        const mk = (m) => `match:${m.id}${seats(m) >= 4 ? ":full" : ""}`; // stessa chiave di matchCard
        const anyOpen = matches.some((m) => isOpen(mk(m), true));
        matches.forEach((m) => openState.set(mk(m), !anyOpen));
        if (!anyOpen) openState.set(key, true);
        saveOpen();
        render();
      } });
    }
    menuItems.push({ icon: "exercise", label: "Nuovo allenamento", onClick: () => openTrainingDialog(date) });
    const more = iconBtn("more_vert", "Altre azioni del giorno", () => openMenu(more, menuItems, { title: "Azioni del giorno" }));
    btns.append(more, iconBtn("exercise", "Nuovo allenamento", () => openTrainingDialog(date), "add-match add-tr"),
      iconBtn("add", "Nuova partita", () => openMatchDialog(date), "add-match"));
  }
  head.append(title, btns);
  if (!ex) head.addEventListener("click", () => toggleOpen(col, key, true));

  const body = el("div", "day-body" + (ex ? "" : " col-body"));
  const box = el("div", "matches");
  // partite e allenamenti insieme, in ordine di orario
  const items = [...matches, ...trainingsOn(date), ...slotGhostsOn(date)].sort((a, b) => a.time.localeCompare(b.time));
  if (!items.length) box.append(el("div", "empty", "Nessuna partita"));
  // le lezioni una dopo l'altra stanno in un blocco di righe compatte, richiudibile
  let run = [];
  const flush = () => { if (run.length) box.append(lessonGroup(date, run)); run = []; };
  items.forEach((m) => {
    if (isTraining(m) && m.lesson) { run.push(m); return; }
    flush();
    box.append(isTraining(m) ? trainingCard(m) : matchCard(m, ex));
  });
  flush();
  // nella vista espansa al PC disponibili e indisponibili stanno nel pannello a destra;
  // al telefono stanno in alto, prima delle partite
  if (!(ex && !isMobile())) {
    const zs = [zone(date, "available", "Disponibili", ex), zone(date, "unavailable", "Indisponibili", ex)];
    if (isMobile() && !ex) {
      // telefono: le liste con qualcuno stanno sopra le partite, aperte; quelle vuote in fondo, compatte
      const full = zs.filter((z) => z.dataset.n > 0), empty = zs.filter((z) => !(z.dataset.n > 0));
      if (full.length) { const top = el("div", "zones zones-top"); top.append(...full); body.append(top); }
      body.append(box);
      if (empty.length) { const bot = el("div", "zones"); bot.append(...empty); body.append(bot); }
    } else {
      const zones = el("div", "zones");
      zones.append(...zs);
      body.append(box, zones); // al PC prima le partite poi le zone
    }
  } else body.append(box);

  const dn = nbDayChip(date, "day-note"); // V44: nota «per questo giorno»
  if (dn) body.prepend(dn);
  col.append(head, body);
  return col;
}

/* ------------------------------------------------------------------ *
 *  PC: la settimana come tabellone a righe orarie
 *  Ogni riga è un orario di inizio usato nella settimana, uguale per tutti
 *  i giorni: le partite alla stessa ora stanno allineate e quelle dello
 *  stesso giorno e della stessa ora una sotto l'altra. Le colonne restano
 *  tutte larghe uguali anche con orari vicini o più campi.
 * ------------------------------------------------------------------ */
// PC: una colonna per giorno, le partite attaccate una sotto l'altra in ordine di orario (senza righe orarie)
// REDESIGN v3: PC, fascia «Da completare» sopra le colonne: le partite incomplete della settimana in ordine di urgenza
function weekQueueBand(dates) {
  // V21: la fascia copre la settimana mostrata e la successiva; le partite si uniscono per id (state.matches ha la precedenza su state.upcoming)
  const ws1 = dates[0], ws2 = fmt(addDays(parse(dates[0]), 7));
  const ws2end = fmt(addDays(parse(dates[0]), 14));
  const byId = new Map();
  [...state.upcoming, ...state.matches].forEach((m) => byId.set(m.id, m)); // le ultime sovrascrivono: vince state.matches
  const all = [...byId.values()].filter((m) => m.date >= todayStr && m.date >= ws1 && m.date < ws2end && seats(m) < 4)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // V38: allenamenti incompleti (oggi e giorno prima), nella stessa riga e in ordine con le partite; i conteggi di partite restano a parte
  const trs = openTrainings(todayStr).filter((t) => t.date >= ws1 && t.date < ws2end);
  const ordered = (arr) => arr.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const wk1 = all.filter((m) => m.date < ws2), wk2 = all.filter((m) => m.date >= ws2);
  const items1 = ordered([...wk1, ...trs.filter((t) => t.date < ws2)]), items2 = ordered([...wk2, ...trs.filter((t) => t.date >= ws2)]);
  const todayWs = fmt(weekStartOf(parse(todayStr)));
  const rangeShort = (start) => {
    const a = parse(start), z = addDays(a, WEEK_DAYS - 1), mo = (d) => fmtDayMonth.format(d).replace(/^\d+\s*/, "").replace(".", "");
    return a.getMonth() === z.getMonth() ? `${a.getDate()}–${z.getDate()} ${mo(z)}` : `${a.getDate()} ${mo(a)} – ${z.getDate()} ${mo(z)}`;
  };
  const rangeLong = (start) => {
    const a = parse(start), z = addDays(a, WEEK_DAYS - 1), mo = new Intl.DateTimeFormat("it-IT", { month: "long" });
    return a.getMonth() === z.getMonth() ? `dal ${a.getDate()} al ${z.getDate()} ${mo.format(z)}` : `dal ${a.getDate()} ${mo.format(a)} al ${z.getDate()} ${mo.format(z)}`;
  };
  const labelOf = (start) => start === todayWs ? "questa settimana" : start === fmt(addDays(parse(todayWs), 7)) ? "la prossima" : rangeShort(start);
  const sepOf = (start) => start === todayWs ? "Questa sett." : start === fmt(addDays(parse(todayWs), 7)) ? "Sett. prossima" : rangeShort(start);
  const band = el("div", "tl-queue");
  const free = all.reduce((n, m) => n + freeSeats(m), 0);
  const h = el("div", "tlq-head");
  const sum = el("span", "tlq-sum");
  if (!all.length) sum.textContent = `Tutte complete, ${labelOf(ws1)} e ${labelOf(ws2)}`;
  else {
    const part = (n, start) => { const s = el("span", "tlq-wk" + (n ? "" : " zero")); s.append(el("b", "", String(n)), ` ${labelOf(start)}`); return s; };
    sum.append(part(wk1.length, ws1), " · ", part(wk2.length, ws2), ` · ${free} post${free === 1 ? "o libero" : "i liberi"}`);
  }
  if (trs.length) sum.append(` · ${trs.length} allenament${trs.length === 1 ? "o" : "i"}`); // V38
  h.append(icon("pending_actions"), el("strong", "", "Da completare"), sum);
  band.append(h);
  // REDESIGN v4: una sola riga con scorrimento orizzontale (scroll-snap); la sfumatura a destra c'è solo se c'è altro da vedere
  const row = el("div", "tlq-row");
  const wrap = el("div", "tlq-wrap");
  const sync = () => wrap.classList.toggle("more", row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
  row.addEventListener("scroll", sync, { passive: true });
  requestAnimationFrame(sync);
  new ResizeObserver(sync).observe(row);
  // V38: pillola di un allenamento: stessa forma delle altre, tinta del colore della squadra
  const trPill = (t) => {
    const { lk, count, d, label, miss, playersInc } = trainingInfo(t);
    const b = el("button", "tlq-pill tlq-tr" + (t.ghost ? " ghost" : ""));
    b.type = "button";
    if (lk.color) b.style.setProperty("--squad", lk.color); // V42
    b.title = label; b.setAttribute("aria-label", `${label}. Clic per ${t.ghost ? "scegliere chi si allena" : "completarlo"}`);
    const trn = el("span", "tlq-trn", count);
    if (miss && playersInc) { const mi = icon("person_alert", "tlq-trmiss"); mi.title = `Manca ${miss} allenator${miss === 1 ? "e" : "i"}`; trn.prepend(mi); }
    b.append(icon(lk.ic, "tlq-tric"), el("b", "tlq-time", t.time), el("span", "tlq-day", `${fmtWeekday.format(d).replace(".", "")} ${d.getDate()}`),
      el("span", "tlq-trsq", lk.name), trn);
    b.addEventListener("click", (e) => { e.stopPropagation(); openTrainingOf(t); });
    return b;
  };
  const pill = (m) => {
    if (m.kind === "training") return trPill(m); // V38
    const d = parse(m.date), t = TYPES[m.type] || TYPES.X, miss = freeSeats(m);
    const b = el("button", `tlq-pill g${urgencyOf(m.date)}` + (m.id === state.selectedMatchId ? " on" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(m.id === state.selectedMatchId));
    b.title = `${capFirst(fmtLong.format(d))}, ${m.time}, partita ${t.adj}: mancano ${miss}`;
    // V21: nome del giorno e numero («Lun 7») su tutte le pastiglie, così quelle della settimana dopo non sono ambigue
    b.append(el("b", "tlq-time", m.time), el("span", "tlq-day", `${fmtWeekday.format(d).replace(".", "")} ${d.getDate()}`), el("span", `tlq-type type-${m.type}`, t.short), seatDots(m));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (dates.includes(m.date)) { selectMatch(m.id); return; }
      // V21: partita di un'altra settimana: si porta la vista lì (come le frecce) e si seleziona quando i dati della settimana sono arrivati (vedi subscribeWeek)
      const delta = Math.round((weekStartOf(d) - state.weekStart) / (7 * 864e5));
      changeWeek(delta);
      state.pendingSelectId = m.id;
      if (matchById(m.id) && state.matches.some((x) => x.id === m.id)) selectNewMatch(m.id);
    });
    return b;
  };
  items1.forEach((m) => row.append(pill(m)));
  if (items2.length) {
    const sep = el("div", "tlq-sep");
    sep.setAttribute("role", "separator");
    sep.setAttribute("aria-orientation", "vertical");
    sep.setAttribute("aria-label", `Settimana ${rangeLong(ws2)}, ${items2.length} da completare`);
    sep.append(el("span", "", `${sepOf(ws2)} · ${items2.length}`));
    row.append(sep);
    items2.forEach((m) => row.append(pill(m)));
  }
  if (all.length || trs.length) { wrap.append(row); band.append(wrap); }
  return band;
}
function renderTimeline(dates) {
  const g = el("div", "tl-grid");
  g.append(weekQueueBand(dates));
  // V18: sentinella + riga delle testate appiccicata (sticky) sotto la barra in alto; le colonne stanno in un contenitore a parte
  const heads = el("div", "tl-heads" + (tlCompact ? " compact" : ""));
  dates.forEach((date) => heads.append(tlDayHead(date, state.matches.filter((m) => m.date === date))));
  g.append(el("div", "tl-sentinel"), heads);
  const cols = el("div", "tl-cols");
  if (!state.matches.length && !state.weekTr.length && !dates.some((d) => slotGhostsOn(d).length)) {
    g.append(el("div", "tl-empty", "Nessuna partita in questa settimana: crea la prima con + sul giorno."));
    $("days").replaceChildren(g);
    tlStickSetup();
    return;
  }
  const now = new Date();
  const nowHM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  dates.forEach((date) => {
    const tomorrow = fmt(addDays(parse(todayStr), 1));
    const col = el("div", "tl-col" + (date === todayStr ? " today" : "") + (date < todayStr ? " past" : "") +
      (date === todayStr || date === tomorrow ? " urg" : "")); col.dataset.date = date; // V14: serve alle celle del riquadro statistiche // oggi e domani: le partite da completare risaltano di più
    // partite e allenamenti insieme, in ordine di orario
    const list = [...state.matches.filter((m) => m.date === date), ...state.weekTr.filter((t) => t.date === date), ...slotGhostsOn(date)]
      .sort((a, b) => a.time.localeCompare(b.time));
    // oggi: una linea "adesso" tra le partite già iniziate e le prossime
    const nowAt = date === todayStr ? list.findIndex((m) => m.time > nowHM) : -1;
    ["available", "unavailable"].forEach((st) => { if (isAvailOpen(date, st)) col.append(tlAvailList(date, st)); });
    let lesGrp = null; // lezioni una dopo l'altra: un solo blocco di righe compatte
    list.forEach((m, k) => {
      if (k === nowAt && k > 0) {
        const n = el("div", "tl-now");
        n.title = `Adesso, ${nowHM}`;
        col.append(n);
        lesGrp = null;
      }
      if (isTraining(m) && m.lesson) {
        if (!lesGrp) { lesGrp = el("div", "tl-les-grp"); col.append(lesGrp); }
        lesGrp.append(tlTrainingCard(m));
        return;
      }
      lesGrp = null;
      col.append(isTraining(m) ? tlTrainingCard(m) : tlCard(m));
    });
    if (!list.length) col.append(el("div", "tl-none", "Nessuna partita"));
    // doppio clic su una parte vuota della colonna: nuova partita in quel giorno
    const isEmptySpot = (t) => t === col || t.classList.contains("tl-none") || t.classList.contains("tl-now");
    col.addEventListener("mousedown", (e) => { if (e.detail > 1 && isEmptySpot(e.target)) e.preventDefault(); }); // niente testo selezionato
    col.addEventListener("dblclick", (e) => { if (isEmptySpot(e.target)) openMatchDialog(date); });
    cols.append(col);
  });
  g.append(cols);
  $("days").replaceChildren(g);
  tlStickSetup(); // V18
}

const contactedSeen = new Map(); // id partita -> quanti contattati all'ultimo disegno
// Elenco dei disponibili/indisponibili: aperto di default se c'è qualcuno, poi vale la scelta fatta a mano
// (quando arriva la prima persona in un elenco vuoto, l'elenco si apre anche se prima era stato chiuso a mano)
const availSeen = new Map(); // "data|stato" -> quanti c'erano all'ultimo disegno
function isAvailOpen(date, status) {
  const key = `${date}|${status}`;
  const n = dayPlayersByStatus(date, status).length;
  if (n > 0 && availSeen.get(key) === 0) state.availOpen.delete(key);
  availSeen.set(key, n);
  if (n === 0) return false; // V15: a 0 non c'è niente da aprire
  return state.availOpen.has(key) ? state.availOpen.get(key) : n > 0;
}
// V18: riga di un giocatore negli elenchi disponibili/indisponibili (colonna del giorno e pannello delle testate compatte)
function tlAvailRow(date, status, p, a, inPanel = false) {
  const r = el("div", `tl-slot sex-${p.sesso}`);
  const sub = status === "available" && (a.from || a.to) ? ` ${a.from || "…"}–${a.to || "…"}${a.pranzo ? " + pranzo" : ""}` : status === "available" && a.pranzo ? " + pranzo" : ""; // V37b: tutto il giorno + pranzo
  r.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}${sub ? ` · ${sub.trim()}` : ""} (clic per cambiare, trascinalo su una partita)`;
  // con la fascia oraria: l'orario va sotto il nome, il livello resta sempre a destra
  const nm = el("span", "tl-nm", `${p.cognome} ${p.nome ? p.nome[0] + "." : ""}`);
  if (sub) { r.classList.add("has-time"); nm.append(el("span", "tl-av-time", sub.trim())); }
  r.append(el("span", "tl-dot"), nm);
  const sd = inPanel ? sideBadge(p, "side tl-pop-side") : null; // V18: nel pannello anche il lato
  if (sd) r.append(sd);
  r.append(el("span", "tl-lv", fmtLevel(p.livello)));
  r.draggable = true;
  r.addEventListener("dragstart", (ev) => { ev.stopPropagation(); startDrag(ev, r, p.id, { kind: "avail", date }); if (inPanel) tlPopDragStart(); });
  r.addEventListener("dragend", () => { endDrag(); if (inPanel) tlPopDragEnd(); });
  r.addEventListener("click", (e) => { e.stopPropagation(); if (inPanel) tlPopClose(false); openStatusDialog(date, p.id); });
  return r;
}
// Elenco aperto dei disponibili o indisponibili di un giorno, in cima alla sua colonna
function tlAvailList(date, status) {
  const box = el("div", `tl-av ${status}`);
  box.append(el("div", "tl-av-head", status === "available" ? "Disponibili" : "Indisponibili"));
  const items = dayPlayersByStatus(date, status);
  if (!items.length) box.append(el("div", "tl-av-empty", "Nessuno"));
  items.forEach(({ p, a }) => box.append(tlAvailRow(date, status, p, a))); // V18: la riga serve anche al pannello delle testate compatte
  box.addEventListener("dragover", (e) => { if (!state.dragging) return; e.preventDefault(); box.classList.add("over"); });
  box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("over"); });
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnZone(d, date, status);
  });
  return box;
}

// ------------------------------------------------------------------
// V18: testate fisse e compatte (PC, >= 1200px) + pannello dei disponibili/indisponibili
// ------------------------------------------------------------------
let tlCompact = false;          // le testate sono appiccicate in alto e ridotte a una riga
let tlPop = null;               // { date, status } del pannello aperto
let tlFull = 96;                // altezza naturale della testata completa
const TL_BAR = 40;              // altezza della testata compatta
// V19: al PC le partite stanno in un riquadro alto quanto la finestra (.main-col) che scorre al suo interno (in verticale e, sotto i 1200px, anche in orizzontale):
// le testate sono appiccicate con top negativo dentro il riquadro, la parte alta (tenuta per non far saltare le colonne) resta tagliata dal bordo del riquadro
const tlCanStick = () => matchMedia("(min-width: 761px)").matches;
const tlReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let tlRaf = 0;
let tlLastLeft = 0;
const tlScroller = () => document.querySelector(".main-col");
let tlMeasured = false; // V26: l'altezza della testata non cambia a ogni render: si misura la prima volta e al ridimensionamento
function tlStickSetup() {
  if (!$("days").querySelector(".tl-heads")) return;
  if (tlMeasured) { // V26: niente letture di layout forzate (due layout completi sull'albero appena rifatto): si riusa l'altezza nota, la posizione si controlla al frame dopo
    const heads = $("days").querySelector(".tl-heads");
    heads.classList.toggle("compact", tlCompact && tlCanStick());
    heads.style.setProperty("--tl-full", tlFull + "px");
    heads.style.setProperty("--tl-top", -(tlFull - TL_BAR) + "px");
    tlStickKick();
    tlPopSync();
    return;
  }
  tlStickMeasure();
  tlStickUpdate();
  tlPopSync();
}
function tlStickMeasure() {
  const heads = $("days").querySelector(".tl-heads");
  if (!heads) return;
  tlMeasured = true;
  heads.style.removeProperty("--tl-full");
  heads.classList.remove("compact");
  const first = heads.firstElementChild;
  tlFull = Math.max(TL_BAR + 8, Math.round(first ? first.getBoundingClientRect().height : 96));
  heads.classList.toggle("compact", tlCompact && tlCanStick());
  heads.style.setProperty("--tl-full", tlFull + "px");
  // V19: top negativo: la parte alta della testata (sopra la barra compatta) esce dal riquadro e viene tagliata; sotto non si sposta niente
  heads.style.setProperty("--tl-top", -(tlFull - TL_BAR) + "px");
}
function tlStickUpdate() {
  tlRaf = 0;
  const s = $("days").querySelector(".tl-sentinel"), heads = $("days").querySelector(".tl-heads"), sc = tlScroller();
  if (!s || !heads || !sc) return;
  if (sc.scrollLeft !== tlLastLeft) { tlLastLeft = sc.scrollLeft; tlPopClose(false); } // V19: scorrendo di lato il pannello si chiude
  const want = tlCanStick() && s.getBoundingClientRect().top <= sc.getBoundingClientRect().top - (tlFull - TL_BAR) + 0.5; // appiccicata davvero: si compatta
  if (want === tlCompact) return;
  tlCompact = want;
  if (!tlReduced()) {
    heads.classList.add("anim");
    clearTimeout(heads._animT);
    heads._animT = setTimeout(() => heads.classList.remove("anim"), 220);
  }
  heads.classList.toggle("compact", tlCompact);
  if (!tlCompact) tlPopClose(false);
  document.querySelectorAll(".tl-head button.tl-free:not(.zero)").forEach((b) => { // aria-expanded segue la modalità
    b.setAttribute("aria-expanded", String(tlCompact ? !!(tlPop && tlPop.date === b.dataset.date && tlPop.status === b.dataset.status) : isAvailOpen(b.dataset.date, b.dataset.status)));
  });
}
const tlStickKick = () => { if (!tlRaf) tlRaf = requestAnimationFrame(tlStickUpdate); };
tlScroller().addEventListener("scroll", tlStickKick, { passive: true }); // V19: scorre il riquadro, non la finestra
addEventListener("resize", () => { tlStickMeasure(); tlStickKick(); tlPopSync(); });
document.fonts?.ready.then(() => { tlStickMeasure(); tlStickKick(); }); // V26: dopo il caricamento dei font l'altezza naturale può cambiare

const tlPopEl = el("div", "tl-pop");
tlPopEl.hidden = true;
tlPopEl.setAttribute("role", "dialog"); // non modale: la pagina dietro resta usabile
document.body.append(tlPopEl);
const tlPopBtn = () => (tlPop ? document.querySelector(`.tl-head button.tl-free[data-date="${tlPop.date}"][data-status="${tlPop.status}"]`) : null);
function tlPopHide() {
  tlPopEl.hidden = true; tlPopEl.classList.remove("gone"); tlPopEl.replaceChildren();
  document.querySelectorAll(".tl-head button.tl-free.pop-open").forEach((b) => { b.classList.remove("pop-open"); b.setAttribute("aria-expanded", "false"); });
}
function tlPopToggle(date, status) {
  if (tlPop && tlPop.date === date && tlPop.status === status) { tlPopClose(true); return; }
  tlPop = { date, status };
  tlPopSync(true);
}
// ridisegna (o nasconde) il pannello secondo lo stato; focus = porta il fuoco sul titolo (solo all'apertura)
function tlPopSync(focus = false) {
  if (!tlPop) { tlPopHide(); return; }
  const btn = tlPopBtn();
  if (!tlCompact || !btn || btn.classList.contains("zero")) { // modalità completa, altra settimana o elenco svuotato
    tlPop = null; tlPopHide(); return;
  }
  const { date, status } = tlPop;
  const d = parse(date);
  const title = `${status === "available" ? "Disponibili" : "Indisponibili"} · ${capFirst(fmtWeekday.format(d).replace(".", ""))} ${d.getDate()}`;
  const h = el("h3", "tl-pop-title", title);
  h.tabIndex = -1;
  const head = el("div", "tl-pop-head");
  head.append(h, iconBtn("close", "Chiudi", () => tlPopClose(true), "sm"));
  const list = el("div", `tl-av tl-pop-list ${status}`);
  dayPlayersByStatus(date, status).forEach(({ p, a }) => list.append(tlAvailRow(date, status, p, a, true)));
  const had = tlPopEl.contains(document.activeElement);
  tlPopEl.replaceChildren(head, list);
  tlPopEl.setAttribute("aria-label", title);
  document.querySelectorAll(".tl-head button.tl-free.pop-open").forEach((b) => { if (b !== btn) { b.classList.remove("pop-open"); b.setAttribute("aria-expanded", "false"); } });
  btn.classList.add("pop-open"); btn.setAttribute("aria-expanded", "true");
  // posizione: sotto la barra compatta, larga come la colonna (min 220), mai fuori dallo schermo
  const br = btn.closest(".tl-head").getBoundingClientRect();
  const w = Math.max(220, Math.round(br.width));
  const left = Math.max(8, Math.min(Math.round(br.left), innerWidth - w - 8));
  tlPopEl.style.cssText = `left:${left}px;top:${Math.round(br.bottom + 4)}px;width:${w}px;max-height:${Math.floor(innerHeight * 0.5)}px`;
  tlPopEl.hidden = false;
  if (focus || had) h.focus({ preventScroll: true });
}
function tlPopClose(restoreFocus) {
  if (!tlPop) return;
  const btn = tlPopBtn();
  tlPop = null;
  tlPopHide();
  if (restoreFocus && btn) btn.focus({ preventScroll: true });
}
// Trascinamento dal pannello: il pannello diventa invisibile e trasparente agli eventi (resta nel DOM: la riga trascinata
// deve esserci ancora perché «dragend» arrivi), così le partite sotto sono bersagli liberi; a fine trascinamento si chiude.
function tlPopDragStart() { requestAnimationFrame(() => tlPopEl.classList.add("gone")); }
function tlPopDragEnd() { tlPopClose(false); }
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && tlPop && !document.querySelector("dialog:modal")) { e.preventDefault(); tlPopClose(true); }
});
document.addEventListener("pointerdown", (e) => {
  if (!tlPop) return;
  if (tlPopEl.contains(e.target) || e.target.closest(".tl-head button.tl-free")) return; // il clic sul conteggio lo gestisce il conteggio
  tlPopClose(false);
}, true);

// Intestazione del giorno: nome (vista espansa), stato, liberi e indisponibili (pannello + ci si trascina sopra), nuova partita
function tlDayHead(date, list) {
  const d = parse(date);
  const hd = el("div", "tl-head" + (date === todayStr ? " today" : "") + (date < todayStr ? " past" : "")); // V16: giorni passati attenuati
  const top = el("div", "tl-head-top");
  const name = el("button", "tl-dayname");
  name.type = "button";
  name.title = "Apri la vista del giorno";
  name.append(el("span", "wd", fmtWeekday.format(d)), el("span", "dd", String(d.getDate())));
  if (date === todayStr) { name.append(el("span", "tl-oggi", "Oggi")); name.title = `Apri la vista del giorno (${capFirst(fmtLong.format(d))})`; } // V16: pastiglia «Oggi»
  name.addEventListener("click", () => openDay(date));
  top.append(name, iconBtn("exercise", "Nuovo allenamento", () => openTrainingDialog(date), "sm tl-add tl-add-tr"),
    iconBtn("add", "Nuova partita", () => openMatchDialog(date), "sm tl-add"));
  const meta = el("div", "tl-meta");
  // "N liberi" / "N indisp.": la freccia apre l'elenco in cima alla colonna del giorno; ci si trascina sopra un giocatore
  // V15: pastiglie compatte: solo il numero (testo completo in aria-label/title); a 0 non si aprono ma restano bersagli di trascinamento
  const chip = (status, ic, n, label, title) => {
    const key = `${date}|${status}`;
    const zero = n === 0;
    const open = !zero && isAvailOpen(date, status);
    const b = el("button", `tl-free ${status}` + (open ? " open" : "") + (zero ? " zero" : ""));
    b.type = "button";
    b.dataset.date = date; b.dataset.status = status; // V18
    const popOpen = !zero && tlCompact && !!tlPop && tlPop.date === date && tlPop.status === status;
    if (popOpen) b.classList.add("pop-open");
    if (zero) b.setAttribute("aria-disabled", "true");
    else b.setAttribute("aria-expanded", String(tlCompact ? popOpen : open)); // V18: in modalità compatta «aperto» = pannello a comparsa
    if (!zero) b.append(icon("chevron_right", "tl-ct-chev"));
    b.append(icon(ic), el("span", "tl-fn", String(n)));
    b.title = `${n} ${label} — ${title}`; // V15
    b.setAttribute("aria-label", b.title);
    b.addEventListener("click", () => {
      if (zero) return;
      if (tlCompact) { tlPopToggle(date, status); return; } // V18: testata compatta: pannello a comparsa invece della lista in colonna
      state.availOpen.set(key, !open);
      render();
    });
    b.addEventListener("dragover", (e) => { if (!state.dragging) return; e.preventDefault(); b.classList.add("over"); });
    b.addEventListener("dragleave", () => b.classList.remove("over"));
    b.addEventListener("drop", (e) => {
      e.preventDefault();
      const dr = state.dragging;
      clearDropClasses();
      if (dr) dropOnZone(dr, date, status);
    });
    return b;
  };
  const free = dayPlayersByStatus(date, "available").length;
  const no = dayPlayersByStatus(date, "unavailable").length;
  meta.append(chip("available", "person", free, free === 1 ? "libero" : "liberi",
    "mostra/nascondi i disponibili di questo giorno (trascina qui un giocatore per segnarlo disponibile)"));
  meta.append(chip("unavailable", "person_off", no, no === 1 ? "indisponibile" : "indisponibili",
    "mostra/nascondi gli indisponibili di questo giorno (trascina qui un giocatore per segnarlo indisponibile)"));
  const st = matchesStatus(list);
  const line = el("div", "tl-status");
  line.append(st || el("span", "muted", "nessuna partita"));
  hd.append(top, meta, line);
  const dn = nbDayChip(date, "tl-note"); // V44: nota «per questo giorno»
  if (dn) hd.append(dn);
  return hd;
}

// V40: riga ospite nel tabellone (PC): posto pieno ma neutro, nome in corsivo, «ospite», Collega e ×
function tlGuestRow(m, nm) {
  const r = el("div", "tl-slot guest");
  r.title = `${nm} · ospite (non è tra i giocatori)`;
  r.append(el("span", "tl-dot"), el("span", "tl-nm", nm), el("span", "tl-guest-tag", "ospite"));
  const bx = el("span", "tl-guest-btns");
  bx.append(guestLinkBtn(m, nm), guestRemoveBtn(m, nm));
  r.append(bx);
  r.addEventListener("click", (e) => { e.stopPropagation(); if (state.selectedMatchId !== m.id) selectMatch(m.id); });
  return r;
}
// Partita nel tabellone: orario, tipo, i quattro posti (i contattati occupano i posti liberi "in attesa")
function tlCard(m) {
  const t = TYPES[m.type] || TYPES.X;
  const full = seats(m) >= 4;
  const sel = m.id === state.selectedMatchId;
  // passata e mai completata: neutra, non c'è più niente da organizzare
  const c = el("div", `tl-match ${full ? "full" : isGone(m) ? "gone" : "open"}${sel ? " sel" : ""}`);
  c.dataset.id = m.id;
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  c.setAttribute("aria-pressed", String(sel));
  c.setAttribute("aria-label", `${m.time}, partita ${t.adj}, ${full ? "completa" : `mancano ${freeSeats(m)}`}` +
    (m.contacted.length ? `, ${ctPending(m).length} contattati in attesa` + (ctNo(m).length ? `, ${ctNo(m).length} hanno detto no` : "") : "")); // V27
  const head = el("div", "tl-mh");
  // nelle colonne strette il tipo diventa una sigla (M, F, Mx): il nome intero resta nel suggerimento
  const ty = el("span", "tl-type");
  ty.title = t.label;
  ty.append(el("span", "tl-type-l", t.short), el("span", "tl-type-s", m.type === "X" ? "Mx" : m.type === "F" ? "F" : "M"));
  head.append(el("span", "tl-time", m.time), ty);
  const flags = el("span", "tl-flags");
  if (m.nota) {
    const n = icon("sticky_note_2", noteUnread(m) ? "new" : "");
    n.title = `${noteUnread(m) ? "Nota nuova" : "Nota"} · ${noteAuthor(m)}\n${m.nota}`;
    flags.append(n);
  }
  const win = matchWinner(m);
  const due = m.date < todayStr && teamsComplete(m) && !win;
  if (due) { const w = icon("emoji_events", "tl-due"); w.title = "Giocata: chi ha vinto? Scegli nel pannello"; flags.append(w); }
  else if (full) { const ok = icon("check", "tl-ok"); ok.title = "Completa"; flags.append(ok); }
  else flags.append(el("span", "tl-miss", `–${freeSeats(m)}`));
  flags.lastChild.title ||= `Mancano ${freeSeats(m)} giocatori`;
  head.append(flags);
  c.append(head);

  const row = (pid, from, pending = false) => {
    const p = state.players.get(pid);
    const r = el("div", `tl-slot sex-${p ? p.sesso : "M"}${pending ? " pending" : ""}`);
    if (!p) { r.append(el("span", "tl-dot"), el("span", "tl-nm", "?")); return r; }
    r.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}` + (pending ? " · contattato, in attesa di risposta" : "") + "\nDoppio clic: profilo · trascinalo per spostarlo";
    r.append(el("span", "tl-dot"), // anche i contattati hanno il pallino del sesso: serve per i misti
      el("span", "tl-nm", `${p.cognome} ${p.nome ? p.nome[0] + "." : ""}`), el("span", "tl-lv", fmtLevel(p.livello)));
    if (pending) { const bx = el("span", "tl-ct-btns"); bx.append(...contactBtns(m, pid)); r.append(bx); }
    r.draggable = true;
    // clic: apre la partita nel pannello; doppio clic: il profilo del giocatore
    r.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.detail > 1) openPlayerDialog(pid);
      else if (csOpen()) csShow(pid); // SIDEBAR v12: con le statistiche aperte il clic sul nome le porta a quel giocatore (la partita non si seleziona)
      else if (state.selectedMatchId !== m.id) selectMatch(m.id);
    });
    r.addEventListener("dragstart", (ev) => { ev.stopPropagation(); startDrag(ev, r, pid, from); });
    r.addEventListener("dragend", endDrag);
    return r;
  };
  const inMatch = { kind: "match", matchId: m.id };
  const asContact = { kind: "contacted", matchId: m.id };
  // posto libero: rosa con ♀ se manca una donna, blu con ♂ se manca un uomo
  const emptyRow = (sx = "") => {
    const r = el("button", `tl-slot empty${sx ? " sex-" + sx : ""}`);
    r.type = "button";
    r.title = (sx === "F" ? "Manca una donna" : sx === "M" ? "Manca un uomo" : "Posto libero") + "\nDoppio clic: scegli chi metterci";
    const nm = el("span", "tl-nm");
    if (sx) nm.append(el("span", "slot-sx", sx === "F" ? "♀" : "♂"), " ");
    nm.append("posto libero");
    r.append(el("span", "tl-dot"), nm);
    // clic: apre la partita nel pannello; doppio clic: la scelta del giocatore per quel posto
    r.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.detail > 1) openPicker({ kind: "match", matchId: m.id });
      else if (state.selectedMatchId !== m.id) selectMatch(m.id);
    });
    return r;
  };
  const slots = el("div", "tl-slots");
  let leftSeats = freeSeats(m); // V40
  if (hasTeams(m)) {
    TEAMS.forEach((tm) => {
      const ids = teamIds(m, tm);
      const pr = el("div", "tl-pair" + (win === tm ? " won" : ""));
      ids.forEach((id) => pr.append(row(id, inMatch)));
      const have = new Set(ids.map((x) => state.players.get(x)?.sesso));
      const free = m.type === "X" ? ["M", "F"].filter((x) => !have.has(x)) : ["M", "M"].map(() => (m.type === "F" ? "F" : "M"));
      for (let k = ids.length; k < 2 && leftSeats > 0; k++, leftSeats--) pr.append(emptyRow(free[k - ids.length] || "")); // V40: gli ospiti occupano posti
      if (win === tm) { const w = icon("emoji_events", "tl-win"); w.title = `Ha vinto la coppia ${tm}`; pr.append(w); }
      slots.append(pr);
    });
    m.players.filter((id) => !m.teams[id]).forEach((id) => slots.append(row(id, inMatch)));
    guestsOf(m).forEach((nm) => slots.append(tlGuestRow(m, nm))); // V40
  } else {
    m.players.forEach((id) => slots.append(row(id, inMatch)));
    guestsOf(m).forEach((nm) => slots.append(tlGuestRow(m, nm))); // V40
    // posti liberi per sesso, come nel pannello: prima gli uomini che mancano, poi le donne
    const need = t.need || { M: 4, F: 0 };
    const cnt = (x) => m.players.filter((id) => state.players.get(id)?.sesso === x).length;
    const free = [...Array(Math.max(0, need.M - cnt("M"))).fill("M"), ...Array(Math.max(0, need.F - cnt("F"))).fill("F")];
    for (let k = m.players.length; k < m.players.length + freeSeats(m); k++) slots.append(emptyRow(free[k - m.players.length] || "")); // i posti restano liberi finché nessuno conferma
  }
  c.append(slots);
  // giocata e completa: risultato e voto di equilibrio in una riga, senza aprire il pannello
  if (full && m.date <= todayStr && ((m.sets || []).length || m.rating)) {
    const r = el("div", "tl-res");
    if ((m.sets || []).length) r.append(el("span", "tl-sets", m.sets.map((x) => `${x.a}-${x.b}`).join(" ")));
    if (m.rating) { const st = el("span", "tl-rt"); st.title = "Voto di equilibrio"; st.append(icon("star"), String(m.rating)); r.append(st); }
    c.append(r);
  }
  // contattati (in attesa di risposta): sotto i posti, chiusi in una riga che si apre con la freccia.
  // Tutta la zona accetta il trascinamento: un giocatore della partita torna tra i contattati
  const ctZone = el("div", "tl-ct");
  if (!full && m.contacted.length) {
    // aperta di default; se si svuota e poi torna qualcuno, si riapre anche se era stata chiusa a mano
    if (contactedSeen.get(m.id) === 0) state.contactedOpen.delete(m.id);
    const open = state.contactedOpen.has(m.id) ? state.contactedOpen.get(m.id) : true;
    const tg = el("button", "tl-ct-toggle" + (open ? " open" : "") + (ctNo(m).length ? " has-no" : ""));
    tg.type = "button";
    tg.setAttribute("aria-expanded", String(open));
    tg.title = open ? "Nascondi i contattati" : "Mostra i contattati";
    tg.append(icon("chevron_right", "tl-ct-chev"), icon("call", "tl-pend"), el("span", "tl-ct-txt", ctLabel(m))); // V27: «3 contattati · 1 no»
    tg.addEventListener("click", (e) => {
      e.stopPropagation();
      state.contactedOpen.set(m.id, !open);
      render();
    });
    ctZone.append(tg);
    if (open) {
      const ct = el("div", "tl-ct-list");
      ctPending(m).forEach((id) => ct.append(row(id, asContact, true)));
      const noL = ctNoLine(m, "tl-no"); if (noL) ct.append(noL); // V27
      ctZone.append(ct);
    }
  } else if (!full || m.players.some((id) => wasContacted(m, id))) {
    // nessun contattato: una riga sottile, che resta il punto dove riportarli trascinandoli
    const none = el("button", "tl-ct-none");
    none.type = "button";
    none.title = "Nessun contattato: trascina qui un giocatore per segnarlo come contattato";
    none.append(icon("call", "tl-pend"), el("span", "tl-ct-txt", "0 contattati"));
    none.addEventListener("click", (e) => { e.stopPropagation(); openPicker({ kind: "contacted", matchId: m.id }); });
    ctZone.append(none);
  }
  if (ctZone.childNodes.length) {
    ctZone.addEventListener("dragover", (e) => {
      const d = state.dragging;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      c.classList.remove("drop-ok", "drop-no");
      const chk = checkContact(d.pid, m, d.from.kind === "match" ? d.from.matchId : null);
      ctZone.classList.toggle("drop-ok", chk.ok);
      ctZone.classList.toggle("drop-no", !chk.ok && !chk.same);
    });
    ctZone.addEventListener("dragleave", (e) => { if (!ctZone.contains(e.relatedTarget)) ctZone.classList.remove("drop-ok", "drop-no"); });
    ctZone.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const d = state.dragging;
      clearDropClasses();
      if (d) dropOnContacted(d, m);
    });
    c.append(ctZone);
  }
  contactedSeen.set(m.id, m.contacted.length);
  c.addEventListener("click", (e) => { if (e.detail <= 1) selectMatch(m.id); }); // il doppio clic non la richiude
  c.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === c) { e.preventDefault(); selectMatch(m.id); } });
  matchDropTarget(c, m);
  return c;
}

/* ------------------------------------------------------------------ *
 *  PC: pannello di contesto sopra l'elenco giocatori
 *  - partita selezionata: il suo dettaglio completo
 *  - "N liberi" di un giorno: disponibili e indisponibili (ci si trascina dentro)
 *  - altrimenti: cosa c'è da fare questa settimana
 * ------------------------------------------------------------------ */
// "Oggi" o "Domani" al posto della data, per le partite più vicine (altrimenti null)
function relDay(date) {
  if (date === todayStr) return "Oggi";
  if (date === fmt(addDays(parse(todayStr), 1))) return "Domani";
  return null;
}

function renderCtx() {
  const head = $("ctx-head"), body = $("ctx-body");
  if (isMobile()) { head.replaceChildren(); body.replaceChildren(); return; }
  // vista espansa del giorno: il pannello mostra disponibili e indisponibili di quel giorno, sopra "Livelli da rivedere"
  if (state.focusDay) {
    head.replaceChildren();
    body.replaceChildren(zone(state.focusDay, "available", "Disponibili", true), zone(state.focusDay, "unavailable", "Indisponibili", true)); // V25: vuoti = una riga sola (vedi zone)
    return;
  }
  const sel = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  const close = (fn) => iconBtn("close", "Chiudi", fn, "sm ctx-close");
  if (sel) {
    const d = parse(sel.date);
    const t = TYPES[sel.type] || TYPES.X;
    // titolo = intestazione della partita: orario e tipo nel suo colore; sotto, giorno e azioni
    const h2 = el("h2", "ctx-match-title");
    h2.append(el("span", "", sel.time), el("span", `badge type-${sel.type}`, t.label));
    const sub = el("div", "ctx-sub");
    sub.append(el("p", "", `${relDay(sel.date) || `${capFirst(fmtWeekday.format(d))} ${fmtDayMonth.format(d)}`} · 90 min`), matchActs(sel));
    head.replaceChildren(el("div", "ctx-title"), close(() => selectMatch(sel.id)));
    head.firstChild.append(h2, sub);
    body.replaceChildren(matchCard(sel, true, true));
    return;
  }
  if (state.panelDay && weekDates().includes(state.panelDay)) {
    const date = state.panelDay;
    head.replaceChildren(el("div", "ctx-title"), close(() => { state.panelDay = null; render(); }));
    head.firstChild.append(el("h2", "", `Disponibilità di ${fmtLong.format(parse(date))}`),
      el("p", "", "Trascina qui un giocatore per segnarlo, o sulle partite per metterlo in campo."));
    body.replaceChildren(zone(date, "available", "Disponibili", true), zone(date, "unavailable", "Indisponibili", true));
    return;
  }
  state.panelDay = null;
  head.replaceChildren(); // REDESIGN v4: il titolo è quello del gruppo «Da fare»
  const parts = [];
  // partite giocate con le coppie ma senza vincitore: si sceglie qui con un clic
  const due = state.matches.filter((m) => m.date < todayStr && teamsComplete(m) && !matchWinner(m))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  if (due.length) {
    const sec = el("section", "ctx-sec");
    sec.append(el("h3", "", `Chi ha vinto? `), );
    sec.firstChild.prepend(icon("emoji_events"));
    sec.firstChild.append(el("span", "muted", String(due.length)));
    due.forEach((m) => {
      const r = el("div", "ctx-row");
      const names = (tm) => teamIds(m, tm).map((x) => state.players.get(x)?.cognome || "?").join(" – ");
      const when = el("span", "ctx-when");
      when.append(el("b", "", m.time), document.createTextNode(fmtWeekday.format(parse(m.date))));
      const main = el("div", "ctx-main link");
      main.title = "Apri la partita";
      main.addEventListener("click", () => selectMatch(m.id));
      main.append(el("span", "ctx-l2", `A: ${names("A")}`), el("span", "ctx-l2", `B: ${names("B")}`));
      const seg = el("span", "win-quick");
      TEAMS.forEach((tm) => {
        const b = el("button", "win-btn", tm);
        b.type = "button";
        b.title = `Ha vinto la coppia ${tm}: ${names(tm)}`;
        b.addEventListener("click", () => setWinner(m, tm));
        seg.append(b);
      });
      r.append(when, main, seg);
      sec.append(r);
    });
    parts.push(sec);
  }
  // REDESIGN v4: le partite aperte stanno nella fascia sopra la settimana; gli «Allievi da collegare» sono righe del gruppo «Da fare»
  // V23: se una riga è in modifica, il riattacco della colonna le toglierebbe il fuoco (e il focusout salverebbe): lo si rimette subito
  const ed = dfEditing ? document.querySelector("input.df-edit") : null;
  const edSel = ed ? [ed.selectionStart, ed.selectionEnd] : null;
  // V24: lo stesso vale per il campo «Aggiungi…» (resta a fuoco dopo l'invio per scrivere il promemoria successivo)
  const ti = document.activeElement === todoInput() ? todoInput() : null;
  const tiSel = ti ? [ti.selectionStart, ti.selectionEnd] : null;
  dfReflow = true;
  body.replaceChildren(dfPcSection(), ...parts);
  if (ed?.isConnected) { ed.focus(); ed.setSelectionRange(edSel[0], edSel[1]); }
  if (ti?.isConnected && document.activeElement !== ti) { ti.focus({ preventScroll: true }); ti.setSelectionRange(tiSel[0], tiSel[1]); }
  dfReflow = false;
}

// Partita passata che non è mai arrivata a 4: non è più "da completare"
function isGone(m) { return seats(m) < 4 && m.date < todayStr; }
// Partite complete, da completare e passate incomplete (servono per giorno, settimana e striscia dei giorni)
function matchCounts(matches) {
  const todo = matches.filter((m) => seats(m) < 4 && !isGone(m)).length;
  const gone = matches.filter(isGone).length;
  return { total: matches.length, todo, gone };
}
// "2 partite · 1 da completare" oppure "2 partite · complete"
function matchesStatus(matches) {
  const { total, todo, gone } = matchCounts(matches);
  if (!total) return null;
  const s = el("span", "match-status-line");
  s.append(el("span", "st-n", `${total} partit${total === 1 ? "a" : "e"}`), el("span", "st-sep", " · ")); // V46: due pezzi (nel tabellone, se non ci stanno, vanno su due righe)
  if (todo) s.append(el("span", "st-todo", `${todo} da completare`));
  else if (gone) s.append(el("span", "st-gone", `${gone} incomplet${gone === 1 ? "a" : "e"}`));
  else {
    const ok = el("span", "st-done");
    ok.append(icon("check"), document.createTextNode(total === 1 ? "completa" : "complete"));
    s.append(ok);
  }
  return s;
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

/* V29: pressione lunga sulla scheda della partita (telefono) = foglio dal basso con le azioni.
 * Scelta: dialog nuovo (#match-sheet) e non openMenu: openMenu è un popover ancorato a un pulsante, qui serve un bottom sheet
 * come gli altri fogli (maniglia, angoli, tocco fuori e trascinamento giù li dà già il CSS/swipeToClose dei dialog). */
const LP_MS = 500, LP_MOVE = 10;
// elementi sui quali la pressione lunga NON agisce (restano swipe, trascinamenti, tocchi): righe giocatore, «Manca N», contattati, pulsanti, link, campi
const LP_SKIP = "button:not(.match-select):not(.chev-btn), a, input, textarea, select, label, [draggable=true], [contenteditable], .chip, .contacted, .slot-miss, .teams, .slots, .match-note, .swap-hint, .rating, .score-line";
let lpOpenedAt = 0;
function attachMatchLongPress(card, m, openSheet = openMatchSheet, scrollCancel = true) { // V36: anche per gli allenamenti (openSheet). V41: scrollCancel=false per le righe del foglio (si rifanno spesso: niente ascoltatori globali)
  let t = null, x0 = 0, y0 = 0;
  const cancel = () => { clearTimeout(t); t = null; };
  const ok = (target) => target instanceof Element && !target.closest(LP_SKIP);
  card.addEventListener("pointerdown", (e) => {
    cancel();
    card._lpAt = 0; // un nuovo tocco non è il rilascio della pressione lunga
    if (!isMobile() || (e.pointerType === "mouse" && e.button !== 0) || !e.isPrimary || !ok(e.target)) return;
    x0 = e.clientX; y0 = e.clientY;
    t = setTimeout(() => {
      t = null;
      card._lpAt = Date.now(); // il click che segue il rilascio non deve aprire/chiudere la partita
      navigator.vibrate?.(10);
      openSheet(m);
    }, LP_MS);
  });
  card.addEventListener("pointermove", (e) => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > LP_MOVE) cancel(); });
  ["pointerup", "pointercancel", "pointerleave", "dragstart"].forEach((n) => card.addEventListener(n, cancel));
  card.addEventListener("touchmove", cancel, { passive: true });
  if (scrollCancel) addEventListener("scroll", cancel, true);
  card.addEventListener("click", (e) => {
    if (card._lpAt && Date.now() - card._lpAt < 1200) { e.stopPropagation(); e.preventDefault(); card._lpAt = 0; }
  }, true);
  // menu contestuale (tasto destro, tasto «menu», lettori di schermo; su Android è anche la pressione lunga nativa): stesso foglio
  card.addEventListener("contextmenu", (e) => {
    if (!isMobile() || !ok(e.target)) return;
    e.preventDefault();
    cancel();
    if (!$("match-sheet").open) openSheet(m);
  });
}
function openMatchSheet(m) {
  const dlg = $("match-sheet");
  if (dlg.open) return;
  const t = TYPES[m.type] || TYPES.X;
  const d = fmtLong.format(parse(m.date));
  $("ms-title").textContent = `${d.charAt(0).toUpperCase()}${d.slice(1)} · ${m.time}`;
  $("ms-sub").textContent = `${t.label} · ${seats(m)}/4`;
  const rows = [
    ["content_copy", "Copia", () => copyMatch(m)],
    ["sticky_note_2", m.nota ? "Nota" : "Aggiungi nota", () => openNoteDialog(m)],
    ["edit", "Modifica", () => openMatchDialog(m.date, m)],
    ["delete", "Elimina", () => deleteMatch(m), true],
  ];
  $("ms-list").replaceChildren(...rows.map(([ic, label, fn, danger]) => {
    const b = el("button", "ms-act" + (danger ? " danger" : ""));
    b.type = "button";
    b.append(icon(ic), el("span", "", label));
    b.addEventListener("click", () => { dlg.close(); fn(); });
    return b;
  }));
  lpOpenedAt = Date.now();
  dlg.showModal();
}
$("match-sheet").addEventListener("click", (e) => { // tocco fuori dal foglio = chiude (ma non col rilascio della pressione lunga)
  if (e.target === $("match-sheet") && Date.now() - lpOpenedAt > 450) $("match-sheet").close();
});
// V29: avviso una sola volta
function maybeLongPressHint() {
  try {
    if (!isMobile() || state.tab !== "week" || localStorage.getItem("hint-lp") || !document.querySelector(".match")) return;
    localStorage.setItem("hint-lp", "1");
  } catch { return; }
  setTimeout(() => toast("Tieni premuto una partita per copiarla, modificarla o eliminarla", 6000), 700);
}

// V28: riassunto di una partita da completare a scheda chiusa (telefono): «Bittarelli L., Boco A. · 1 contattato»
function openSummary(m) {
  const box = el("div", "match-sum match-sum-open");
  const line = el("div", "ms-line");
  const ps = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const nmS = el("span", "ms-names");
  [...ps.map((p) => shortName(p).trim()), ...guestsOf(m)].forEach((n, i) => { // V40: gli ospiti col nome scritto, in corsivo
    if (i) nmS.append(document.createTextNode(", "));
    nmS.append(i < ps.length ? document.createTextNode(n) : el("i", "ms-guest", n));
  });
  if (!nmS.childNodes.length) nmS.textContent = "Nessun giocatore";
  line.append(nmS);
  box.append(line);
  if (m.contacted.length) { const l2 = el("div", "ms-line ms-ctline"); l2.append(el("span", "ms-ct", ctLabel(m))); box.append(l2); } // contattati su una seconda riga
  return box;
}
// detail = dettaglio nel pannello al PC: sempre aperta, il clic non toglie la selezione
// pulsante della nota: pieno se c'è, con il puntino se è nuova
function noteBtn(m) {
  const unread = m.nota && noteUnread(m);
  const nb = iconBtn("sticky_note_2", "", () => openNoteDialog(m), "note-btn" + (m.nota ? " has-note" : "") + (unread ? " unread" : ""));
  nb.title = m.nota ? `${unread ? "Nota nuova" : "Nota"} · ${noteAuthor(m)}\n${m.nota}` : "Aggiungi una nota";
  nb.setAttribute("aria-label", m.nota ? (unread ? "Nota nuova della partita: apri" : "Nota della partita: apri") : "Aggiungi una nota alla partita");
  return nb;
}
// azioni a vista, da sinistra: copia, nota, modifica, elimina
function matchActs(m) {
  const acts = el("div", "match-acts");
  acts.append(
    iconBtn("content_copy", "Copia il messaggio per WhatsApp", () => copyMatch(m), "act-copy"),
    noteBtn(m),
    iconBtn("edit", "Modifica orario e tipo", () => openMatchDialog(m.date, m), "act-edit"),
    iconBtn("delete", `Elimina la partita delle ${m.time}`, () => deleteMatch(m), "del-btn"),
  );
  return acts;
}

// Riassunto di una partita completa a scheda chiusa: coppie (o i quattro cognomi) e risultato
function matchSummary(m) {
  const box = el("div", "match-sum");
  const nm = (id) => {
    const p = state.players.get(id);
    const s = el("span", `ms-p sex-${p ? p.sesso : "M"}`);
    if (m.type === "X") s.append(el("span", "ms-dot"));
    s.append(document.createTextNode(p ? p.cognome : "?"));
    return s;
  };
  const w = matchWinner(m);
  if (teamsComplete(m)) {
    const line = el("div", "ms-line ms-teams");
    TEAMS.forEach((tm, i) => {
      if (i) line.append(el("span", "ms-vs", "vs"));
      const pr = el("span", "ms-pair" + (w === tm ? " won" : ""));
      teamIds(m, tm).forEach((id, k) => { if (k) pr.append(el("span", "ms-sep", "–")); pr.append(nm(id)); });
      if (w === tm) pr.append(icon("emoji_events", "ms-win"));
      line.append(pr);
    });
    box.append(line);
    const sets = m.sets || [];
    if (sets.length) box.append(el("div", "ms-line ms-score", sets.map((x) => `${x.a}-${x.b}`).join("  ")));
  } else {
    const line = el("div", "ms-line");
    m.players.forEach((id, k) => { if (k) line.append(el("span", "ms-sep", "·")); line.append(nm(id)); });
    guestsOf(m).forEach((g, k) => { if (m.players.length || k) line.append(el("span", "ms-sep", "·")); line.append(el("i", "ms-guest", g)); }); // V40
    box.append(line);
  }
  return box;
}

function matchCard(m, ex = false, detail = false) {
  const t = TYPES[m.type] || TYPES.X;
  const full = seats(m) >= 4;
  // le complete hanno una chiave a parte: un "aperto" ricordato quando era ancora da completare non le tiene aperte
  const key = `${detail ? "d" : ex ? "x" : ""}match:${m.id}${full ? ":full" : ""}`;
  // V28: al telefono ogni partita si apre/chiude toccando la riga in alto (niente più selezione)
  const mob = isMobile() && !ex && !detail;
  // aperta di default; al telefono le complete partono chiuse (basta il riassunto), si aprono col tocco
  const def = !(full && mob);
  const soon = m.date === todayStr || m.date === fmt(addDays(parse(todayStr), 1)); // oggi o domani: da completare con urgenza
  const card = el("div", `match ${full ? "full" : isGone(m) ? "gone" : "open"}${!full && soon ? " urg" : ""}${m.id === state.selectedMatchId && !isMobile() ? " selected" : ""}`);
  card.dataset.id = m.id;
  // al PC si chiudono solo le complete (quelle da organizzare restano aperte); V28: al telefono si chiudono tutte
  card.classList.toggle("collapsed", (full || mob) && !isOpen(key, def));

  // intestazione sempre visibile: orario, tipo, posti occupati, contattati
  const head = el("div", "match-head col-head");
  const badge = (cls, ic, text, title) => {
    const b = el("span", `badge ${cls}`);
    b.title = title;
    if (ic) b.append(icon(ic));
    b.append(document.createTextNode(text));
    return b;
  };

  // la freccia apre/chiude; orario e badge selezionano la partita (filtro del pannello giocatori)
  const selected = m.id === state.selectedMatchId && !mob;
  const pick = el("button", "match-select");
  pick.type = "button";
  if (mob) { // V28: la riga in alto apre/chiude la partita
    pick.setAttribute("aria-expanded", String(isOpen(key, def)));
    pick.title = `Apri/chiudi la partita delle ${m.time}`;
  } else {
    pick.setAttribute("aria-pressed", String(selected));
    pick.title = selected ? "Togli la selezione" : "Seleziona: il pannello mostra i giocatori compatibili";
  }
  const typeB = badge(`type-${m.type}`, "", "", `Partita ${t.adj}`);
  typeB.replaceChildren(el("span", "tl-full", t.label), el("span", "tl-short", t.short));
  // come nella settimana al PC: "–N" nel colore da organizzare, ✓ verde quando è completa
  const miss = freeSeats(m);
  pick.append(el("span", "match-time", m.time), typeB);
  // sta nell'angolo in alto a destra, dopo le azioni (vedi sotto)
  const status = full ? badge("cnt done", "check", "", "Completa") : badge("cnt miss", "", `–${miss}`, `Mancano ${miss} giocator${miss === 1 ? "e" : "i"}`);
  if (m.contacted.length) pick.append(badge("ct", "call", String(ctPending(m).length), "Contattati in attesa" + (ctNo(m).length ? ` (${ctNo(m).length} no)` : ""))); // V27
  if (m.rating) pick.append(badge("rt", "star", String(m.rating), "Voto di equilibrio"));
  head.append(full || mob ? chevBtn(card, key, def, `Apri/chiudi la partita delle ${m.time}`) : el("span", "chev-sp"), pick);
  // nota: nella settimana solo l'icona (testo al passaggio del mouse), clic = apri
  // azioni a vista (niente menu ⋮), da sinistra: copia, nota, elimina, modifica.
  // Nelle colonne strette della settimana al PC solo la nota, se c'è: il resto è nel pannello della partita (clic sulla scheda).
  // nel pannello al PC (detail) le azioni stanno nel titolo del pannello
  const wide = ex || isMobile();
  const phone = isMobile() && !detail; // V29: al telefono niente icone nella testata (copia/nota/modifica/elimina stanno nel foglio della pressione lunga)
  if (detail || phone) { /* niente */ }
  else if (wide) head.append(matchActs(m));
  else if (m.nota) head.append(noteBtn(m));
  head.append(status);
  // nota presente: a scheda chiusa un segno (si legge aprendola); V29: al telefono c'è la riga della nota sotto la testata
  if (m.nota && !phone) { const n = icon("sticky_note_2", "sum-note"); n.title = "C'è una nota"; pick.append(n); }

  // completa e chiusa: riassunto da leggere al posto delle azioni (giocatori, coppie, risultato)
  const sum = full ? matchSummary(m) : mob ? openSummary(m) : null; // V28: anche le aperte hanno la riga di riassunto da chiuse

  // corpo: slot dei giocatori e lista dei contattati
  const body = el("div", "match-body col-body");
  const clash = sideClash(m);
  if (clash) {
    const w = el("div", "match-warn");
    w.title = "Avviso: i lati di gioco non sono bilanciati (la partita resta valida)";
    w.append(icon("warning"), document.createTextNode(clash));
    body.append(w);
  }
  TEAMS.forEach((tm) => {
    const ids = teamIds(m, tm);
    const x = ids.length === 2 ? badPair(ids[0], ids[1]) : null;
    if (!x) return;
    const w = el("div", "match-warn");
    w.title = "Avviso: insieme in coppia non si sono trovati bene (la partita resta valida)";
    w.append(icon("thumb_down"), document.createTextNode(`Coppia ${tm}: già ${x.dn} volte pollice giù insieme`));
    body.append(w);
  });
  // il voto si dà a partita giocata (oggi o prima) e con almeno 2 giocatori
  const played = m.date <= todayStr;
  // passata e mai completata: lo si dice, invece di chiedere l'equilibrio di una partita che non c'è stata
  if (m.date < todayStr && !full) {
    const w = el("div", "match-warn");
    w.append(icon("event_busy"), document.createTextNode(`Giocata incompleta: era ${seats(m)}/4`));
    body.append(w);
  }
  if (played && teamsComplete(m)) body.append(scoreLine(m));

  let noteLine = null; // V29
  if (m.nota) {
    // vista espansa e telefono: il testo è nel corpo (nella settimana al PC resta solo l'icona)
    const nt = el("button", "match-note" + (noteUnread(m) ? " unread" : ""));
    nt.type = "button";
    nt.title = "Modifica la nota";
    const txt = el("span", "mn-text");
    txt.append(richText(m.nota));
    nt.append(icon("sticky_note_2"), txt, el("span", "mn-by", noteAuthor(m)));
    nt.addEventListener("click", (e) => { e.stopPropagation(); openNoteDialog(m); });
    if (phone) { nt.classList.add("mn-line"); noteLine = nt; } // V29: riga sotto la testata, visibile anche a scheda chiusa
    else body.append(nt);
  }
  if (hasTeams(m)) body.append(teamsBox(m));
  else body.append(flatBox(m, t));
  const sug = played || matchWinner(m) ? null : swapSuggestion(m);
  if (sug) {
    const b = el("button", "swap-hint");
    b.type = "button";
    const pa = state.players.get(sug.fromA), pb = state.players.get(sug.fromB);
    b.append(icon("swap_horiz"), document.createTextNode(`Scambia ${pa?.cognome} e ${pb?.cognome}: differenza ${sug.cur.toFixed(1)} → ${sug.diff.toFixed(1)}`));
    b.title = "Le coppie diventano più equilibrate per livello";
    b.addEventListener("click", (e) => { e.stopPropagation(); swapPlayers(m, sug.fromA, sug.fromB); });
    body.append(b);
  }
  const mu = matchupFor(m);
  if (mu) {
    const txt = `Già affrontate ${mu.g} volt${mu.g === 1 ? "a" : "e"}` + (mu.avg !== null ? ` · equilibrio ${mu.avg.toFixed(1)}` : "") +
      (mu.winA + mu.winB ? ` · A ${mu.winA}–${mu.winB} B` : "");
    const h = el("div", "matchup");
    h.append(icon("history"), document.createTextNode(txt));
    body.append(h);
  }
  // equilibrio: si vota dopo aver visto risultato e coppie
  if (played && full) body.append(ratingBox(m));
  // giocata e completa: i contattati non servono più (se ce n'è qualcuno restano visibili)
  if (!(played && full && !m.contacted.length)) body.append(contactedBox(m, ex));
  card.append(head, ...(sum ? [sum] : []), ...(noteLine ? [noteLine] : []), body);

  if (detail) card.classList.add("detail");
  // selezione = filtro giocatori compatibili; completa e chiusa: il tocco la apre
  if (mob) {
    // V28: telefono, niente selezione. Solo la riga in alto (e il riassunto, quando è chiusa) apre/chiude; il corpo non fa nulla.
    head.addEventListener("click", (e) => { if (!e.target.closest(".match-acts, .note-btn, .chev-btn")) toggleOpen(card, key, def); });
    if (sum) sum.addEventListener("click", () => toggleOpen(card, key, def));
  } else if (!detail) card.addEventListener("click", () => {
    if (sum && card.classList.contains("collapsed")) toggleOpen(card, key, def);
    else selectMatch(m.id);
  });
  if (phone) { // V29: pressione lunga (o menu contestuale) = foglio con copia, nota, modifica, elimina
    pick.setAttribute("aria-haspopup", "dialog");
    attachMatchLongPress(card, m);
  }
  hoverExpand(card, key);
  matchDropTarget(card, m);
  return card;
}
// PC: pannello di destra chiudibile, così la settimana prende tutta la larghezza (a ogni apertura dell'app è di nuovo aperto)
function setSideHidden(hidden) {
  document.body.classList.toggle("side-hidden", hidden);
  const b = $("side-toggle");
  b.querySelector(".material-symbols-outlined").textContent = hidden ? "right_panel_open" : "right_panel_close";
  b.setAttribute("aria-pressed", String(hidden));
  const label = hidden ? "Mostra il pannello a destra" : "Nascondi il pannello a destra (la settimana prende tutta la larghezza)";
  b.setAttribute("aria-label", label);
  b.title = label;
}
$("side-toggle").addEventListener("click", () => setSideHidden(!document.body.classList.contains("side-hidden")));
setSideHidden(false);

function selectMatch(id) {
  if (isMobile()) return; // V28: al telefono le partite non si selezionano (il tocco sulla riga le apre/chiude)
  state.selectedMatchId = state.selectedMatchId === id ? null : id;
  state.showAllForMatch = false; // V45
  state.panelDay = null;
  // il dettaglio della partita sta nel pannello: se era chiuso si riapre
  if (state.selectedMatchId && !isMobile() && document.body.classList.contains("side-hidden")) setSideHidden(false);
  render();
}
// clic su un punto non cliccabile (sfondo, celle vuote, intestazioni): la partita selezionata si deseleziona.
// Il dettaglio della partita nel pannello e le finestre aperte non contano: lì si sta lavorando sulla selezione.
const CLICKABLE = "button, a, input, select, textarea, label, summary, [role=button], [draggable=true], [contenteditable], .tl-match, .match, .ag-card, .ag-head, .ag-rest, #ctx, #side-col, #players-panel, dialog, #menu, #toast"; // V45: nessun clic nella colonna di destra toglie la selezione
document.addEventListener("click", (e) => {
  if (!state.selectedMatchId || isMobile()) return; // V25: vale anche con l'agenda del giorno aperta
  if (!(e.target instanceof Element) || e.target.closest(CLICKABLE)) return;
  if (document.querySelector("dialog[open]")) return;
  if (String(window.getSelection?.() || "")) return; // stava selezionando del testo
  state.selectedMatchId = null;
  render();
});
// drop sulla partita (giocatori confermati): stessa regola per la scheda grande e per quella del tabellone
function matchDropTarget(card, m) {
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
}

// Due coppie, una sopra l'altra; chi non ha coppia sta in "Coppie da definire"
function teamsBox(m) {
  const teams = el("div", "teams");
  const un = unassigned(m);
  if (un.length) teams.append(unassignedBlock(m, un));
  // posti liberi divisi a turno tra le coppie che ne hanno bisogno
  let free = freeSeats(m);
  const slots = { A: 0, B: 0 };
  while (free > 0) {
    const t = TEAMS.filter((x) => teamIds(m, x).length + slots[x] < 2).sort((x, y) => (teamIds(m, x).length + slots[x]) - (teamIds(m, y).length + slots[y]))[0];
    if (!t) break;
    slots[t]++;
    free--;
  }
  TEAMS.forEach((tm, i) => {
    if (i === 1) teams.append(el("span", "sr-only", "contro"));
    teams.append(teamBlock(m, tm, slots[tm]));
  });
  if (guestsOf(m).length) { // V40: gli ospiti non hanno coppia: riga a parte sotto le coppie
    const gl = el("div", "team-guests");
    guestsOf(m).forEach((nm) => gl.append(guestChip(m, nm)));
    teams.append(gl);
  }
  // era nel menu ⋮: ora sotto le coppie, come "Dividi in coppie" sotto l'elenco
  const b = el("button", "split-btn unsplit");
  b.type = "button";
  b.append(icon("group_off"), document.createTextNode("Togli le coppie"));
  b.title = "Torna all'elenco dei giocatori (si può annullare)";
  b.addEventListener("click", (e) => { e.stopPropagation(); clearTeams(m); });
  teams.append(b);
  return teams;
}

// Posti liberi in una riga sola, nel colore "da organizzare": "Mancano 2" e una pastiglia per sesso
// (icona e non il simbolo ♂/♀: su iPhone il simbolo diventa un altro carattere). Un tocco apre la scelta del giocatore.
function missRow(sexes, onPick, where = "") {
  if (!sexes.length) return null;
  const n = sexes.length;
  const b = el("button", "slot-miss");
  b.type = "button";
  const who = sexes.map((sx) => (sx === "M" ? "un uomo" : sx === "F" ? "una donna" : "un giocatore"));
  b.title = "Scegli un giocatore compatibile";
  b.setAttribute("aria-label", `${n === 1 ? "Manca" : "Mancano"} ${n}${where ? " " + where : ""}: ${who.join(", ")}. Scegli un giocatore`);
  const pills = el("span", "sx-pills");
  pills.setAttribute("aria-hidden", "true");
  sexes.forEach((sx) => {
    const pl = el("span", `sx-pill sex-${sx || "any"}`);
    pl.append(icon(sx === "M" ? "male" : sx === "F" ? "female" : "person"));
    pills.append(pl);
  });
  b.append(icon("add", "miss-add"), el("span", "miss-txt", `${n === 1 ? "Manca" : "Mancano"} ${n}`), pills);
  b.addEventListener("click", (e) => { e.stopPropagation(); onPick(); });
  return b;
}

// Prima delle coppie: elenco dei giocatori con i posti liberi; con 4 giocatori, "Dividi in coppie"
function flatBox(m, t) {
  const box = el("div", "slots");
  const found = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const pool = { M: found.filter((p) => p.sesso === "M"), F: found.filter((p) => p.sesso === "F") };
  const order = [...Array(t.need.M).fill("M"), ...Array(t.need.F).fill("F")];
  const missing = [];
  order.forEach((sx) => {
    const p = pool[sx].shift();
    if (p) box.append(matchChip(p, m));
    else missing.push(sx);
  });
  [...pool.M, ...pool.F].forEach((p) => box.append(matchChip(p, m)));
  guestsOf(m).forEach((nm) => box.append(guestChip(m, nm))); // V40
  const miss = missRow(missing.slice(0, freeSeats(m)), () => openPicker({ kind: "match", matchId: m.id }));
  if (miss) box.append(miss);
  if (m.players.length === 4) {
    const b = el("button", "split-btn");
    b.type = "button";
    b.append(icon("call_split"), document.createTextNode("Dividi in coppie"));
    b.title = "Forma le due coppie più equilibrate per livello (poi puoi cambiarle)";
    b.addEventListener("click", (e) => { e.stopPropagation(); splitTeams(m); });
    box.append(b);
  }
  return box;
}

function matchChip(p, m, extra = []) {
  return playerChip(p, { kind: "match", matchId: m.id }, {
    onClick: () => openPlayerDialog(p.id),
    onRemove: () => removeFromMatch(m, p.id),
    removeTitle: "Togli dalla partita",
    extra: wasContacted(m, p.id) ? [...extra, backToCtBtn(m, p.id)] : extra,
  });
}

// Una coppia: intestazione (livello medio, precedenti insieme), giocatori, posti liberi; ci si può trascinare dentro
function teamBlock(m, t, freeSlots) {
  const box = el("div", `team team-${t}`);
  const ids = teamIds(m, t);
  // etichetta a lato: lettera, livello medio, vittoria, precedenti insieme (dettagli nel suggerimento)
  const tag = el("div", "team-tag");
  // due gruppi: pollici e dati della coppia (al PC uno sotto l'altro, al telefono affiancati per stare in due righe)
  const votesBox = el("div", "team-votes"), infoBox = el("div", "team-info"), extra = el("div", "team-extra");
  const info = [`Coppia ${t}`];
  // a partita giocata: la coppia si è trovata bene? (pollice su / giù, sopra la lettera)
  const votable = m.date <= todayStr && ids.length === 2;
  const myVote = (m.votes || {})[t] || 0;
  if (votable) {
    [[1, "thumb_up", "Si sono trovati bene"], [-1, "thumb_down", "Non si sono trovati bene"]].forEach(([v, ic, lab]) => {
      const b = iconBtn(ic, `Coppia ${t}: ${lab.toLowerCase()}`, (e) => { e.stopPropagation(); voteTeam(m, t, v); }, `team-vote ${v > 0 ? "up" : "down"}`);
      b.classList.toggle("on", myVote === v);
      b.setAttribute("aria-pressed", String(myVote === v));
      votesBox.append(b);
    });
  }
  infoBox.append(el("span", "team-letter", t));
  const lv = teamLevel(ids);
  if (lv !== null) { infoBox.append(el("span", "team-lv", lv.toFixed(1))); info.push(`livello medio ${lv.toFixed(1)}`); }
  if (matchWinner(m) === t) {
    box.classList.add("won");
    extra.append(icon("emoji_events", "team-win"));
    info.push("ha vinto");
  }
  if (ids.length === 2) {
    const x = otherStats(m).partners[coupleKey(ids)];
    if (x && x.g) {
      extra.append(el("span", "team-rec", `×${x.g}`));
      info.push(`già insieme ${x.g} volt${x.g === 1 ? "a" : "e"}` + (x.w1 ? `, ${x.w1} vint${x.w1 === 1 ? "a" : "e"}` : "") +
        (x.up || x.dn ? `, trovati bene ${x.up || 0} · male ${x.dn || 0}` : ""));
    }
  }
  if (ids.length === 2 && isFav(ids[0], ids[1])) {
    extra.append(icon("favorite", "team-fav"));
    info.push("compagni preferiti");
  }
  if (extra.children.length) infoBox.append(extra);
  if (votesBox.children.length) tag.append(votesBox);
  tag.append(infoBox);
  tag.title = info.join(" · ");
  tag.append(el("span", "sr-only", info.join(", ")));
  infoBox.setAttribute("aria-hidden", "true");
  const list = el("div", "team-list");
  box.append(tag, list);
  ids.forEach((pid) => {
    const p = state.players.get(pid);
    if (!p) return;
    const mv = iconBtn("swap_horiz", "Sposta nell'altra coppia", (e) => moveOrSwap(e.currentTarget, m, pid), "sm move-btn");
    list.append(matchChip(p, m, [mv]));
  });
  // posti liberi: nel misto uno per sesso
  const have = new Set(ids.map((x) => state.players.get(x)?.sesso));
  const need = m.type === "X" ? ["M", "F"].filter((sx) => !have.has(sx)) : Array(2).fill(m.type === "F" ? "F" : "M");
  // se i posti mostrati sono meno di quelli mancanti, nel misto il sesso non è ancora deciso
  const open = m.type === "X" && need.length > freeSlots;
  const miss = missRow(need.slice(0, freeSlots).map((sx) => (open ? "" : sx)), () => openPicker({ kind: "match", matchId: m.id, team: t }), `nella coppia ${t}`);
  if (miss) list.append(miss);
  if (!list.children.length) list.append(el("span", "team-empty", "vuota"));
  // trascinare un giocatore sulla coppia = metterlo in quella coppia
  const check = (d) => (d.from.kind === "match" && d.from.matchId === m.id
    ? (teamOf(m, d.pid) === t ? { ok: false, same: true } : teamCheck(m, d.pid, t))
    : (() => { const c = checkJoin(d.pid, m, d.from.kind === "match" ? d.from.matchId : null); return c.ok ? teamCheck(m, d.pid, t) : c; })());
  box.addEventListener("dragover", (e) => {
    const d = state.dragging;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const c = check(d);
    box.classList.toggle("drop-ok", c.ok);
    box.classList.toggle("drop-no", !c.ok && !c.same);
  });
  box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("drop-ok", "drop-no"); });
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnMatch(d, m, t);
  });
  return box;
}

// Giocatori senza coppia (partite create prima delle coppie): pulsanti A / B, o "Forma coppie" con 4 giocatori
function unassignedBlock(m, ids) {
  const box = el("div", "team team-none");
  const head = el("div", "team-head");
  head.append(icon("warning"), el("span", "team-name", "Coppie da definire"));
  const fs = m.players.length === 4 ? formSplit(m) : null;
  if (fs) {
    const f = el("button", "text-btn small", "Forma coppie");
    f.type = "button";
    f.title = "Completa le coppie nel modo più equilibrato per livello, senza cambiare quelle già decise (poi si possono cambiare)";
    f.addEventListener("click", (e) => { e.stopPropagation(); applySplit(m, fs); });
    head.append(f);
  }
  box.append(head);
  ids.forEach((pid) => {
    const p = state.players.get(pid);
    if (!p) return;
    const pickT = TEAMS.map((t) => {
      const b = el("button", "team-pick", t);
      b.type = "button";
      b.title = `Metti nella coppia ${t}`;
      b.setAttribute("aria-label", `Metti ${fullName(p)} nella coppia ${t}`);
      b.addEventListener("click", (e) => { e.stopPropagation(); moveToTeam(m, pid, t); });
      return b;
    });
    box.append(matchChip(p, m, pickT));
  });
  return box;
}

// Risultato a partita giocata: "6-4 3-6 7-5 · vince A", oppure solo chi ha vinto con due pulsanti A / B
function scoreLine(m) {
  const row = el("div", "score-line");
  const sets = m.sets || [];
  const w = matchWinner(m);
  if (sets.length) {
    row.append(el("span", "score-sets", sets.map((x) => `${x.a}-${x.b}`).join("  ")),
      el("span", "muted", w ? `vince ${w}` : "pari"));
    const b = el("button", "text-btn small icon-only");
    b.type = "button";
    b.append(icon("edit"));
    b.title = "Modifica il risultato";
    b.setAttribute("aria-label", "Modifica il risultato");
    b.addEventListener("click", (e) => { e.stopPropagation(); openScoreDialog(m); });
    row.append(b);
  } else {
    // un clic su A o B basta; di nuovo sulla stessa la toglie
    const grp = el("span", "win-quick");
    grp.setAttribute("role", "group");
    grp.setAttribute("aria-label", "Chi ha vinto");
    grp.append(el("span", "muted", w ? "Ha vinto" : "Vince"));
    TEAMS.forEach((t) => {
      const b = el("button", "win-btn" + (w === t ? " on" : ""));
      b.type = "button";
      b.setAttribute("aria-pressed", String(w === t));
      b.title = w === t ? `Togli la vittoria della coppia ${t}` : `Ha vinto la coppia ${t}`;
      if (w === t) b.append(icon("emoji_events"));
      b.append(document.createTextNode(t));
      b.addEventListener("click", (e) => { e.stopPropagation(); setWinner(m, w === t ? null : t); });
      grp.append(b);
    });
    const sc = el("button", "text-btn small");
    sc.type = "button";
    sc.append(icon("scoreboard"), el("span", "sc-label", "Punteggio"));
    sc.title = "Inserisci il punteggio dei set (facoltativo)";
    sc.addEventListener("click", (e) => { e.stopPropagation(); openScoreDialog(m); });
    row.append(grp, sc);
  }
  row.addEventListener("click", (e) => e.stopPropagation());
  return row;
}
async function setWinner(m, t) {
  if (await saveResult(m, () => ({ winner: t }))) toast(t ? `Ha vinto la coppia ${t}` : "Vincitore tolto", 2500);
}

function contactedBox(m, ex = false) {
  const key = `${ex ? "x" : ""}contacted:${m.id}`;
  const items = ctPending(m).map((id) => state.players.get(id)).filter(Boolean).sort(byName); // V27: i «no» stanno nella riga in fondo
  const noLine = ctNoLine(m);
  // aperto se c'è qualcuno (o nella vista espansa); alla prima persona si riapre anche se era stato chiuso a mano
  const nAll = items.length + (noLine ? ctNo(m).length : 0);
  const def = ex || nAll > 0;
  resetOpenOnFirst(key, nAll);
  const box = el("div", "contacted" + (nAll ? " has" : ""));
  box.classList.toggle("collapsed", !isOpen(key, def));

  const head = el("div", "contacted-head col-head");
  head.append(chevBtn(box, key, def, "Apri/chiudi i contattati"), icon("call", "ct-ic"), el("span", "ct-txt", ctLabel(m)),
    iconBtn("person_add", "Aggiungi ai contattati", () => openPicker({ kind: "contacted", matchId: m.id }), "sm m-only head-add"));
  head.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(box, key, def); });

  const body = el("div", "col-body");
  if (!nAll) body.append(el("div", "empty", isMobile() ? "Tocca + per aggiungere" : "Trascina qui i giocatori contattati"));
  items.forEach((p) => body.append(playerChip(p, { kind: "contacted", matchId: m.id }, {
    onClick: () => openPlayerDialog(p.id),
    extra: contactBtns(m, p.id),
  })));
  if (noLine) body.append(noLine);
  box.append(head, body);

  // drop: le partite contenitrici non devono reagire
  hoverExpand(box, key);
  box.addEventListener("dragover", (e) => {
    const d = state.dragging;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const chk = checkContact(d.pid, m, d.from.kind === "match" ? d.from.matchId : null);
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
  const items = dayPlayersByStatus(date, status);
  // al telefono: aperta se c'è qualcuno, chiusa se è vuota (a meno che non sia stata aperta/chiusa a mano);
  // alla prima persona si riapre anche se era stata chiusa a mano
  const def = isMobile() ? items.length > 0 : ex; // telefono: aperta se c'è qualcuno (sta sopra le partite), chiusa e in fondo se è vuota
  if (isMobile()) resetOpenOnFirst(key, items.length);
  const z = el("div", `zone ${status}`);
  z.dataset.n = String(items.length);
  z.classList.toggle("collapsed", !isOpen(key, def));

  const lite = ex && !isMobile() && !items.length; // V25: al PC con l'agenda aperta, una zona vuota è una riga sola
  z.classList.toggle("lite", lite);
  const head = el("div", "zone-head col-head");
  head.append(chevBtn(z, key, def, `Apri/chiudi ${label.toLowerCase()}`), document.createTextNode(lite ? `${label} · nessuno` : `${label} (${items.length})`),
    iconBtn("person_add", `Aggiungi a ${label}`, () => openPicker({ kind: "avail", date, status }), "sm m-only head-add"));
  head.addEventListener("click", () => toggleOpen(z, key, def));

  const body = el("div", "zone-body col-body");
  if (!items.length) body.append(el("div", "empty", "Nessuno"));
  items.forEach(({ p, a }) => {
    const hh = (x) => (isMobile() ? x.replace(/:00$/, "") : x); // V28: telefono «18–21» (l'orario con i minuti resta «18:30»)
    const sub = status === "available" && (a.from || a.to) ? `${a.from ? hh(a.from) : "…"}–${a.to ? hh(a.to) : "…"}${a.pranzo ? " + pranzo" : ""}` : status === "available" && a.pranzo ? "+ pranzo" : ""; // V37b
    body.append(playerChip(p, { kind: "avail", date }, {
      sub,
      onClick: () => openStatusDialog(date, p.id),
      onRemove: () => clearFromDay(date, p.id),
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

// "Ordina per": valore crescente (chi non ha il dato, es. mai giocato o senza livello, va in fondo)
function sortValue(p) {
  const h = playerHistory(p.id);
  const last = h && h.last ? daysFrom(h.last, todayStr) : null;
  const lv = hasLevel(p) ? Number(p.livello) : null;
  const desc = state.sortDir === "desc"; // V51: chi non ha il dato (senza livello, mai giocato) resta in fondo in entrambe le direzioni
  switch (state.sortKey) {
    case "level": return lv === null ? 1e9 : desc ? -lv : lv;
    case "games": { const n = h ? h.n : 0; return !n ? 1e9 : desc ? -n : n; }
    case "last": return last === null ? 1e9 : desc ? -last : last;
    default: return 0;
  }
}
// PLAYERS v6: iniziale del cognome (senza accenti), «#» se non è una lettera
function initialOf(p) {
  const c = (p.cognome || p.nome || "#").trim().normalize("NFD").replace(/[̀-ͯ]/g, "").charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : "#";
}
// PLAYERS v7: libero in una data = segnato disponibile per quella data (e non in allenamento), oppure senza risposta e giorno abituale
function freeOn(p, date) {
  if (awayOn(p, date)) return false; // V39
  const a = getAvail(date, p.id);
  if (a) return a.status === "available" && !a.training;
  return !!habitFor(p, date);
}
// PLAYERS v7: orario di quel giorno {from, to, answered}
function freeSlot(p, date) {
  const a = getAvail(date, p.id);
  if (a) { const wins = availWindows(a); return { from: wins[0] ? wins[0].from : "", to: wins[0] ? wins[0].to : "", wins: wins.length ? wins : [{ from: a.from || "", to: a.to || "" }], answered: true }; } // V37: wins = anche il pranzo
  const wins = habitWindows(p, date);
  return wins.length ? { from: wins[0].from, to: wins[0].to, wins, answered: false } : null;
}
const DAY_SHORT = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"], MON_SHORT = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
// «ven 4» / «Ven 4 dic» ; «oggi» e «domani» per i primi due giorni
function freeDateLabel(date, long) {
  const d = parse(date), n = Math.round((d - parse(todayStr)) / 86400000);
  if (n === 0) return "oggi";
  if (n === 1) return "domani";
  return `${DAY_SHORT[d.getDay()]} ${d.getDate()}` + (long ? ` ${MON_SHORT[d.getMonth()]}` : "");
}
function freeTimeText(sl) {
  return winsText(sl.wins || [{ from: sl.from, to: sl.to }]); // V37: «13–15 + 18–22»
}
function freeTimeEl(p, date) {
  const sl = freeSlot(p, date);
  if (!sl) return null;
  const w = el("span", "pr-free");
  if (sl.answered) { const i = icon("check_circle", "pr-ans"); i.setAttribute("aria-hidden", "true"); w.append(i); }
  w.append(el("span", "pr-time", freeTimeText(sl)));
  w.title = sl.answered ? "Ha risposto per questa data" : "Di solito";
  w.setAttribute("aria-label", (sl.answered ? "Ha risposto per questa data: " : "Di solito: ") + freeTimeText(sl));
  return w;
}
function freeSortKey(p, date) { const sl = freeSlot(p, date); return sl && sl.from ? toMin(sl.from) : 0; }
// giorni proponibili nel menu: da oggi, fino a 7 giorni, senza domeniche (il circolo gioca lun–sab)
function freeDays() {
  const out = [];
  for (let i = 0; i < 8 && out.length < 7; i++) { const d = fmt(addDays(parse(todayStr), i)); if (parse(d).getDay() !== 0) out.push(d); }
  return out;
}
function openFreeMenu(anchor) {
  const items = freeDays().map((d) => {
    const dt = parse(d), n = freeDateLabel(d);
    const lab = n === "oggi" || n === "domani" ? `${capFirst(n)} · ${DAY_SHORT[dt.getDay()]} ${dt.getDate()}` : capFirst(freeDateLabel(d, true));
    return { icon: "event", checked: state.freeDate === d, label: lab, onClick: () => { state.freeDate = d; renderPlayers(); } };
  });
  if (state.freeDate) items.push({ icon: "close", label: "Nessun filtro", onClick: () => { state.freeDate = ""; renderPlayers(); } });
  openMenu(anchor, items, { align: "left", title: "Libero il giorno", titlePc: true });
}
// PLAYERS v6: «L M M G V S» con i giorni abituali in evidenza (giorni + orari per giorno)
const DAY_LET = ["L", "M", "M", "G", "V", "S"];
function dayLetters(p) {
  if (!hasHabit(p)) return null;
  const w = el("span", "pr-days");
  const set = habitDays(p); // V37: anche i giorni solo-pranzo
  DAY_LET.forEach((l, i) => w.append(el("span", "d" + (set.has(i) ? " on" : ""), l)));
  w.title = "Di solito libero: " + habitSummary(p);
  w.setAttribute("aria-label", "Di solito libero: " + habitSummary(p));
  return w;
}
function renderPlayersSummary(arr, total) {
  const m = arr.filter((p) => p.sesso === "M").length, f = arr.filter((p) => p.sesso === "F").length;
  const parts = [arr.length === total ? `${total} giocator${total === 1 ? "e" : "i"}` : `${arr.length} di ${total} giocatori`];
  if (m) parts.push(`${m} uomin${m === 1 ? "o" : "i"}`);
  if (f) parts.push(`${f} donn${f === 1 ? "a" : "e"}`);
  $("players-sum").textContent = parts.join(" · ");
}
// PLAYERS v6: pastiglie di filtro (riusano filterSex / filterMin / filterMax e il nuovo filterFree)
const PILL_LV = [["≤ 2.5", "", "2.5"], ["3–3.5", "3", "3.5"], ["≥ 4", "4", ""]];
function renderPills() {
  const box = $("pl-pills");
  const lvOn = PILL_LV.findIndex(([, a, b]) => state.filterMin === a && state.filterMax === b && (a || b));
  const none = !state.filterSex && !state.freeDate && !state.filterLunch && lvOn < 0 && state.filterMin === "" && state.filterMax === "";
  const defs = [
    ["Tutti", none, () => { state.filterSex = state.freeDate = state.filterLunch = state.filterMin = state.filterMax = ""; $("filter-min").value = $("filter-max").value = ""; }],
    ["Uomini", state.filterSex === "M", () => { state.filterSex = state.filterSex === "M" ? "" : "M"; }],
    ["Donne", state.filterSex === "F", () => { state.filterSex = state.filterSex === "F" ? "" : "F"; }],
    [state.freeDate ? `Liberi: ${freeDateLabel(state.freeDate, false)}` : "Liberi", !!state.freeDate, null],
    ...PILL_LV.map(([t, a, b], i) => [t, lvOn === i, () => {
      const was = lvOn === i;
      state.filterMin = was ? "" : a; state.filterMax = was ? "" : b;
      $("filter-min").value = state.filterMin; $("filter-max").value = state.filterMax;
    }]),
    ["A pranzo", !!state.filterLunch, () => { state.filterLunch = state.filterLunch ? "" : "1"; }], // V37b: stessa scelta del foglio filtri
  ];
  box.replaceChildren(...defs.map(([t, on, fn], i) => {
    const b = el("button", "pl-pill" + (on ? " on" : "") + (i === 3 ? " free" : ""), t);
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    if (i === 3) { b.prepend(icon("event_available")); if (state.freeDate) b.append(icon("arrow_drop_down")); b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-pressed", String(on)); }
    if (i === 4) b.classList.add("first-lv");
    b.addEventListener("click", () => { if (i === 3) { openFreeMenu(b); return; } fn(); renderPlayers(); }); // PLAYERS v7
    return b;
  }));
}
// PLAYERS v6: striscia A–Z a destra (telefono): tocco o trascinamento per saltare alla lettera
function renderAZ(show) {
  const az = $("pl-az");
  const letters = show ? [...$("players-list").querySelectorAll(".pl-sec")].map((s) => s.dataset.letter) : [];
  az.hidden = letters.length < 2;
  document.body.classList.toggle("has-az", !az.hidden);
  requestAnimationFrame(placeAZ);
  az.replaceChildren(...letters.map((L) => { const b = el("button", "", L); b.type = "button"; b.dataset.letter = L; b.tabIndex = -1; b.setAttribute("aria-label", `Vai alla lettera ${L}`); return b; }));
}
// la striscia parte sotto i filtri e, scorrendo, sale fino sotto la barra in alto
function placeAZ() {
  const az = $("pl-az");
  if (az.hidden) return;
  const tb = $("app").querySelector(".topbar").getBoundingClientRect().bottom;
  az.style.top = `${Math.max(tb + 8, $("players-list").getBoundingClientRect().top + 6)}px`;
}
document.querySelector("#app > .layout").addEventListener("scroll", placeAZ, { passive: true });
addEventListener("resize", placeAZ);
function jumpToLetter(L) {
  const sec = $("players-list").querySelector(`.pl-sec[data-letter="${L}"]`);
  if (sec) sec.scrollIntoView({ block: "start" });
}
(() => {
  const az = $("pl-az");
  let last = "";
  const pick = (e) => {
    const t = document.elementFromPoint(az.getBoundingClientRect().left + 4, Math.min(Math.max(e.clientY, az.getBoundingClientRect().top + 1), az.getBoundingClientRect().bottom - 1));
    const L = t && t.dataset && t.dataset.letter;
    if (L && L !== last) { last = L; jumpToLetter(L); }
  };
  az.addEventListener("pointerdown", (e) => { last = ""; az.setPointerCapture(e.pointerId); az.classList.add("active"); pick(e); });
  az.addEventListener("pointermove", (e) => { if (az.hasPointerCapture(e.pointerId)) pick(e); });
  const end = (e) => { az.classList.remove("active"); try { az.releasePointerCapture(e.pointerId); } catch { /* ignora */ } };
  az.addEventListener("pointerup", end); az.addEventListener("pointercancel", end);
  az.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.letter) jumpToLetter(e.target.dataset.letter); });
})();
// PLAYERS v6b: scorrimento a sinistra della riga (touch/penna) = azione diretta «WhatsApp», come lo «scorri tutto» di Mail.
// Trascinando compare lo sfondo verde da destra; oltre il 40% della riga (o con un lancio veloce) l'icona scatta e al rilascio
// parte il clic del pulsante WhatsApp della riga (stessa funzione di sempre: waButton → openWhatsApp, rispetta «Come aprire WhatsApp»).
// Senza telefono: resistenza (max 24px), sfondo grigio «Nessun telefono», nessuna azione.
(() => {
  const list = $("players-list");
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let g = null;
  const setX = (r, x, anim) => { const c = r.querySelector(".pcard"); c.style.transition = anim && !reduce() ? "" : "none"; c.style.transform = x ? `translateX(${x}px)` : ""; };
  const paint = (r, x, armed) => {
    const sw = r.querySelector(".prow-sw"), st = r.querySelector(".prow-st");
    if (st) { // STATS v11: a destra si scopre lo sfondo «Statistiche»
      st.hidden = x <= 0;
      st.querySelector(".sw-in").style.width = `${Math.max(0, x)}px`;
      st.classList.toggle("armed", armed && x > 0);
    }
    if (!sw) return;
    sw.hidden = x >= 0;
    if (sw.classList.contains("no-tel")) { sw.style.opacity = String(Math.min(1, Math.abs(x) / 14)); sw.querySelector(".sw-in").style.width = ""; } // senza telefono: il messaggio compare sopra la riga
    else sw.querySelector(".sw-in").style.width = `${Math.abs(Math.min(0, x))}px`;
    sw.classList.toggle("armed", armed && x < 0);
  };
  list.addEventListener("pointerdown", (e) => {
    if (!isMobile() || (e.pointerType !== "touch" && e.pointerType !== "pen")) return;
    const r = e.target.closest(".prow");
    if (!r) { g = null; return; }
    g = { r, x0: e.clientX, y0: e.clientY, mode: "", id: e.pointerId, w: r.offsetWidth, tel: r.classList.contains("has-wa"), x: 0, armed: false, t: [] };
  });
  list.addEventListener("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.mode) {
      if (dx < -8 && Math.abs(dx) > Math.abs(dy) * 1.5) g.mode = "h";
      else if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.5 && g.x0 > 20) g.mode = "r"; // V13: verso destra = Modifica (non dal bordo: lì c'è il «indietro» del sistema)
      else if (Math.abs(dy) > 8 || dx > 8) { g = null; return; }
      else return;
    }
    g.t.push([e.timeStamp, dx]); if (g.t.length > 6) g.t.shift();
    const [t0, d0] = g.t[0];
    const v = g.t.length > 1 ? (dx - d0) / Math.max(1, e.timeStamp - t0) : 0; // px/ms: negativo = verso sinistra
    let x, armed;
    if (g.mode === "r") {
      x = Math.max(0, Math.min(g.w, dx));
      armed = x > g.w * 0.4 || (v > 0.8 && dx > 48);
    } else {
      x = g.tel ? Math.max(-g.w, Math.min(0, dx)) : -Math.min(24, Math.max(0, -dx) * 0.25);
      const fling = g.tel && v < -0.8 && dx < -48;
      armed = g.tel && (-x > g.w * 0.4 || fling);
      g.fling = fling;
    }
    g.x = x; g.armed = armed;
    setX(g.r, x, false); paint(g.r, x, armed);
  });
  const up = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const { r, mode, armed, tel } = g; g = null;
    if (!mode) return;
    setX(r, 0, true); paint(r, 0, false);
    if (e.type === "pointerup" && armed && mode === "r") openPlayerDialog(r.dataset.pid); // V13: swipe a destra = Modifica
    else if (e.type === "pointerup" && armed && tel) { const wa = r.querySelector(".wa-act"); if (wa) wa.click(); } // prima di _swiped, sennò il clic viene fermato
    r._swiped = true; setTimeout(() => { r._swiped = false; }, 60); // il tocco di rilascio non apre la scheda
  };
  list.addEventListener("pointerup", up); list.addEventListener("pointercancel", up);
  list.addEventListener("click", (e) => { const r = e.target.closest(".prow"); if (r && r._swiped) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
function renderPlayers() {
  const list = $("players-list");
  const banner = $("filter-banner");
  if (isMobile() && state.selectedMatchId) state.selectedMatchId = null; // V28: al telefono la scheda Giocatori non è filtrata da una partita
  const sel = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (state.selectedMatchId && !sel) state.selectedMatchId = null;
  // V45: «Mostra tutti» vale solo per la partita su cui è stato premuto: cambia o si toglie la selezione, torna «Solo compatibili»
  if (state.showAllForMatch && (!sel || showAllSel !== sel.id)) state.showAllForMatch = false;
  const showAll = !!sel && state.showAllForMatch;

  let arr = [...state.players.values()];
  const total = arr.length;
  // partita selezionata: compatibili per sesso/orario/disponibilità.
  // Il livello NON filtra in automatico: si usano i filtri manuali (il banner propone media ±1).
  const lv = sel ? matchLevel(sel) : null;
  const need = sel ? neededSide(sel) : null; // lato che manca alla partita
  let othersArr = []; // V45: non compatibili (solo con «Mostra tutti»), esclusi quelli già in partita
  if (sel && showAll) { const okIds = new Set(arr.filter((p) => (eligibleFor(sel, p) && !awayOn(p, sel.date)) || ctDeclined(sel, p.id)).map((p) => p.id)); othersArr = arr.filter((p) => !okIds.has(p.id) && !sel.players.includes(p.id)); }
  if (sel) arr = arr.filter((p) => (eligibleFor(sel, p) && !awayOn(p, sel.date)) || ctDeclined(sel, p.id)); // V39: fuori sede / assenti / infortunati non sono compatibili; // V27: chi ha detto no resta in elenco (con «ha detto no») finché è tra i contattati
  // vista espansa di un giorno al PC: fuori chi gioca già quel giorno e chi ha detto di non esserci
  const day = !sel && state.focusDay && !isMobile() ? state.focusDay : null;
  if (day) {
    const playing = new Set(state.matches.filter((m) => m.date === day).flatMap((m) => m.players));
    arr = arr.filter((p) => !playing.has(p.id) && getAvail(day, p.id)?.status !== "unavailable");
  }
  // filtri manuali (V45: in una funzione, vale anche per i non compatibili)
  const manual = (a) => {
    if (state.filterDay !== "") a = a.filter((p) => playsOnDay(p, Number(state.filterDay)));
    if (state.filterMin !== "") a = a.filter((p) => hasLevel(p) && Number(p.livello) >= Number(state.filterMin));
    if (state.filterMax !== "") a = a.filter((p) => hasLevel(p) && Number(p.livello) <= Number(state.filterMax));
    if (state.filterSex) a = a.filter((p) => p.sesso === state.filterSex);
    if (state.filterSide) a = a.filter((p) => p.lato === state.filterSide || p.lato === "X");
    if (state.filterIdle) {
    // chi ha già giocato ma non da almeno N giorni (chi non ha mai giocato non è "da richiamare")
    const minDays = Number(state.filterIdle);
    a = a.filter((p) => { const h = playerHistory(p.id); return h && h.last && daysFrom(h.last, todayStr) >= minDays; });
  }
    if (state.filterSit) a = a.filter((p) => sitActive(p) === (state.filterSit === "away")); // V39
    if (state.freeDate) a = a.filter((p) => freeOn(p, state.freeDate)); // PLAYERS v7
    // V37b: «A pranzo» = libero 13–15: con «liberi» in una data o con un giorno abituale, in quel giorno; altrimenti ha almeno un giorno a pranzo
    if (state.filterLunch) a = a.filter((p) => (state.freeDate ? freeAtLunch(p, state.freeDate) : state.filterDay !== "" ? freeAtLunch(p, weekDates()[Number(state.filterDay)]) : lunchAnyDay(p)));
    if (state.search) a = a.filter((p) => `${p.nome} ${p.cognome}`.toLowerCase().includes(state.search));
    return a;
  };
  arr = manual(arr);
  othersArr = manual(othersArr);
  renderSquadBar();
  const sq = squadById(state.filterSquad);
  if (state.filterSquad && !sq) state.filterSquad = "";
  if (sq) { arr = arr.filter((p) => sq.members.includes(p.id)); othersArr = othersArr.filter((p) => sq.members.includes(p.id)); }
  othersArr.sort(byName); // V45
  renderFilterState();

  // consigli: affinità con chi è già in partita (dai voti di equilibrio)
  const aff = new Map();
  if (sel && sel.players.length) arr.forEach((p) => aff.set(p.id, affinity(p.id, sel.players)));
  arr.sort((a, b) => {
    if (sel) {
      const na = habitFit(sel, a) === "no" ? 1 : 0, nb = habitFit(sel, b) === "no" ? 1 : 0;
      if (na !== nb) return na - nb; // in fondo chi di solito non è disponibile a quell'ora
      const fa0 = sel.players.some((x) => isFav(a.id, x)) ? 0 : 1, fb0 = sel.players.some((x) => isFav(b.id, x)) ? 0 : 1;
      if (fa0 !== fb0) return fa0 - fb0; // poi i compagni preferiti di chi è già in partita
      const sa = sideRank(a, need), sb = sideRank(b, need);
      if (sa !== sb) return sa - sb; // prima chi gioca dal lato che manca
      const fa = aff.get(a.id) || 0, fb = aff.get(b.id) || 0;
      if (fa !== fb) return fb - fa; // prima i più affini
      const ra = getAvail(sel.date, a.id) ? 0 : 1, rb = getAvail(sel.date, b.id) ? 0 : 1;
      if (ra !== rb) return ra - rb; // poi chi ha già risposto
    }
    else if (state.freeDate && !state.sortBy) {
      const d = freeSortKey(a, state.freeDate) - freeSortKey(b, state.freeDate); // PLAYERS v7: per ora di inizio
      if (d) return d;
    }
    else if (state.sortBy) {
      if (state.sortKey === "name") return byName(b, a); // V51: Nome Z–A (la A–Z è «nessun ordine»)
      const d = sortValue(a) - sortValue(b);
      if (d) return d;
    }
    return byName(a, b);
  });

  // V25: con l'agenda aperta e una partita selezionata, tutti i compatibili nell'ordine dei suggeriti (disponibili per la data, abituali, livello vicino, affinità)
  const agSel = !!sel && !!state.focusDay && !isMobile();
  if (agSel) {
    const order = new Map(agRanked(sel, true).map((r, i) => [r.p.id, i]));
    arr.sort((a, b) => (order.has(a.id) ? order.get(a.id) : 999) - (order.has(b.id) ? order.get(b.id) : 999) || byName(a, b));
  }
  // V33: chi è già stato contattato per la partita esce dai consigliati e dagli altri compatibili: va in fondo, in «Già contattati» (prima in attesa, poi «no», ciascuno in ordine alfabetico)
  let ctArr = [];
  if (sel && (sel.contacted || []).length) {
    const cs = new Set(sel.contacted);
    ctArr = arr.filter((p) => cs.has(p.id)).sort((a, b) => (ctDeclined(sel, a.id) ? 1 : 0) - (ctDeclined(sel, b.id) ? 1 : 0) || byName(a, b));
    arr = arr.filter((p) => !cs.has(p.id));
  }
  if (sel) {
    banner.hidden = false;
    const d = parse(sel.date);
    banner.replaceChildren();
    const txt = el("div");
    // al PC data e tipo sono già nel titolo del pannello: qui solo quanti e il livello
    if (isMobile()) txt.append(
      document.createTextNode("Compatibili con "),
      Object.assign(el("strong"), { textContent: `${fmtWeekday.format(d)} ${fmtDayMonth.format(d)} · ${sel.time} · ${TYPES[sel.type].label}` }),
      document.createTextNode(` (${arr.length})`),
    );
    else {
      txt.append(Object.assign(el("strong"), { textContent: `${arr.length} compatibil${arr.length === 1 ? "e" : "i"}` }));
      if (showAll) txt.append(document.createTextNode(` · ${othersArr.length} non compatibil${othersArr.length === 1 ? "e" : "i"}`)); // V45
    }
    if (lv !== null) txt.append(isMobile() ? el("br") : document.createTextNode(" · "), el("span", "muted", `livello medio ${lv.toFixed(1)}`));
    if (need) txt.append(el("br"), el("span", "muted", `Manca chi gioca a ${SIDE_NAME[need]}: è in cima alla lista`));
    const btns = el("div", "banner-btns");
    // V45: «Mostra tutti» non deseleziona la partita: aggiunge in fondo i non compatibili, con il motivo; «Solo compatibili» torna indietro
    const btn = el("button", "ghost", showAll ? "Solo compatibili" : "Mostra tutti");
    btn.addEventListener("click", () => { state.showAllForMatch = !showAll; showAllSel = showAll ? null : sel.id; renderPlayers(); });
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
  $("players-count").textContent = sel || day ? `(${arr.length + ctArr.length + othersArr.length}/${total})` : `(${total})`; // V33: con i contattati
  // al PC, con un giorno aperto nel pannello, "Da fare" lascia il posto alla disponibilità del giorno
  const busy = sel || (state.focusDay && !isMobile()) || (state.panelDay && !isMobile() && !state.focusDay); // V25: con l'agenda aperta niente «Livelli da rivedere»
  renderLevelReview(busy);
  renderCallback(busy);
  renderInjuryReview(busy); // V39

  const load = new Map();
  state.matches.forEach((m) => m.players.forEach((id) => load.set(id, (load.get(id) || 0) + 1)));

  // consigliati in cima, con il motivo; poi gli altri nell'ordine di sempre
  const recs = agSel ? new Map() : day ? topDayRecs(day, arr) : topRecs(sel, arr);
  const ordered = recs.size ? [...arr.filter((p) => recs.has(p.id)).sort((a, b) => [...recs.keys()].indexOf(a.id) - [...recs.keys()].indexOf(b.id)),
    ...arr.filter((p) => !recs.has(p.id))] : arr;
  const cards = ordered.map((p) => playerCard(p, sel, load.get(p.id) || 0, aff.get(p.id) || 0, recs.get(p.id)));
  renderPlayersSummary(arr.concat(ctArr), total); // PLAYERS v6
  renderPills(); // PLAYERS v6
  if (recs.size) {
    const dd = day && parse(day);
    cards.splice(0, 0, el("div", "rec-head", day ? `Consigliati per ${fmtWeekday.format(dd)} ${dd.getDate()}` : "Consigliati per questa partita"));
    if (ordered.length > recs.size) cards.splice(recs.size + 1, 0, el("div", "rec-head other", day ? "Altri liberi quel giorno" : "Altri compatibili"));
  }
  else if (agSel && cards.length) cards.splice(0, 0, el("div", "rec-head ag-lib", `${agLiberiTitle(sel)} per ${agTypeFor(sel)}`)); // V25
  if (!cards.length && !ctArr.length && !othersArr.length) { // V33
    cards.push(el("div", "empty", total ? "Nessun giocatore corrisponde" : "Nessun giocatore: aggiungine uno con “+ Giocatore”"));
  }
  const top = list.scrollTop;
  // PLAYERS v6: elenco in ordine di nome → gruppi per iniziale del cognome (telefono); altrimenti un solo gruppo
  const alpha = !sel && !day && !state.freeDate && (!state.sortBy || state.sortBy === "name-desc") && !recs.size && cards.length && ordered.length;
  if (ordered.length && state.freeDate && !sel && !recs.size) { // PLAYERS v7: un solo gruppo con intestazione, ordinato per ora
    const sec = el("section", "pl-sec pl-free-sec");
    const h = el("div", "pl-letter", `Liberi ${freeDateLabel(state.freeDate, true)} · ${ordered.length}`);
    const g = el("div", "pl-group"); g.append(...cards);
    sec.append(h, g);
    list.replaceChildren(sec);
  } else if (ordered.length) {
    const group = (rows) => { const g = el("div", "pl-group"); g.append(...rows); return g; };
    if (alpha && isMobile()) {
      const secs = []; const by = new Map();
      ordered.forEach((p, i) => {
        const L = initialOf(p);
        if (!by.has(L)) { const sec = el("section", "pl-sec"); sec.dataset.letter = L; const h = el("div", "pl-letter", L); h.setAttribute("aria-hidden", "true"); sec.append(h); by.set(L, { sec, rows: [] }); secs.push(sec); }
        by.get(L).rows.push(cards[i]);
      });
      by.forEach(({ sec, rows }) => sec.append(group(rows)));
      list.replaceChildren(...secs);
    } else {
      const flat = []; let rows = [];
      cards.forEach((c) => { if (c.classList.contains("rec-head")) { if (rows.length) flat.push(group(rows)); rows = []; flat.push(c); } else rows.push(c); });
      if (rows.length) flat.push(group(rows));
      list.replaceChildren(...flat);
    }
  } else list.replaceChildren(...cards);
  // V33: «Già contattati» in fondo, richiudibile
  if (ctArr.length) {
    const key = "ct-done";
    const sec = el("section", "ct-done-sec");
    sec.classList.toggle("collapsed", !isOpen(key, true));
    const nP = ctArr.filter((p) => !ctDeclined(sel, p.id)).length, nN = ctArr.length - nP;
    const h = el("div", "rec-head ct-done col-head");
    h.append(chevBtn(sec, key, true, "Apri/chiudi «Già contattati»"),
      el("span", "ct-done-t", `Già contattati per le ${sel.time}` + (nP ? ` · ${nP} in attesa` : "") + (nN ? ` · ${nN} no` : "")));
    h.addEventListener("click", () => toggleOpen(sec, key, true));
    const g = el("div", "pl-group");
    ctArr.forEach((p) => {
      const row = playerCard(p, sel, load.get(p.id) || 0, 0, null, { noWa: !!waNumber(p.telefono) });
      if (waNumber(p.telefono)) { // «Riscrivi»: sempre visibile a destra, come WhatsApp dell'invito (resta contattato)
        const b = el("button", "ct-rewrite");
        b.type = "button";
        b.title = `Riscrivi su WhatsApp per la partita delle ${sel.time}`;
        b.setAttribute("aria-label", `Riscrivi a ${fullName(p)} su WhatsApp per la partita delle ${sel.time}`);
        b.innerHTML = WA_SVG;
        b.append(el("span", "ct-rw-t", "Riscrivi"));
        b.addEventListener("click", (e) => { e.stopPropagation(); openWhatsApp(waNumber(p.telefono), ""); }); // V33e: riscrivi = chat vuota, non l'invito
        row.insertBefore(b, row.querySelector(".prow-acts"));
        row.classList.add("has-rewrite");
        // V33b: le azioni in hover stanno a sinistra di «Riscrivi»: la sua larghezza (variabile col testo) va in --rw sulla riga
        new ResizeObserver(() => { const w = b.offsetWidth; if (w) row.style.setProperty("--rw", `${w + 6}px`); }).observe(b);
      }
      g.append(row);
    });
    sec.append(h, g);
    if (!ordered.length) list.replaceChildren();
    list.append(sec);
  }
  // V45: «Non compatibili (N)» in fondo, in ordine alfabetico, ciascuno col motivo al posto dello stato
  if (othersArr.length) {
    const g = el("div", "pl-group");
    othersArr.forEach((p) => g.append(playerCard(p, sel, load.get(p.id) || 0, 0, null, { why: whyNotEligible(sel, p) })));
    const h = el("div", "rec-head other nc-head", `Non compatibili (${othersArr.length})`);
    if (!ordered.length && !ctArr.length) list.replaceChildren();
    list.append(h, g);
  }
  // V40: PC con una partita selezionata: nome nuovo nella ricerca = «+ Aggiungi … come ospite»
  const gn = sel && !isMobile() ? guestOffer(sel, $("player-search").value) : null;
  if (gn) {
    const gRow = guestAddRow(sel, gn, () => { $("player-search").value = ""; state.search = ""; renderPlayers(); });
    if (!ordered.length && !ctArr.length && !othersArr.length) { list.replaceChildren(gRow); } else list.append(gRow);
  }
  list.scrollTop = top;
  renderAZ(alpha && isMobile()); // PLAYERS v6
}

/* V39: «Ancora infortunati?»: riquadro calcolato (nessuna voce scritta in todos). Una riga per ogni infortunato con ricontrolla scaduto:
 * «È guarito» → Normale (con Annulla); «Ancora» → menu 7 · 14 · 30 giorni che sposta ricontrolla a oggi + N. */
const SIT_RECHECK = [7, 14, 30];
async function writeSituazione(p, val) { return run(() => updateDoc(doc(db, "players", p.id), { situazione: val || deleteField() })); }
async function injuryHealed(p) {
  const prev = p.situazione ? JSON.parse(JSON.stringify(p.situazione)) : null;
  if (!(await writeSituazione(p, null))) return;
  undoToast(`${fullName(p)} è guarito: torna tra i consigliabili`, async () => { await writeSituazione(p, prev); });
}
async function injuryStill(p, n) {
  const prev = p.situazione ? JSON.parse(JSON.stringify(p.situazione)) : null;
  const next = { ...prev, ricontrolla: fmt(addDays(parse(todayStr), n)) };
  if (!(await writeSituazione(p, next))) return;
  undoToast(`${fullName(p)}: te lo richiedo tra ${n} giorni`, async () => { await writeSituazione(p, prev); });
}
function injuryRow(p) {
  const row = el("div", `lv-row inj-row sex-${p.sesso}`);
  const main = el("div", "lv-main");
  const nm = el("button", "lv-name", `${p.cognome} ${p.nome}`);
  nm.type = "button"; nm.title = "Apri il profilo";
  nm.addEventListener("click", () => openPlayerDialog(p.id));
  main.append(nm);
  const r = awayRaw(p, todayStr);
  const why = el("div", "lv-why", (r ? r.txt : "Infortunato").replace(/^Infortunato/, "infortunato"));
  const acts = el("div", "lv-acts");
  const ok = el("button", "tonal small", "È guarito");
  ok.type = "button"; ok.title = `${fullName(p)} è guarito: torna tra i consigliabili`;
  ok.addEventListener("click", () => injuryHealed(p));
  const still = el("button", "ghost small", "Ancora");
  still.type = "button"; still.title = "È ancora infortunato: te lo richiedo più avanti";
  still.addEventListener("click", () => openMenu(still, SIT_RECHECK.map((n) => ({ icon: "event_repeat", label: `Ancora ${n} giorni`, onClick: () => injuryStill(p, n) })), { align: "right", title: "È ancora infortunato" }));
  acts.append(ok, still);
  row.append(main, acts, why);
  return row;
}
function renderInjuryReview(busy) {
  const box = $("injury-review");
  const items = busy || isMobile() ? [] : injuryReview(); // al telefono sta nella scheda Da fare
  box.hidden = !items.length;
  if (!items.length) { box.replaceChildren(); return; }
  const key = "injury-review";
  box.classList.toggle("collapsed", !isOpen(key, true));
  const head = el("div", "level-review-head col-head");
  head.append(chevBtn(box, key, true, "Apri/chiudi «Ancora infortunati?»"), icon("healing"), el("span", "", `Ancora infortunati? (${items.length})`));
  head.title = "Infortunati per cui è scaduto il «Ricontrolla tra»: chiedi se lo sono ancora";
  head.addEventListener("click", () => toggleOpen(box, key, true));
  const body = el("div", "col-body");
  items.forEach((p) => body.append(injuryRow(p)));
  box.replaceChildren(head, body);
}

// "Livelli da rivedere": proposte dai risultati, si applicano o si ignorano con un clic
function renderLevelReview(sel) {
  const box = $("level-review");
  const items = sel ? [] : [...state.players.values()].map((p) => ({ p, sg: levelSuggestion(p) })).filter((x) => x.sg).sort((a, b) => byName(a.p, b.p));
  box.hidden = !items.length;
  if (!items.length) { box.replaceChildren(); return; }
  const mob = isMobile(); // PLAYERS v6: al telefono è una sola riga, chiusa di partenza
  const key = mob ? "level-review-m" : "level-review";
  box.classList.toggle("collapsed", !isOpen(key, !mob));
  const head = el("div", "level-review-head col-head");
  head.append(chevBtn(box, key, !mob, "Apri/chiudi i livelli da rivedere"), icon("trending_up"),
    el("span", "lr-txt", mob ? `${items.length} livell${items.length === 1 ? "o" : "i"} da rivedere` : `Livelli da rivedere (${items.length})`));
  if (mob) { head.append(el("span", "lr-num", String(items.length)), icon("chevron_right", "lr-go")); head.setAttribute("role", "button"); head.tabIndex = 0;
    head.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleOpen(box, key, !mob); } }); }
  head.title = "Proposte dai risultati delle partite: tengono conto del livello della coppia e di quella avversaria";
  head.addEventListener("click", () => toggleOpen(box, key, !mob));
  const body = el("div", "col-body");
  items.forEach(({ p, sg }) => {
    const row = el("div", `lv-row sex-${p.sesso}`);
    const main = el("div", "lv-main");
    const up = sg.to > sg.from;
    const ch = el("span", `lv-change ${up ? "up" : "down"}`);
    ch.append(document.createTextNode(fmtLevel(sg.from)), icon("arrow_forward"), document.createTextNode(fmtLevel(sg.to)));
    ch.setAttribute("aria-label", `da ${fmtLevel(sg.from)} a ${fmtLevel(sg.to)}`);
    const nm = el("button", "lv-name", `${p.cognome} ${p.nome}`);
    nm.type = "button";
    nm.title = "Apri il profilo";
    nm.addEventListener("click", () => openPlayerDialog(p.id));
    main.append(nm, ch);
    const why = el("div", "lv-why", `${sg.n} partite con risultato · ${up ? "sopra" : "sotto"} il previsto in ${up ? sg.up : sg.n - sg.up}`);
    const acts = el("div", "lv-acts");
    const ok = el("button", "tonal small", "Applica");
    ok.type = "button";
    ok.title = `Porta il livello di ${fullName(p)} a ${fmtLevel(sg.to)}`;
    ok.addEventListener("click", () => applyLevelSuggestion(p, sg));
    const no = iconBtn("close", `Ignora per ora (si ripropone dopo altre 3 partite)`, () => skipLevelSuggestion(p), "sm");
    acts.append(ok, no);
    row.append(main, acts, why);
    body.append(row);
  });
  box.replaceChildren(head, body);
}
// "Da richiamare": chi di solito gioca quasi ogni settimana e non gioca da 2 settimane o più
const CALLBACK_DAYS = 14;
function callbackList() {
  const inWeek = new Set(state.matches.flatMap((m) => m.players));
  const snooze = state.history.snooze || {};
  const out = [];
  state.players.forEach((p) => {
    const h = playerHistory(p.id);
    if (!h || h.n < 4 || inWeek.has(p.id) || (snooze[p.id] && snooze[p.id] > todayStr)) return;
    const perWeek = h.n / Math.max(1, daysFrom(h.first, h.last) / 7);
    const since = daysFrom(h.last, todayStr);
    if (perWeek >= 0.6 && since >= CALLBACK_DAYS && since <= 90) out.push({ p, since, perWeek });
  });
  return out.sort((a, b) => b.since - a.since || byName(a.p, b.p));
}
function renderCallback(sel) {
  const box = $("callback");
  const items = sel ? [] : callbackList();
  box.hidden = !items.length;
  if (!items.length) { box.replaceChildren(); return; }
  const key = "callback";
  box.classList.toggle("collapsed", !isOpen(key, true));
  const head = el("div", "level-review-head col-head");
  head.append(chevBtn(box, key, true, "Apri/chiudi Da richiamare"), icon("phone_callback"), el("span", "", `Da richiamare (${items.length})`));
  head.title = "Giocano di solito quasi ogni settimana ma non giocano da almeno 2 settimane e non sono in partita questa settimana";
  head.addEventListener("click", () => toggleOpen(box, key, !mob));
  const body = el("div", "col-body");
  items.forEach(({ p, since, perWeek }) => {
    const row = el("div", `lv-row sex-${p.sesso}`);
    const main = el("div", "lv-main");
    const nm = el("button", "lv-name", `${p.cognome} ${p.nome}`);
    nm.type = "button";
    nm.title = "Apri il profilo";
    nm.addEventListener("click", () => openPlayerDialog(p.id));
    main.append(nm, el("span", "chip-level", fmtLevel(p.livello)));
    const acts = el("div", "lv-acts");
    if (waNumber(p.telefono)) acts.append(waButton(p, null));
    acts.append(iconBtn("close", "Non ora (torna tra 2 settimane)", () => snoozeCallback(p), "sm"));
    const freq = perWeek >= 1.5 ? `di solito ${Math.round(perWeek)} a settimana` : "di solito 1 a settimana";
    row.append(main, acts, el("div", "lv-why", `Ultima partita ${daysAgo(since)} · ${freq}`));
    body.append(row);
  });
  box.replaceChildren(head, body);
}
async function snoozeCallback(p) {
  const until = fmt(addDays(new Date(), CALLBACK_DAYS));
  if (await run(() => setDoc(historyRef, { snooze: { [p.id]: until } }, { merge: true }))) {
    toast(`${fullName(p)} tornerà in Da richiamare tra 2 settimane, se non gioca prima`);
  }
}
async function applyLevelSuggestion(p, sg) {
  if (!(await run(() => updateDoc(doc(db, "players", p.id), { livello: sg.to })))) return;
  undoToast(`Livello di ${fullName(p)}: ${fmtLevel(sg.to)}`, async () => {
    await updateDoc(doc(db, "players", p.id), { livello: sg.from });
  });
}
async function skipLevelSuggestion(p) {
  const a = state.levels[p.id];
  if (!a) return;
  if (await run(() => updateDoc(pairsRef, { [`levels.${p.id}.skip`]: a.n }))) toast(`${fullName(p)}: proposta ignorata, torna dopo altre 3 partite`);
}

const AFFINITY_SHOW = 0.3; // soglia per mostrare "consigliato" / "poco affine"

// V22: apertura di WhatsApp con l'invito e segno tra i contattati, riusata da waButton e dal riquadro statistiche
function waInvite(p, sel) {
  openWhatsApp(waNumber(p.telefono), sel ? inviteText(p, sel) : "");
  // con una partita selezionata il giocatore finisce tra i contattati
  if (sel && checkContact(p.id, sel).ok) {
    run(() => updateDoc(matchRef(sel.id), { contacted: arrayUnion(p.id) }));
  }
}
function waButton(p, sel) {
  const a = el("a", "wa");
  a.href = waLink(p, sel); // resta come link (es. clic destro → copia), ma il clic usa openWhatsApp
  a.draggable = false;
  a.title = sel ? "Scrivi su WhatsApp (invito alla partita selezionata)" : "Scrivi su WhatsApp";
  a.innerHTML = WA_SVG;
  a.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    waInvite(p, sel);
  });
  return a;
}

// V13: clic su una riga = statistiche. Al PC il riquadro, comparendo, sposta l'elenco: il secondo clic di un doppio clic cadrebbe su un'altra riga.
// Per questo un clic arrivato entro 350 ms da quello su un'altro giocatore si ignora, e il doppio clic (modifica) usa il giocatore del primo clic.
let rowClick = { pid: "", t: 0 };
function rowOpenStats(pid, from) {
  const now = performance.now();
  if (!isMobile() && rowClick.pid && rowClick.pid !== pid && now - rowClick.t < 350) return;
  rowClick = { pid, t: now };
  openPlayerStats(pid, from);
}
// V21: se il primo clic fa comparire il riquadro statistiche, il secondo cade sul riquadro (fuori dall'elenco):
// quel clic non deve premere nulla e il doppio clic va comunque al giocatore del primo clic
const rowRecent = (ms) => !isMobile() && rowClick.pid && performance.now() - rowClick.t < ms;
document.addEventListener("click", (e) => {
  if (!rowRecent(400) || !e.target.closest?.("#side-col") || e.target.closest("#players-list")) return;
  e.preventDefault(); e.stopPropagation();
}, true);
document.addEventListener("dblclick", (e) => {
  if (isMobile() || !e.target.closest?.("#side-col") || e.target.closest(".prow-acts")) return;
  const row = e.target.closest("#players-list .prow");
  if (!row && !rowRecent(900)) return;
  const pid = rowRecent(900) ? rowClick.pid : row.dataset.pid;
  getSelection()?.removeAllRanges();
  openPlayerDialog(pid);
});
// V26: azioni rapide sulla riga del giocatore (PC). Riusano le funzioni di sempre: dropOnMatch (come il «+» delle statistiche), dropOnContacted,
// removeFromContacted, dropOnZone (indisponibile del giorno) e waInvite. Disabilitate con il motivo nel title quando non si possono fare.
const fmtDayOnly = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric" });
const QA_KEYS = { add: "A", ct: "C", na: "N", wa: "W", edit: "E" };
function quickBtn(kind, ic, label, p, onClick, { disabled = "", pressed = null, cls = "" } = {}) {
  const b = el("button", `qa qa-${kind} ${cls}`.trim());
  b.type = "button";
  b.dataset.qa = kind;
  b.tabIndex = -1; // la riga ha già il fuoco; le azioni si raggiungono con le scorciatoie e col mouse
  if (typeof ic === "string") b.append(icon(ic)); else b.innerHTML = ic.svg;
  b.title = `${disabled || label} (${QA_KEYS[kind]})`;
  b.setAttribute("aria-label", disabled ? `${label}: non disponibile, ${disabled}` : label);
  if (disabled) { b.setAttribute("aria-disabled", "true"); b.classList.add("is-off"); b.dataset.why = disabled; }
  if (pressed !== null) b.setAttribute("aria-pressed", String(pressed));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (disabled) { toast(disabled, 2500); return; }
    onClick();
  });
  b.addEventListener("dblclick", (e) => e.stopPropagation());
  return b;
}
// dopo un'azione la riga viene rifatta dal render: se aveva il fuoco da tastiera, il fuoco torna sulla stessa riga
function quickKeepFocus(row, pid) {
  if (!row || !row.contains(document.activeElement)) return;
  setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    document.querySelector(`#players-list .prow[data-pid="${pid}"] .pcard`)?.focus({ preventScroll: true });
  }, 120);
}
async function quickUnavailable(p, sel) {
  const prev = rawAvail(sel.date, p.id) ? { ...rawAvail(sel.date, p.id) } : null;
  const inMatches = state.matches.filter((m) => m.date === sel.date && m.players.includes(p.id)).map((m) => m.id);
  if (!(await dropOnZone({ pid: p.id, from: { kind: "panel" } }, sel.date, "unavailable"))) return;
  const said = sel.contacted.includes(p.id); // V27: se era tra i contattati, ora «ha detto no»
  undoToast(`${fullName(p)} ${p.sesso === "F" ? "segnata" : "segnato"} non disponibile ${fmtDayOnly.format(parse(sel.date))}${said ? ": ha detto no" : ""}`, async () => {
    const u = writeBatch(db);
    if (prev) u.set(availRef(sel.date, p.id), prev); else u.delete(availRef(sel.date, p.id));
    inMatches.forEach((id) => { if (matchById(id)) u.update(matchRef(id), { players: arrayUnion(p.id) }); });
    await u.commit();
  });
}
function quickActs(p, sel, { noWa = false } = {}) { // V33b: noWa = riga «Già contattati», dove c'è già «Riscrivi»
  const g = el("div", "prow-acts");
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", `Azioni rapide per ${fullName(p)}`);
  const who = fullName(p);
  const hasTel = !!waNumber(p.telefono);
  const wa = (label) => quickBtn("wa", { svg: WA_SVG }, label, p, () => waInvite(p, sel), { disabled: hasTel ? "" : "Nessun numero di telefono", cls: "wa-act" });
  if (sel) {
    const when = sel.time;
    const join = checkJoin(p.id, sel);
    g.append(quickBtn("add", "add", `Aggiungi alla partita delle ${when}`, p, async () => {
      if (!(await dropOnMatch({ pid: p.id, from: { kind: "panel" } }, sel, null))) return;
      toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} alla partita`, 2500);
    }, { disabled: join.ok ? "" : join.reason, cls: "qa-main" }));
    const done = sel.contacted.includes(p.id);
    const declined = ctDeclined(sel, p.id); // V27: ha detto no → stato «no», non premuto; il tocco lo toglie dai contattati (resta non disponibile)
    const ctChk = done ? { ok: true } : checkContact(p.id, sel);
    g.append(quickBtn("ct", declined ? "phone_disabled" : done ? "phone_forwarded" : "call", declined ? `Ha detto di no: tocca per toglierlo dai contattati delle ${when}` : done ? `Contattato per le ${when}: tocca per toglierlo` : `Segna come contattato per le ${when}`, p, async () => {
      if (done) await removeFromContacted(sel, p.id);
      else if (await dropOnContacted({ pid: p.id, from: { kind: "panel" } }, sel)) toast(`${fullName(p)} ${p.sesso === "F" ? "segnata" : "segnato"} tra i contattati`, 2500);
    }, { disabled: ctChk.ok ? "" : ctChk.reason, pressed: done && !declined, cls: declined ? "no" : done ? "on" : "" }));
    const av = getAvail(sel.date, p.id);
    const dayTxt = fmtDayOnly.format(parse(sel.date));
    g.append(quickBtn("na", "event_busy", `Segna non disponibile ${dayTxt}`, p, () => quickUnavailable(p, sel),
      { disabled: av && av.status === "unavailable" ? `È già segnato non disponibile ${dayTxt}` : "" }));
    if (!noWa) g.append(wa(`Invita su WhatsApp alla partita delle ${when}`));
  } else {
    g.append(wa("Scrivi su WhatsApp"));
    g.append(quickBtn("edit", "edit", `Modifica ${who}`, p, () => openPlayerDialog(p.id)));
  }
  return g;
}
// scorciatoie A C N W E sulla riga sotto il mouse o col fuoco (PC, nessun campo di testo, nessuna finestra aperta)
document.addEventListener("keydown", (e) => {
  if (isMobile() || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
  const k = e.key.length === 1 ? e.key.toUpperCase() : "";
  if (!"ACNWE".includes(k) || !k) return;
  const t = document.activeElement;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (document.querySelector("dialog:modal") || state.dragging) return;
  const row = (t && t.closest?.("#players-list .prow")) || document.querySelector("#players-list .prow:hover");
  if (!row) return;
  const kind = Object.keys(QA_KEYS).find((x) => QA_KEYS[x] === k);
  const btn = row.querySelector(`.prow-acts [data-qa="${kind}"]`);
  const p = state.players.get(row.dataset.pid);
  if (!p) return;
  e.preventDefault();
  if (btn) { quickKeepFocus(row, p.id); btn.click(); }
  else if (kind === "wa" && row.querySelector("button.ct-rewrite")) row.querySelector("button.ct-rewrite").click(); // V33b: su «Già contattati» W = «Riscrivi»
  else if (kind === "edit") openPlayerDialog(p.id);
});
// PLAYERS v6: riga della rubrica (telefono e PC). Restituisce .prow, che contiene la riga trascinabile .pcard e le azioni
function playerCard(p, sel, nMatches, aff = 0, rec = null, { noWa = false, why = null } = {}) { // V45: why = motivo per cui non è compatibile; V33b: noWa per «Già contattati»
  const wrap = el("div", `prow sex-${p.sesso}` + (rec ? " rec" : "") + (sel ? " with-sel" : "") + (p.id === csId ? " cur" : "")); // SIDEBAR v12: riga del giocatore mostrato nelle statistiche
  wrap.dataset.pid = p.id;
  if (why) wrap.classList.add("nc"); // V45
  const c = el("div", "pcard");
  c.draggable = true;
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  // V26: niente tooltip sull'intera riga (compariva sopra le azioni): «N partite in settimana» sta sul solo testo, la nota sul solo testo della nota
  const av = el("span", "pr-av", ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase());
  av.setAttribute("aria-hidden", "true");
  const main = el("div", "pr-main");
  const top = el("div", "pr-top");
  top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`));
  const tag = sitTag(p); // V39: «Fuori sede», «Infortunato», «Assente fino al 15», «C'è fino al 6 gen»
  let tagEl = null;
  if (tag) { tagEl = el("span", `pr-sit sit-${tag.tipo}`); tagEl.append(icon(tag.ic), document.createTextNode(tag.txt)); tagEl.title = tag.txt; }
  const favWith = sel ? sel.players.filter((x) => isFav(p.id, x)) : [];
  if (favWith.length) top.append(Object.assign(icon("favorite", "fav"), { title: `Compagno preferito di ${favWith.map((x) => fullName(state.players.get(x))).join(", ")}` }));
  else if (aff >= AFFINITY_SHOW) top.append(Object.assign(icon("thumb_up", "aff good"), { title: "Consigliato: ha giocato partite equilibrate con chi è già in partita" }));
  else if (aff <= -AFFINITY_SHOW) top.append(Object.assign(icon("thumb_down", "aff bad"), { title: "Poco affine: partite sbilanciate con chi è già in partita" }));
  const lettersEl = (state.freeDate && freeTimeEl(p, state.freeDate)) || (state.freeDate ? null : dayLetters(p)); // PLAYERS v7: orario del giorno al posto delle lettere
  const side = sideBadge(p);
  if (side) top.append(side);
  top.append(el("span", "chip-level", fmtLevel(p.livello)));
  const meta = el("div", "pr-meta");
  if (lettersEl) meta.append(lettersEl);
  const bits = [];
  if (nMatches) bits.push(Object.assign(el("span", "pr-n", `${nMatches} partit${nMatches === 1 ? "a" : "e"}`), { title: `${nMatches} partit${nMatches === 1 ? "a" : "e"} in settimana` }));
  if (sel) {
    const a = getAvail(sel.date, p.id);
    const fit = a ? "" : habitFit(sel, p);
    if (why) bits.push(el("span", "st-why", why)); // V45: al posto dello stato
    else bits.push(el("span", a ? `st-${a.status}` : (fit === "no" ? "st-habit-no" : fit === "yes" ? "st-habit-yes" : ""), availLabel(a, p, sel.date)));
    if (why) { /* V45 */ }
    else if (ctDeclined(sel, p.id)) { const s = el("span", "st-contacted no"); s.title = "Contattato: ha detto di no"; s.append(icon("close"), document.createTextNode("ha detto no")); bits.push(s); } // V27
    else if (sel.contacted.includes(p.id)) { const s = el("span", "st-contacted"); s.append(icon("call"), document.createTextNode("contattato")); bits.push(s); }
  }
  bits.forEach((b, i) => { if (i || lettersEl) meta.append(el("span", "pr-sep", "·")); meta.append(b); });
  if (p.note) { if (meta.childNodes.length) meta.append(el("span", "pr-sep", "·")); meta.append(Object.assign(el("span", "pr-note", p.note), { title: p.note })); }
  main.append(top);
  if (tagEl) { const tl = el("div", "pr-sitline"); tl.append(tagEl); main.append(tl); } // V39: sotto il nome, su una riga sua: nei nomi lunghi non lo taglia
  main.append(meta);
  if (rec) { const r = el("div", "pcard-rec"); r.append(icon("star"), document.createTextNode(rec.length ? capFirst(rec.join(" · ")) : "Adatto a questa partita")); main.append(r); c.title = r.textContent; }
  c.append(av, main);
  // PLAYERS v6b / V26: sfondo dello scorrimento (telefono) + gruppo di azioni rapide (PC, al passaggio del mouse o col fuoco)
  const acts = quickActs(p, sel, { noWa });
  const sw = el("div", "prow-sw"); sw.hidden = true;
  const swIn = el("div", "sw-in");
  const hasWa = !!waNumber(p.telefono);
  if (hasWa) {
    wrap.classList.add("has-wa");
    const ic = el("span", "sw-ic"); ic.innerHTML = WA_SVG;
    swIn.append(ic, el("span", "sw-lb", "WhatsApp"));
  } else {
    swIn.append(icon("phone_disabled", "sw-ic"), el("span", "sw-lb", "Nessun telefono"));
    sw.classList.add("no-tel");
  }
  sw.append(swIn);
  // V13: telefono = sfondo dello swipe a destra («Modifica»). PC: la modifica è nel doppio clic (V21), nel riquadro statistiche e nel pulsante «Modifica» (senza partita selezionata).
  const st = el("div", "prow-st"); st.hidden = true;
  const stIn = el("div", "sw-in");
  stIn.append(icon("edit", "sw-ic"), el("span", "sw-lb", "Modifica"));
  st.append(stIn);
  wrap.append(sw, st, c, acts);
  c.addEventListener("click", () => rowOpenStats(p.id, c));
  c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPlayerStats(p.id, c); } });
  c.addEventListener("dragstart", (e) => startDrag(e, c, p.id, { kind: "panel" }));
  c.addEventListener("dragend", endDrag);
  return wrap;
}

/* ------------------------------------------------------------------ *
 *  Dialog: giocatore
 * ------------------------------------------------------------------ */
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-close]");
  if (c) c.closest("dialog").close();
});
// Tocco o clic fuori dalla finestra (sullo sfondo scurito): si chiude, come con Annulla.
// Deve iniziare e finire fuori: trascinando o selezionando del testo dentro non si chiude per sbaglio.
let downOutside = null;
const outsideOf = (d, e) => {
  if (!(d instanceof HTMLDialogElement) || !d.open) return false;
  const r = d.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};
document.addEventListener("pointerdown", (e) => { downOutside = outsideOf(e.target, e) ? e.target : null; });
document.addEventListener("click", (e) => {
  const d = e.target;
  if (d === downOutside && outsideOf(d, e)) d.close();
  downOutside = null;
});

let editingPlayerId = null;
$("add-player").addEventListener("click", () => openPlayerDialog());

let onPlayerCreated = null; // chi ha aperto "Nuovo giocatore" e vuole sapere l'id (es. nome di Playtomic non trovato)
// SIDEBAR v12: al PC la scheda sta nella colonna di destra (vedi colOpenEdit); al telefono resta il foglio dal basso
function openPlayerDialog(pid = null, prefill = null, onCreated = null) {
  if (colMode()) return void colOpenEdit(pid, prefill, onCreated);
  openPlayerDialogCore(pid, prefill, onCreated);
}
function openPlayerDialogCore(pid = null, prefill = null, onCreated = null) {
  editingPlayerId = pid;
  onPlayerCreated = onCreated;
  const f = $("player-form");
  f.reset();
  const p = pid ? state.players.get(pid) : null;
  $("player-dialog-title").textContent = p ? "Modifica giocatore" : "Nuovo giocatore";
  // GIOCATORE v10: eliminazione e statistiche solo in modifica
  $("ps-del-group").hidden = !p;
  $("ps-stats-group").hidden = !p;
  f.elements.sesso.value = "M";
  f.elements.livello.value = "3";
  f.elements.lato.value = "";
  if (p) {
    f.elements.nome.value = p.nome;
    f.elements.cognome.value = p.cognome;
    f.elements.sesso.value = p.sesso;
    f.elements.livello.value = p.livello ?? "";
    f.elements.telefono.value = p.telefono || "";
    f.elements.nickname.value = p.nickname || "";
    f.elements.note.value = p.note || "";
    f.elements.lato.value = p.lato || "";
    f.elements.adatta.checked = !!p.adatta;
  } else if (prefill) {
    f.elements.nome.value = prefill.nome || "";
    f.elements.cognome.value = prefill.cognome || "";
  }
  renderAvailRows(p);
  sitLoad(p); // V39: sezione «Situazione»
  $("player-dialog").classList.remove("sv"); // STATS v11: modalità scheda, non vista statistiche
  $("player-dialog").setAttribute("aria-labelledby", "player-dialog-title");
  psFavMode = false; $("ps-sub-fav").hidden = true;
  $("ps-stats-full").replaceChildren(); // V13: la scheda non ha più riquadri né grafico: c'è solo la riga «Statistiche ›»
  $("player-squads").dataset.pid = "-"; // nuova apertura: le spunte si leggono dalle squadre
  renderPlayerSquads();
  psShowPage(null, false);
  psRenderAll(p);
  psAliasRender(); // V49
  $("ps-page-main").querySelector(".ps-body").scrollTop = 0;
  if (!$("player-dialog").open) { if (colEditing) $("player-dialog").show(); else $("player-dialog").showModal(); } // SIDEBAR v12
  if (colEditing) $("player-dialog-title").focus({ preventScroll: true });
  else document.activeElement?.blur?.(); // niente tastiera aperta da sola al telefono
  colSnap = colSnapshot(); // V13: serve anche al telefono, per chiedere prima di lasciare la scheda con modifiche non salvate
}

// STATS v11: statistiche del giocatore a colpo d'occhio. I calcoli sono quelli di sempre (playerHistory, peakWindow, learnedPartners…):
// qui cambia solo l'aspetto. Tre riquadri (Partite · Ultima · Vinte), giorni e orari a barre, tipo di partita a segmenti, compagni a righe.
function daysAgo(days) {
  if (days <= 0) return "oggi";
  if (days === 1) return "ieri";
  if (days < 14) return `${days} giorni fa`;
  if (days < 60) return `${Math.round(days / 7)} settimane fa`;
  return `${Math.round(days / 30)} mesi fa`;
}
const skAgo = (d) => (d <= 0 ? "oggi" : d === 1 ? "ieri" : d < 14 ? `${d} g fa` : d < 60 ? `${Math.round(d / 7)} sett.` : `${Math.round(d / 30)} mesi`);
const skInitials = (p) => ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase();
const skTile = (name, big, sub) => {
  const t = el("div", "sk-tile");
  t.append(el("div", "sk-name", name), el("div", "sk-big", big), el("div", "sk-sub", sub));
  return t;
};
const skBlock = (cap, ...kids) => { const b = el("div", "sk-block"); if (cap) b.append(el("div", "sk-cap", cap)); b.append(...kids); return b; };
const skGroup = (...kids) => { const g = el("div", "fs-group"); g.append(...kids); return g; };

// partite per giorno (L–S): barre con il numero sopra, la più alta in primary
function skDays(h) {
  const v = [0, 1, 2, 3, 4, 5].map((i) => (h.d || {})[i] || 0);
  const max = Math.max(1, ...v);
  const w = el("div", "sk-days");
  w.setAttribute("role", "img");
  w.setAttribute("aria-label", "Partite per giorno: " + v.map((n, i) => `${capFirst(WEEKDAYS[i])} ${n}`).join(", "));
  v.forEach((n, i) => {
    const col = el("div", "sk-day" + (n && n === max ? " top" : "") + (n ? "" : " zero"));
    const tr = el("div", "sk-dtrack");
    if (n) tr.append(el("span", "sk-dn", String(n)));
    const bar = el("span", "sk-dbar");
    bar.style.setProperty("--f", String(n / max));
    tr.append(bar);
    col.append(tr, el("span", "sk-dl", PS_DAYS[i]));
    w.append(col);
  });
  return w;
}
// partite per ora di inizio, dalle 8 alle 23: fascia di picco in primary, il resto tenue
function skHours(h, pk) {
  // STATS v11: solo l'intervallo utile (ore con partite ±1), almeno 8 ore, tra le 8 e le 23
  const byHour = pk.byHour, used = byHour.map((v, i) => (v && i >= 8 && i <= 23 ? i : -1)).filter((i) => i >= 0);
  let F = Math.max(8, (used[0] ?? 17) - 1), T = Math.min(23, (used[used.length - 1] ?? 22) + 1);
  while (T - F < 7) { if (F > 8) F--; if (T - F < 7 && T < 23) T++; }
  const max = Math.max(1, ...byHour.slice(F, T + 1));
  const w = el("div", "sk-hours");
  w.setAttribute("role", "img");
  w.setAttribute("aria-label", "Partite per ora di inizio: " + byHour.map((v, i) => (v && i >= F && i <= T ? `${i}:00 ${v}` : "")).filter(Boolean).join(", "));
  const bars = el("div", "sk-hbars"), labels = el("div", "sk-hlabels");
  for (let i = F; i <= T; i++) {
    const v = byHour[i];
    const b = el("div", "sk-hbar" + (i >= pk.from && i < pk.to ? " peak" : "") + (v ? "" : " zero"));
    b.style.setProperty("--f", String(v / max));
    b.title = `${i}:00–${i}:59 · ${v} partit${v === 1 ? "a" : "e"}`;
    if (v) b.append(el("span", "sk-hn", String(v)));
    bars.append(b);
    labels.append(el("span", "", i % 2 === 0 ? String(i) : ""));
  }
  bars.style.gridTemplateColumns = labels.style.gridTemplateColumns = `repeat(${T - F + 1}, 1fr)`;
  w.append(bars, labels);
  return w;
}
// una sola barra a segmenti: Maschile / Misto / Femminile
function skType(h) {
  const ks = ["M", "X", "F"].filter((k) => (h.t || {})[k]);
  const bar = el("div", "sk-type");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", "Tipo di partita: " + ks.map((k) => `${TYPE_NAMES[k]} ${pct(h.t[k], h.n)}%`).join(", "));
  const leg = el("div", "sk-legend");
  ks.forEach((k) => {
    const s = el("span", `sk-seg sk-t-${k}`);
    s.style.flexGrow = String(h.t[k]);
    bar.append(s);
    const l = el("span", "sk-leg");
    l.append(el("span", `sk-dot sk-t-${k}`), document.createTextNode(`${capFirst(TYPE_NAMES[k])} ${pct(h.t[k], h.n)}%`));
    leg.append(l);
  });
  return [bar, leg];
}
function skTrainRow(pid) {
  const th = trainHistory(pid);
  const next = state.upTr.filter((t) => t.players.includes(pid)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
  if (!th && !next) return null;
  const r = el("div", "fs-row");
  r.append(el("span", "fs-lbl", "Allenamenti"));
  if (th) r.append(el("span", "sk-rval", String(th.n)));
  if (next) r.append(el("span", "sk-rsub", `prossimo ${dayLabel(next.date).toLowerCase()} ${next.time}`));
  r.title = "Gli allenamenti si contano a parte: non cambiano le statistiche delle partite";
  return skGroup(r);
}

// compagni: più frequenti, si trova bene / meno bene, preferiti (cuore = aggiunge o toglie subito) e «Aggiungi»
function skMates(p, h, onAdd) {
  const favIds = [...new Set([...favOf(p), ...[...state.players.values()].filter((o) => favOf(o).includes(p.id)).map((o) => o.id)])].filter((id) => state.players.has(id));
  const mates = h ? topOf(h.mates, 12).filter(([id]) => state.players.has(id)).slice(0, 5) : [];
  const total = h ? Object.values(h.mates || {}).reduce((a, b) => a + b, 0) : 0;
  // «4 insieme · 3 vinte» con i pollici come icone (stessi dati di partnerSummary, senza emoji)
  const sumEl = (x) => {
    const s = el("span", "sk-msum");
    const bit = (t) => { if (s.childNodes.length) s.append(el("span", "sk-sep", "·")); s.append(...[].concat(t)); };
    bit(`${x.g} insieme`);
    if (x.up) bit([icon("thumb_up"), `${x.up}`]);
    if (x.dn) bit([icon("thumb_down"), `${x.dn}`]);
    if (x.w1) bit(`${x.w1} vint${x.w1 === 1 ? "a" : "e"}`);
    return s;
  };
  const row = (o, right, bad = false, heart = true) => {
    const r = el("div", "fs-row sk-mate" + (bad ? " bad" : ""));
    const av = el("span", `pm-av sex-${o.sesso}`, skInitials(o));
    av.setAttribute("aria-hidden", "true");
    const tx = el("span", "sk-mtxt");
    tx.append(el("span", "sk-mname", `${o.cognome} ${o.nome}`));
    if (right && typeof right === "object") tx.append(right);
    r.append(av, tx);
    if (typeof right === "string" && right) r.append(el("span", "sk-mright", right));
    if (heart) {
      const on = favIds.includes(o.id);
      const b = el("button", "sk-heart" + (on ? " on" : ""));
      b.type = "button"; b.dataset.fav = o.id;
      b.setAttribute("aria-pressed", String(on));
      const lab = on ? `Togli ${fullName(o)} dai preferiti` : `Aggiungi ${fullName(o)} ai preferiti`;
      b.title = lab; b.setAttribute("aria-label", lab);
      b.append(icon("favorite"));
      b.addEventListener("click", () => setFav(p.id, o.id, !on));
      r.append(b);
    } else r.append(el("span", "sk-hgap"));
    return r;
  };
  const lbl = (t, ic) => { const l = el("div", "sk-lblrow"); if (ic) l.append(icon(ic)); l.append(document.createTextNode(t)); return l; };
  const kids = [];
  if (mates.length) kids.push(lbl("Compagni più frequenti"), ...mates.map(([id, v]) => row(state.players.get(id), `${v} insieme`)));
  const { good, bad } = learnedPartners(p.id);
  const goodL = good.filter((g) => !favIds.includes(g.p.id));
  if (goodL.length) kids.push(lbl("Si trova bene con", "thumb_up"), ...goodL.map(({ p: o, x }) => row(o, sumEl(x))));
  if (bad.length) kids.push(lbl("Meno bene con", "thumb_down"), ...bad.map(({ p: o, x }) => row(o, sumEl(x), true, false)));
  const onlyFav = favIds.filter((id) => !mates.some(([m]) => m === id)).map((id) => state.players.get(id)).sort(byName);
  if (onlyFav.length) kids.push(lbl("Preferiti"), ...onlyFav.map((o) => { const n = (h?.mates || {})[o.id]; return row(o, n ? `${n} insieme` : ""); }));
  const add = el("button", "fs-row fs-pick sk-add");
  add.type = "button";
  add.append(icon("add"), el("span", "fs-lbl", "Aggiungi compagno preferito"));
  add.addEventListener("click", () => onAdd && onAdd(add));
  kids.push(add);
  const out = [el("h3", "fs-sub", "Compagni")];
  if (favIds.length && h && h.n) {
    const withFav = favIds.reduce((t, id) => t + ((h.mates || {})[id] || 0), 0);
    out.push(el("p", "sk-favline", `Con i preferiti: ${withFav} partit${withFav === 1 ? "a" : "e"} in coppia su ${total}`));
  }
  out.push(skGroup(...kids));
  return out;
}

// compact = solo riquadri e giorni (in cima alla scheda «Modifica giocatore»); altrimenti statistiche complete con i compagni
function renderPlayerStats(p, box, { compact = false, dense = false, onAdd = null, onFull = null } = {}) {
  const h = playerHistory(p.id);
  const has = !!(h && h.n);
  const out = [];
  const since28 = fmt(addDays(new Date(), -28));
  const recent = state.past.filter((m) => m.date >= since28 && seats(m) === 4 && m.players.includes(p.id)).length;
  const res = has ? (h.w || 0) + (h.l || 0) : 0;
  if (dense) { box.replaceChildren(...skDense(p, h, { has, recent, res, onFull })); return; } // V13: versione densa per il riquadro in colonna
  const tiles = el("div", "sk-tiles");
  tiles.append(
    skTile("Partite", has ? String(h.n) : "0", has ? `${recent} nelle ultime 4 sett.` : "nessuna partita"),
    skTile("Ultima", has ? skAgo(daysFrom(h.last, todayStr)) : "—", has ? fmtShortDate.format(parse(h.last)).replace(".", "") : "nessuna partita"),
    skTile("Vinte", res ? `${pct(h.w, res)}%` : "—", res ? `${h.w} su ${res}` : "nessun risultato"));
  out.push(tiles);
  if (!has) {
    out.push(el("p", "sk-empty", "Le statistiche compariranno dopo le prime partite."));
    if (!compact) { const t = skTrainRow(p.id); if (t) out.push(t); out.push(...skMates(p, null, onAdd)); }
    box.replaceChildren(...out);
    return;
  }
  const pk = peakWindow(h);
  if (compact) {
    out.push(skGroup(skBlock("Partite per giorno", skDays(h))));
    box.replaceChildren(...out);
    return;
  }
  const t = skTrainRow(p.id); if (t) out.push(t);
  out.push(el("h3", "fs-sub", "Quando gioca"));
  const when = [skBlock("Giorni", skDays(h))];
  if (pk) when.push(skBlock(`Orari · di solito ${pk.from}–${pk.to} · ${pct(pk.n, h.n)}% delle partite`, skHours(h, pk)));
  else when.push(skBlock("Orari", el("div", "sk-line", topOf(h.s, 4).map(([k, v]) => `${capFirst(SLOT_NAMES[k])} ${pct(v, h.n)}%`).join(" · "))));
  const combos = topOf(h.dt, 4).filter(([, v]) => v >= 1);
  if (combos.length) {
    const pills = el("div", "sk-pills");
    combos.forEach(([k, v]) => { const [d, tm] = k.split("|"); pills.append(el("span", "sk-pill", `${capFirst(WEEKDAYS[d] || "").slice(0, 3)} ${tm} ×${v}`)); });
    when.push(skBlock("Più spesso", pills));
  }
  out.push(skGroup(...when));
  out.push(el("h3", "fs-sub", "Tipo di partita"), skGroup(skBlock("", ...skType(h))));
  out.push(...skMates(p, h, onAdd));
  box.replaceChildren(...out);
}

/* ===== V13: statistiche dense per il riquadro della colonna (PC). Stessi dati di sempre, tutto in ~400px ===== */
const skdNum = (big, lbl) => { const d = el("div", "skd-n"); d.append(el("div", "skd-big", big), el("div", "skd-lbl", lbl)); return d; };
const skdCap = (t) => el("div", "skd-cap", t);
// giorni: 6 barre basse, il numero solo sulla più alta
function skdDays(h) {
  const v = [0, 1, 2, 3, 4, 5].map((i) => (h.d || {})[i] || 0);
  const max = Math.max(1, ...v), top = v.indexOf(max);
  const w = el("div", "skd-days");
  w.setAttribute("role", "img");
  w.setAttribute("aria-label", "Partite per giorno: " + v.map((n, i) => `${capFirst(WEEKDAYS[i])} ${n}`).join(", "));
  v.forEach((n, i) => {
    const c = el("div", "skd-col" + (i === top && n ? " top" : "") + (n ? "" : " zero")); // V13: a 0 nessuna barra
    const tr = el("div", "skd-track"); tr.style.setProperty("--f", String(n / max));
    if (i === top && n) tr.append(el("span", "skd-bn", String(n)));
    tr.append(el("span", "skd-bar"));
    c.append(tr, el("span", "skd-bl", PS_DAYS[i]));
    w.append(c);
  });
  return w;
}
// orari: barre per ora nell'intervallo utile (come V11), picco in primary, etichette solo a inizio e fine
function skdHours(h, pk) {
  const byHour = pk.byHour, used = byHour.map((v, i) => (v && i >= 8 && i <= 23 ? i : -1)).filter((i) => i >= 0);
  let F = Math.max(8, (used[0] ?? 17) - 1), T = Math.min(23, (used[used.length - 1] ?? 22) + 1);
  while (T - F < 7) { if (F > 8) F--; if (T - F < 7 && T < 23) T++; }
  const max = Math.max(1, ...byHour.slice(F, T + 1));
  const w = el("div", "skd-hours");
  w.setAttribute("role", "img");
  w.setAttribute("aria-label", "Partite per ora di inizio: " + byHour.map((v, i) => (v && i >= F && i <= T ? `${i}:00 ${v}` : "")).filter(Boolean).join(", "));
  const bars = el("div", "skd-hbars");
  for (let i = F; i <= T; i++) {
    const v = byHour[i];
    const b = el("span", "skd-hbar" + (i >= pk.from && i < pk.to ? " peak" : "") + (v ? "" : " zero"));
    b.style.setProperty("--f", String(v / max));
    b.title = `${i}:00–${i}:59 · ${v} partit${v === 1 ? "a" : "e"}`;
    bars.append(b);
  }
  bars.style.gridTemplateColumns = `repeat(${T - F + 1}, 1fr)`;
  const ax = el("div", "skd-ax"); ax.append(el("span", "", String(F)), el("span", "", String(T)));
  w.append(bars, ax);
  return w;
}
/* ===== V14: riquadro statistiche al PC pensato per chiudere le partite ===== */
// V14: settimana mostrata (L–S) con lo stato del giocatore giorno per giorno, partite aperte dove può entrare, compagni, riga di storia.
// Percentuale vittorie, tipo di partita e grafici restano nella versione completa («Tutte le statistiche ›»).
let skdMore = false, skdFor = null; // «+N altre» espanso (si riazzera cambiando giocatore)
const skdTypeAbbr = { M: "Masch.", F: "Femm.", X: "Misto" };
const skdRange = (from, to) => (from && to ? `${shortTime(from)}–${shortTime(to)}` : from ? `dalle ${shortTime(from)}` : to ? `fino ${shortTime(to)}` : "");
const skdRangeTip = (from, to) => (from && to ? `${from}–${to}` : from ? `dalle ${from}` : to ? `fino alle ${to}` : "");
// V37: più fasce («13–15 + 18–22»); tutto il giorno → ""
const skdWins = (ws) => (ws.some((w) => !w.from && !w.to) ? "" : ws.map((w) => skdRange(w.from, w.to)).join(" + "));
const skdWinsTip = (ws) => (ws.some((w) => !w.from && !w.to) ? "" : ws.map((w) => skdRangeTip(w.from, w.to)).join(" + "));
const skdDayTxt = (date) => `${capFirst(WEEKDAYS[weekdayIdx(date)])} ${parse(date).getDate()}`;
const skdIsMatch = (m) => !isTraining(m);
// stato di un giorno per il giocatore: in partita · disponibile · di solito · indisponibile · nessuna info
function skdDayState(p, date) {
  const m = allMatches().find((x) => x.date === date && skdIsMatch(x) && x.players.includes(p.id));
  if (m) return { k: "match", m, txt: m.time, tip: `${skdDayTxt(date)} · in partita ${m.time} ${TYPES[m.type].label}` };
  const a = getAvail(date, p.id);
  if (a && a.training) return { k: "no", txt: "no", tip: `${skdDayTxt(date)} · ${availLabel(a)}` };
  if (a && a.status === "unavailable") return { k: "no", txt: "no", tip: `${skdDayTxt(date)} · Indisponibile` };
  if (a && a.status === "available") { const ws = availWindows(a); return { k: "yes", txt: skdWins(ws) || "sì", tip: `${skdDayTxt(date)} · Disponibile ${skdWinsTip(ws)}`.trim() }; }
  const aw = awayOn(p, date); // V39: fuori sede / assente / infortunato: nessun «di solito»
  if (aw) return { k: "none", txt: "—", tip: `${skdDayTxt(date)} · ${aw.txt}` };
  const hw = hasHabit(p) ? habitWindows(p, date) : [];
  if (hw.length) return { k: "habit", txt: skdWins(hw) || "di solito", tip: `${skdDayTxt(date)} · Di solito disponibile ${skdWinsTip(hw)}`.trim() };
  return { k: "none", txt: "—", tip: `${skdDayTxt(date)} · ${availLabel(null, p, date)}` };
}
const SKD_ICON = { match: "sports_tennis", yes: "check", habit: "history", no: "close", none: "remove" };
function skdWeek(p) {
  const dates = weekDates(), sec = el("section", "skd-sec");
  sec.append(el("h3", "skd-h", "Questa settimana"));
  const grid = el("div", "skd-week");
  grid.setAttribute("role", "group"); grid.setAttribute("aria-label", "Giorni della settimana mostrata");
  let answered = 0;
  dates.forEach((date, i) => {
    const s = skdDayState(p, date);
    if (rawAvail(date, p.id)) answered++;
    const c = el("button", `skd-cell k-${s.k}` + (s.k === "match" ? ` sex-${p.sesso}` : "") + (date === todayStr ? " today" : "") + (date < todayStr ? " past" : ""));
    c.type = "button"; c.dataset.fk = `day:${date}`; c.title = s.tip;
    c.setAttribute("aria-label", s.tip + (date === todayStr ? " (oggi)" : ""));
    c.append(el("span", "skd-cd", `${PS_DAYS[i]} ${parse(date).getDate()}`));
    const ic = icon(SKD_ICON[s.k], "skd-ci"); ic.setAttribute("aria-hidden", "true");
    c.append(ic, el("span", "skd-ct", s.txt));
    c.addEventListener("click", () => csGoDay(date, s.m));
    grid.append(c);
  });
  sec.append(grid);
  sec.append(el("p", "skd-note", answered ? `Risposto per ${answered} giorn${answered === 1 ? "o" : "i"} su 6` : `Nessuna risposta questa settimana${hasHabit(p) ? " · uso i giorni abituali" : ""}`));
  return sec;
}
// partite aperte da oggi a fine settimana dove può entrare, ordinate per urgenza, adattamento abituale, vicinanza di livello
function skdOpenMatches(p) {
  const dates = weekDates(), tomorrow = fmt(addDays(parse(todayStr), 1));
  const fitRank = (m) => ({ yes: 0, unknown: 1, no: 2 })[habitFit(m, p)];
  const diff = (m) => { const l = matchLevel(m); return l === null || !hasLevel(p) ? 99 : Math.abs(l - Number(p.livello)); };
  return allMatches().filter((m) => skdIsMatch(m) && dates.includes(m.date) && m.date >= todayStr && seats(m) < 4 && eligibleFor(m, p) && !awayOn(p, m.date))
    .sort((a, b) => (a.date <= tomorrow ? 0 : 1) - (b.date <= tomorrow ? 0 : 1) || fitRank(a) - fitRank(b) || diff(a) - diff(b) || a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}
function skdMatchRow(p, m) {
  const tomorrow = fmt(addDays(parse(todayStr), 1)), urgent = m.date <= tomorrow;
  const r = el("div", "skd-m");
  const main = el("button", "skd-mmain");
  main.type = "button"; main.dataset.fk = `m:${m.id}`;
  const lv = matchLevel(m), pl = hasLevel(p) ? Number(p.livello) : null;
  const dl = lv !== null && pl !== null ? lv - pl : 0;
  main.title = `${skdDayTxt(m.date)} ${m.time} · ${TYPES[m.type].label} · ${seats(m)}/4 giocatori${lv !== null ? ` · livello medio ${lv.toFixed(1)}` : ""}${Math.abs(dl) > 0.75 ? (dl > 0 ? " · livello alto per lui" : " · livello basso per lui") : ""}`;
  main.setAttribute("aria-label", `Mostra la partita di ${main.title}`);
  const l1 = el("span", "skd-ml1");
  l1.append(el("span", "skd-mt", `${DAY_NAMES[weekdayIdx(m.date)]} ${m.time} · ${skdTypeAbbr[m.type] || TYPES[m.type].label}`));
  const miss = el("span", "skd-miss" + (urgent ? " urg" : ""), `−${freeSeats(m)}`); miss.title = `Mancano ${freeSeats(m)} giocatori`;
  l1.append(miss);
  const done = m.contacted.includes(p.id); // V22
  const declined = ctDeclined(m, p.id); // V27
  if (done) {
    const ck = el("span", "skd-ct-done" + (declined ? " no" : "")); ck.append(icon(declined ? "close" : "check", "skd-cti"), declined ? "No" : "Contattato");
    if (declined) ck.title = "Ha detto di no";
    l1.append(ck);
  }
  const l2 = el("span", "skd-ml2");
  const pres = m.players.map((id) => state.players.get(id)).filter(Boolean);
  if (lv !== null) {
    l2.append(el("span", "skd-avg", `Ø ${lv.toFixed(1)}`));
    if (Math.abs(dl) > 0.75) { const ind = icon(dl > 0 ? "trending_up" : "trending_down", "skd-lvi"); ind.setAttribute("aria-label", dl > 0 ? "livello alto" : "livello basso"); l2.append(ind, el("span", "skd-lvt", dl > 0 ? "alto" : "basso")); }
  } else l2.append(el("span", "", "ancora vuota"));
  if (pres.length || guestsOf(m).length) { // V22: chi è già in partita, «Cognome N.» (V40: anche gli ospiti, in corsivo)
    const pr = el("span", "skd-pres"); pr.title = pres.map(fullName).join(", ");
    pres.forEach((q, i) => {
      if (i) pr.append(", ");
      const w = el("span", "skd-pn"); w.append(el("i", `skd-pd sex-${q.sesso}`), shortName(q).trim());
      pr.append(w);
    });
    guestsOf(m).forEach((g, i) => { if (pres.length || i) pr.append(", "); pr.append(el("i", "skd-guest", g)); }); // V40
    l2.append(pr);
  }
  main.append(l1, l2);
  main.addEventListener("click", () => { if (state.selectedMatchId !== m.id) selectMatch(m.id); });
  const when = `${skdDayTxt(m.date)} ${m.time}`;
  // V22b: pulsante a sola icona (cerchio 32px); al passaggio del mouse / fuoco da tastiera si allarga verso sinistra mostrando «Invita» / «Riscrivi»
  const verb = done ? "Riscrivi" : "Invita";
  const slot = el("span", "skd-invs");
  const inv = el("button", "skd-inv" + (done ? " again" : ""));
  inv.type = "button"; inv.dataset.fk = `inv:${m.id}`;
  inv.insertAdjacentHTML("beforeend", WA_SVG);
  inv.append(el("span", "skd-invt", verb));
  if (!p.telefono) { inv.disabled = true; inv.title = "Nessun numero di telefono"; }
  else inv.title = `${verb} su WhatsApp: ${inviteText(p, m)}`;
  inv.setAttribute("aria-label", `${done ? "Riscrivi a" : "Invita"} ${fullName(p)} su WhatsApp per la partita di ${when}`);
  inv.addEventListener("click", () => { waInvite(p, m); setTimeout(csRefresh, 150); });
  slot.append(inv);
  const add = el("button", "skd-add");
  add.type = "button"; add.dataset.fk = `add:${m.id}`; add.title = "Aggiungi alla partita (ha detto sì)";
  add.setAttribute("aria-label", `Aggiungi ${fullName(p)} alla partita di ${when}`);
  add.append(icon("add"));
  add.addEventListener("click", async () => {
    add.disabled = true;
    const ok = await dropOnMatch({ pid: p.id, from: { kind: "panel" } }, m, null); // stessa scrittura del trascinamento e del selettore
    if (!ok) { add.disabled = false; return; } // il motivo è già nel toast
    toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} alla partita`, 2500);
    csRefresh();
  });
  const acts = el("span", "skd-acts"); acts.append(slot, add);
  r.append(main, acts);
  return r;
}
function skdOpen(p) {
  const sec = el("section", "skd-sec");
  sec.append(el("h3", "skd-h", "Può entrare in"));
  const list = skdOpenMatches(p);
  if (!list.length) { sec.append(el("p", "skd-none", "Nessuna partita aperta adatta questa settimana")); return sec; }
  const box = el("div", "skd-ms");
  list.slice(0, skdMore ? list.length : 3).forEach((m) => box.append(skdMatchRow(p, m)));
  sec.append(box);
  if (list.length > 3) {
    const more = el("button", "text-btn skd-more", skdMore ? "Meno" : `+${list.length - 3} altre`);
    more.type = "button"; more.dataset.fk = "more"; more.setAttribute("aria-expanded", String(skdMore));
    more.addEventListener("click", () => { skdMore = !skdMore; csRefresh(); $("cs-body").querySelector('[data-fk="more"]')?.focus({ preventScroll: true }); });
    sec.append(more);
  }
  return sec;
}
function skdMateChip(o, fav) {
  const c = el("span", "skd-mate"); c.title = `${fullName(o)}${fav ? " · preferito" : " · si trovano bene"}`;
  const av = el("span", `skd-mav sex-${o.sesso}`, skInitials(o)); av.setAttribute("aria-hidden", "true");
  c.append(av, el("span", "skd-mn", o.cognome));
  if (fav) { const hh = icon("favorite", "skd-fav"); hh.setAttribute("aria-label", "preferito"); c.append(hh); }
  return c;
}
function skdMates(p) {
  const favIds = skFavIds(p), lp = learnedPartners(p.id);
  const ids = [...favIds, ...lp.good.map((x) => x.p.id).filter((id) => !favIds.includes(id))].slice(0, 3);
  const bad = lp.bad.map((x) => x.p).filter((o) => !ids.includes(o.id)).slice(0, 2);
  if (!ids.length && !bad.length) return null;
  const sec = el("section", "skd-sec");
  if (ids.length) {
    sec.append(el("h3", "skd-h", "Gioca bene con"));
    const row = el("div", "skd-row");
    ids.forEach((id) => row.append(skdMateChip(state.players.get(id), favIds.includes(id))));
    sec.append(row);
  }
  if (bad.length) {
    const row = el("p", "skd-bad");
    const ic = icon("thumb_down", "skd-bi"); ic.setAttribute("aria-hidden", "true");
    row.append(document.createTextNode("Meglio evitare: "), ic, document.createTextNode(" " + bad.map((o) => o.cognome).join(", ")));
    sec.append(row);
  }
  return sec;
}
function skDense(p, h, { has, recent, onFull }) {
  if (skdFor !== p.id) { skdFor = p.id; skdMore = false; }
  const out = [skdWeek(p), skdOpen(p)];
  const mates = skdMates(p); if (mates) out.push(mates);
  const foot = el("div", "skd-foot");
  const bits = [];
  if (has) {
    bits.push(`Ultima partita ${skAgo(daysFrom(h.last, todayStr))}`);
    bits.push(`${recent} nelle ultime 4 sett.`);
    const top = topOf(h.dt, 1)[0];
    if (top) { const [d, tm] = top[0].split("|"); bits.push(`di solito ${DAY_NAMES[d] || ""} ${tm}`); }
  } else bits.push("Nessuna partita giocata");
  foot.append(el("p", "skd-hist", bits.join(" · ")));
  const link = el("button", "skd-link");
  link.type = "button"; link.dataset.fk = "full";
  link.append(document.createTextNode("Tutte le statistiche"), icon("chevron_right"));
  link.addEventListener("click", () => onFull && onFull());
  foot.append(link);
  out.push(foot);
  return out;
}
// clic su un giorno: in partita → seleziona quella partita (come dal tabellone); sempre: la colonna del giorno si evidenzia e viene portata in vista
function csGoDay(date, m) {
  if (m && state.selectedMatchId !== m.id) selectMatch(m.id);
  const col = $("days").querySelector(`.tl-col[data-date="${date}"]`);
  if (!col) return;
  col.scrollIntoView({ block: "nearest", inline: "nearest", behavior: colReduced() ? "auto" : "smooth" });
  document.querySelectorAll(".tl-col.cs-pulse").forEach((n) => n.classList.remove("cs-pulse"));
  col.classList.add("cs-pulse"); setTimeout(() => col.classList.remove("cs-pulse"), 1600);
}
const skFavIds = (p) => [...new Set([...favOf(p), ...[...state.players.values()].filter((o) => favOf(o).includes(p.id)).map((o) => o.id)])].filter((id) => state.players.has(id));

// seconda pagina: scelta del compagno preferito (ricerca in cima, un tocco aggiunge e torna indietro)
function skPicker(pid, done) {
  const p = state.players.get(pid);
  const taken = new Set([pid, ...favOf(p), ...[...state.players.values()].filter((o) => favOf(o).includes(pid)).map((o) => o.id)]);
  const all = [...state.players.values()].filter((o) => !taken.has(o.id)).sort(byName);
  const wrap = el("div", "sk-stack");
  const sr = el("label", "fs-row sk-search");
  const inp = el("input");
  inp.type = "search"; inp.placeholder = "Cerca giocatore"; inp.autocomplete = "off"; inp.setAttribute("aria-label", "Cerca giocatore");
  sr.append(icon("search"), inp);
  const list = el("div", "fs-group");
  const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const draw = () => {
    const q = norm(inp.value.trim());
    const rows = all.filter((o) => !q || norm(`${o.cognome} ${o.nome} ${o.nome} ${o.nickname || ""}`).includes(q)).map((o) => {
      const r = el("button", "fs-row fs-pick sk-pick");
      r.type = "button";
      const av = el("span", `pm-av sex-${o.sesso}`, skInitials(o));
      av.setAttribute("aria-hidden", "true");
      r.append(av, el("span", "fs-lbl", `${o.cognome} ${o.nome}`), el("span", "sk-lv", hasLevel(o) ? fmtLevel(o.livello) : "–"));
      r.addEventListener("click", async () => { await setFav(pid, o.id, true); done(); });
      return r;
    });
    list.replaceChildren(...(rows.length ? rows : [Object.assign(el("div", "fs-row ps-none"), {})]));
    if (!rows.length) list.firstChild.append(el("span", "fs-lbl", "Nessun giocatore trovato"));
  };
  inp.addEventListener("input", draw);
  draw();
  wrap.append(skGroup(sr), list);
  return wrap;
}

// "Si adatta anche all'altro lato" si può spuntare solo con destra o sinistra
function syncAdatta() {
  const f = $("player-form");
  const ok = f.elements.lato.value === "D" || f.elements.lato.value === "S";
  if (!ok) f.elements.adatta.checked = false;
  $("ps-adatta-row").hidden = !ok;
}

/* ===== GIOCATORE v10: scheda a foglio ===== */
const PS_DAYS = ["L", "M", "M", "G", "V", "S"];
const psf = () => $("player-form");
const psReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let psSubFrom = null, psDay = null, psHoursUi = null;

// scelte a pulsanti (Sesso, Lato): il valore vero sta nel campo nascosto con lo stesso name
function psSyncSegs() {
  document.querySelectorAll("#player-form .ps-seg").forEach((g) => {
    const v = psf().elements[g.dataset.for].value;
    g.querySelectorAll("button").forEach((b) => { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  });
}
document.querySelectorAll("#player-form .ps-seg").forEach((g) => g.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  psf().elements[g.dataset.for].value = b.dataset.v;
  psSyncSegs();
  if (g.dataset.for === "lato") syncAdatta();
}));

// livello: − e + di mezzo punto, da 0 a 7; vuoto = non indicato
const psLevel = () => { const v = psf().elements.livello.value; return v === "" ? null : Number(v); };
function psSetLevel(v) {
  psf().elements.livello.value = v === null ? "" : String(v);
  $("ps-lv-val").textContent = v === null ? "–" : v.toFixed(1);
  $("ps-lv-minus").disabled = v !== null && v <= 0;
  $("ps-lv-plus").disabled = v !== null && v >= 7;
  psRenderSugg();
}
$("ps-lv-minus").addEventListener("click", () => { const v = psLevel(); psSetLevel(v === null ? 3 : Math.max(0, v - 0.5)); });
$("ps-lv-plus").addEventListener("click", () => { const v = psLevel(); psSetLevel(v === null ? 3 : Math.min(7, v + 0.5)); });
// proposta di livello dai risultati: non salva finché non si preme Salva
function psRenderSugg() {
  const p = editingPlayerId ? state.players.get(editingPlayerId) : null;
  const sg = p && levelSuggestion(p);
  const show = !!sg && psLevel() !== sg.to;
  $("ps-sugg").hidden = !show;
  if (show) {
    $("ps-sugg-txt").textContent = `Proposto ${fmtLevel(sg.to)} · ${sg.n} partite con risultato`;
    $("ps-sugg-apply").onclick = () => { psSetLevel(sg.to); $("ps-lv-plus").focus({ preventScroll: true }); };
  }
}

// riepilogo in cima (solo in modifica)
const fmtShortDate = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short" });
function psRenderSummary(p, box = $("ps-summary")) {
  box.hidden = !p;
  if (!p) { box.replaceChildren(); return; }
  const av = el("span", `pr-av ps-av sex-${p.sesso}`, skInitials(p));
  av.setAttribute("aria-hidden", "true");
  const side = p.lato ? (p.lato === "X" ? "DX/SX" : p.lato === "D" ? "DX" : "SX") : "";
  const l1 = [hasLevel(p) ? fmtLevel(p.livello) : "", side].filter(Boolean).join(" · "); // STATS v11: partite e ultima partita ora nei riquadri
  const txt = el("div", "ps-sum-txt");
  txt.append(el("div", "ps-sum-name", `${p.nome} ${p.cognome}`));
  if (l1) txt.append(el("div", "ps-sum-meta", l1));
  box.replaceChildren(av, txt);
  if (waNumber(p.telefono)) { const w = waButton(p); w.classList.add("ps-wa"); box.append(w); }
}

// telefono: icona WhatsApp quando è compilato (e valido)
function psSyncTel() {
  const box = $("ps-tel-wa");
  const n = waNumber(psf().elements.telefono.value);
  box.hidden = !n;
  if (!n) { box.replaceChildren(); return; }
  const w = el("a", "wa ps-wa");
  w.href = `https://wa.me/${n}`;
  w.title = "Scrivi su WhatsApp";
  w.setAttribute("aria-label", "Scrivi su WhatsApp");
  w.innerHTML = WA_SVG;
  w.addEventListener("click", (e) => { e.preventDefault(); openWhatsApp(n); });
  box.replaceChildren(w);
}
$("ps-tel").addEventListener("input", psSyncTel);

// righe nascoste (come prima): casella del giorno e orari
const psRow = (i) => $("avail-rows").querySelectorAll(".avail-row")[i];
const psOn = (i) => psRow(i).querySelector('input[type="checkbox"]').checked;
const psTimes = (i) => { const [a, b] = psRow(i).querySelectorAll(".combo input"); return { from: a.value.trim(), to: b.value.trim() }; };
// V37: pranzo del giorno (casella nella riga nascosta) e «compreso» (giorno spuntato senza orari o con una fascia che include 13–15)
const psLunch = (i) => psRow(i).querySelector('input[name="pranzo"]').checked;
const psSetLunch = (i, on) => { psRow(i).querySelector('input[name="pranzo"]').checked = on; };
// V37b: niente più «pranzo compreso»: la pastiglia è sempre attivabile. psComp resta solo per non scrivere due volte 13–15 negli orari che lo comprendono già
function psComp(i) {
  if (!psOn(i)) return false;
  const { from, to } = psTimes(i);
  return lunchCovered(normTime(from) || "", normTime(to) || "");
}
function psHoursLabel(i) {
  const { from, to } = psTimes(i);
  if (!psOn(i)) return psLunch(i) ? `Pranzo ${LUNCH_TXT}` : "";
  if (!from && !to) return psLunch(i) ? "Tutto il giorno + pranzo" : "Tutto il giorno"; // V37b
  const nf = from ? normTime(from) : "", nt = to ? normTime(to) : "";
  if (psLunch(i) && nf !== null && nt !== null && !psComp(i)) return winsText(habitWindowsOf({ from: nf, to: nt }, true)); // «13–15 + 18–22»
  if (from && to) return `${from}–${to}`;
  if (from) return `dalle ${from}`;
  return `fino alle ${to}`;
}
// le fasce di un giorno dalla fascia scritta + pranzo, in ordine
const habitWindowsOf = (w, lunch) => (lunch ? [{ ...LUNCH }, w].sort((x, y) => winStart(x) - winStart(y)) : [w]);
function psRenderDays() {
  const pills = $("ps-daypills");
  pills.replaceChildren(...DAY_NAMES.map((d, i) => {
    const on = psOn(i);
    const b = el("button", "ps-day" + (on ? " on" : ""), PS_DAYS[i]);
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", capFirst(WEEKDAYS[i]));
    b.addEventListener("click", () => {
      const cb = psRow(i).querySelector('input[type="checkbox"]');
      cb.checked = !cb.checked;
      psRow(i).classList.toggle("off", !cb.checked);
      psRenderDays();
    });
    return b;
  }));
  // V37: seconda fila di pastiglie: pranzo 13–15 per giorno, indipendente dalla spunta del giorno
  $("ps-lunchpills").replaceChildren(...DAY_NAMES.map((d, i) => {
    const on = psLunch(i) || psComp(i); // V37b: sempre attivabile (orari che comprendono già 13–15 = acceso)
    const b = el("button", "ps-day ps-lunch-day" + (on ? " on" : ""), PS_DAYS[i]);
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", `Pranzo ${LUNCH_TXT} ${WEEKDAYS[i]}`);
    b.addEventListener("click", () => { psSetLunch(i, !psLunch(i)); psRenderDays(); });
    return b;
  }));
  const rows = DAY_NAMES.map((d, i) => i).filter((i) => psOn(i) || psLunch(i)).map((i) => {
    const r = el("button", "fs-row fs-pick set-line");
    r.type = "button";
    r.append(el("span", "fs-lbl", capFirst(WEEKDAYS[i])), el("span", "fs-val", psHoursLabel(i)), icon("chevron_right"));
    r.addEventListener("click", () => psOpenHours(i, r));
    return r;
  });
  if (!rows.length) { const e = el("div", "fs-row ps-none"); e.append(el("span", "fs-lbl", "Nessun giorno abituale")); rows.push(e); }
  $("ps-dayrows").replaceChildren(...rows);
}

// V37b: pastiglia «Pranzo 13–15» della seconda pagina (stato nella casella della riga nascosta), sempre attivabile.
function psSyncLunch() {
  if (psDay === null) return;
  const b = $("ps-lunch"), on = psComp(psDay) || psLunch(psDay);
  b.disabled = false;
  b.textContent = `${on ? "" : "+ "}Pranzo ${LUNCH_TXT}`;
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", String(on));
  // giorno non spuntato (solo pranzo): il «senza orari = tutto il giorno» non vale
  $("ps-hours-hint").textContent = !psOn(psDay) && psLunch(psDay) ? "Giorno non spuntato: libero solo a pranzo, 13–15. Scrivi un orario per aggiungere altre ore." : "Senza orari vale tutto il giorno tranne il pranzo. Si scrive anche a mano, per esempio 18.30.";
}
$("ps-lunch").addEventListener("click", () => { if (psDay === null) return; psSetLunch(psDay, !psLunch(psDay)); psSyncLunch(); });

// seconda pagina: orari di un giorno (stessi campi orario di prima, valore scritto nelle righe nascoste)
function psOpenHours(i, from) {
  psDay = i; psSubFrom = from;
  if (!psHoursUi) {
    const mk = (box, name, ph) => { const w = timeField(name); const inp = w.querySelector("input"); inp.placeholder = "—"; inp.id = `ps-${name}-in`; inp.setAttribute("aria-label", ph); $(box).replaceChildren(w); return inp; };
    const fi = mk("ps-from", "from", "Dalle"), ti = mk("ps-to", "to", "Fino alle");
    const push = () => {
      const [a, b] = psRow(psDay).querySelectorAll(".combo input");
      a.value = fi.value; b.value = ti.value;
      // V37: scrivere un orario spunta il giorno (un giorno solo-pranzo può non esserlo)
      if (fi.value || ti.value) { const cb = psRow(psDay).querySelector('input[type="checkbox"]'); cb.checked = true; psRow(psDay).classList.remove("off"); }
      psSyncLunch();
    };
    [fi, ti].forEach((x) => { x.addEventListener("input", push); x.addEventListener("change", push); });
    // «Tutto il giorno»: acceso = nessun orario; spento = compaiono Dalle e Fino alle (se vuoti, si propone dalle 18:00)
    $("ps-allday").addEventListener("change", () => {
      const on = $("ps-allday").checked;
      $("ps-hrows").hidden = on;
      if (on) { fi.value = ""; ti.value = ""; fi.classList.remove("invalid"); ti.classList.remove("invalid"); const cb = psRow(psDay).querySelector('input[type="checkbox"]'); cb.checked = true; psRow(psDay).classList.remove("off"); } // V37: «Tutto il giorno» spunta il giorno
      else if (!fi.value && !ti.value) fi.value = "18:00";
      push();
    });
    psHoursUi = { fi, ti };
  }
  const t = psTimes(i);
  psHoursUi.fi.value = t.from; psHoursUi.ti.value = t.to;
  psHoursUi.fi.classList.remove("invalid"); psHoursUi.ti.classList.remove("invalid");
  const all = psOn(i) && !t.from && !t.to; // V37: un giorno solo-pranzo (non spuntato) non è «tutto il giorno»
  $("ps-allday").checked = all; $("ps-hrows").hidden = all;
  psSyncLunch();
  $("ps-sub-title").textContent = capFirst(WEEKDAYS[i]);
  $("ps-sub-hours").hidden = false; $("ps-sub-stats").hidden = true;
  psShowPage(true);
}
// V13: «Statistiche ›» nella scheda: porta alle statistiche di quel giocatore (PC: chiude la scheda e apre il riquadro; telefono: foglio statistiche).
// Con modifiche non salvate si chiede prima.
$("ps-stats-open").addEventListener("click", async () => {
  const id = editingPlayerId;
  if (!id || !state.players.get(id)) return;
  if (colDirty() && !(await askLeave())) return;
  if ($("player-dialog").classList.contains("incol")) { colSnap = colSnapshot(); csShow(id); }
  else openPlayerStats(id);
});

// STATS v11: aggiornamento delle statistiche mentre la scheda è aperta (cuore, nuove partite), senza perdere il fuoco sul cuore premuto
function psRefreshStats() {
  if (csId && csRefresh()) return; // SIDEBAR v12: riquadro statistiche in colonna
  const dlg = $("player-dialog");
  const p = editingPlayerId ? state.players.get(editingPlayerId) : null;
  if (!dlg.open || !p) return;
  const keep = document.activeElement?.dataset?.fav;
  if (dlg.classList.contains("sv")) renderPlayerStats(p, $("sv-stats"), { onAdd: (b) => psOpenPicker(p.id, b) });
  // V13: nella scheda non ci sono più statistiche da aggiornare
  if (keep) dlg.querySelector(`.sk-heart[data-fav="${keep}"]`)?.focus({ preventScroll: true });
}
// scelta del compagno preferito: seconda pagina (nella scheda sostituisce le statistiche complete, che si ritrovano con ‹)
let psFavMode = false, psFavReturn = "main";
function psOpenPicker(pid, from) {
  psFavReturn = $("ps-sub-stats").hidden ? "main" : "stats";
  psFavMode = true; psDay = null;
  if ($("player-dialog").classList.contains("sv")) psSubFrom = from; // nella scheda il fuoco torna alla riga «Tutte le statistiche»
  const box = $("ps-sub-fav");
  box.replaceChildren(skPicker(pid, psBack));
  $("ps-sub-title").textContent = "Aggiungi compagno";
  $("ps-sub-hours").hidden = true; $("ps-sub-stats").hidden = true; box.hidden = false;
  psShowPage(true);
  $("ps-sub-fav").querySelector("input")?.focus({ preventScroll: true });
}
// STATS v11: vista «Statistiche giocatore» dalla lista (stesso foglio, pagina propria; «Modifica» apre la scheda)
function openPlayerStats(pid, from = null) {
  if (colMode()) return void csShow(pid, from); // SIDEBAR v12: al PC riquadro in colonna
  openPlayerStatsCore(pid);
}
function openPlayerStatsCore(pid) { // V13: la vista completa, al telefono nel foglio e al PC a colonna intera
  const p = state.players.get(pid);
  if (!p) return;
  editingPlayerId = pid; onPlayerCreated = null;
  const dlg = $("player-dialog");
  dlg.classList.add("sv");
  dlg.setAttribute("aria-labelledby", "sv-title");
  $("sv-title").textContent = fullName(p);
  psFavMode = false; $("ps-sub-fav").hidden = true; $("ps-sub-stats").hidden = true; $("ps-sub-hours").hidden = true;
  psShowPage(null, false);
  psRenderSummary(p, $("sv-summary"));
  renderPlayerStats(p, $("sv-stats"), { onAdd: (b) => psOpenPicker(p.id, b) });
  $("ps-page-stats").querySelector(".ps-body").scrollTop = 0;
  if (!dlg.open) { if (colEditing) dlg.show(); else dlg.showModal(); }
  if (!colEditing) document.activeElement?.blur?.();
}
$("sv-edit").addEventListener("click", () => { // V13: al PC si passa alla scheda nella stessa colonna; al telefono si richiude il foglio e si apre la scheda
  const id = editingPlayerId;
  if ($("player-dialog").classList.contains("incol")) { colOpenEdit(id); return; }
  $("player-dialog").close(); openPlayerDialog(id);
});
$("ps-cancel").addEventListener("click", () => { if ($("player-dialog").classList.contains("incol")) colTryClose(); else $("player-dialog").close(); }); // SIDEBAR v12
$("player-dialog").addEventListener("close", () => { $("player-dialog").classList.remove("sv"); });

// pagine: la seconda scorre da destra; a pagina chiusa il resto non si raggiunge con Tab
let psPage2 = false, psTimer = 0;
function psShowPage(two, animate = true) {
  if (two === null) two = false;
  psPage2 = two;
  clearTimeout(psTimer);
  const pages = $("ps-pages");
  const go = animate && !psReduced() && $("player-dialog").open;
  $("ps-page-main").inert = two; $("ps-page-stats").inert = two; $("ps-page-sub").inert = !two;
  pages.classList.toggle("p2", two);
  pages.classList.toggle("ps-anim", go);
  if (go) psTimer = setTimeout(() => pages.classList.remove("ps-anim"), 260);
  if (two) { $("ps-page-sub").querySelector(".ps-body").scrollTop = 0; }
  if (two) $("ps-back").focus({ preventScroll: true });
}
function psBack() {
  if (psFavMode) { // STATS v11: dalla scelta del compagno si torna alle statistiche (o alla vista da cui si è partiti)
    psFavMode = false; $("ps-sub-fav").hidden = true;
    if (psFavReturn === "stats") { $("ps-sub-title").textContent = "Statistiche"; $("ps-sub-stats").hidden = false; $("ps-sub-stats").parentElement.scrollTop = 0; $("ps-back").focus({ preventScroll: true }); return; }
    psShowPage(false);
    return;
  }
  if (psDay !== null && psHoursUi) { // orari non validi: resta qui con il messaggio
    const r = readRange(psHoursUi.fi.value, psHoursUi.ti.value, ` (${DAY_NAMES[psDay]})`);
    if (!r) return;
    psHoursUi.fi.value = r.from; psHoursUi.ti.value = r.to;
    const [a, b] = psRow(psDay).querySelectorAll(".combo input");
    a.value = r.from; b.value = r.to;
    psRenderDays();
  }
  psShowPage(false);
  const again = psSubFrom && psSubFrom.isConnected ? psSubFrom : ($("player-dialog").classList.contains("sv") ? null : $("ps-stats-open"));
  if (again) again.focus({ preventScroll: true });
}
$("ps-back").addEventListener("click", psBack);
$("ps-sub-done").addEventListener("click", psBack);
$("player-dialog").addEventListener("keydown", (e) => { // GIOCATORE v10: Esc sulla seconda pagina torna alla prima (fermato già qui, prima che il browser chiuda il foglio)
  if (e.key === "Escape" && psPage2 && !$("menu").matches(":popover-open")) { e.preventDefault(); e.stopPropagation(); psBack(); }
});
$("player-dialog").addEventListener("cancel", (e) => { if (psPage2) { e.preventDefault(); psBack(); } }); // Esc: prima si torna alla scheda

function psRenderAll(p) {
  psSyncSegs();
  psSetLevel(psLevel());
  syncAdatta();
  psRenderSummary(p);
  $("ps-stats-group").hidden = !p;
  psRenderDays();
  psSyncTel();
}

/* ---- V39: sezione «Situazione» della scheda: Normale · Assente · Infortunato · Fuori sede ----
 * Lo stato vive in `sit`; il campo nascosto name="situazione" ne tiene una copia JSON, così il controllo «modifiche non salvate» la vede.
 * Normale = nessun campo `situazione` sul giocatore (deleteField). giorni/orari/pranzo non si toccano. */
const SIT_TYPES = [["", "Normale"], ["assente", "Assente"], ["infortunato", "Infortunato"], ["fuori", "Fuori sede"]];
let sit = { tipo: "", dal: "", al: "", ric: null, ricontrolla: "", presenze: [] };
const sitBase = () => (sit.dal && sit.dal > todayStr ? sit.dal : todayStr); // «ricontrolla» conta da oggi, o dall'inizio se è ancora futuro
function sitLoad(p) {
  const s = p && p.situazione;
  sit = { tipo: (s && s.tipo) || "", dal: (s && s.dal) || "", al: (s && s.al) || "", ric: null, ricontrolla: (s && s.ricontrolla) || "",
    presenze: ((s && s.presenze) || []).map((r) => ({ dal: r.dal || "", al: r.al || "" })) };
  if (sit.tipo === "infortunato" && sit.ricontrolla) { const n = daysFrom(sitBase(), sit.ricontrolla); sit.ric = SIT_RECHECK.includes(n) ? n : null; }
  sitRender();
}
// il valore da salvare (null = Normale), senza controlli
function sitValue() {
  if (sit.tipo === "assente") return { tipo: "assente", dal: sit.dal, al: sit.al };
  if (sit.tipo === "infortunato") {
    const dal = sit.dal || todayStr;
    return { tipo: "infortunato", dal, ricontrolla: sit.ric ? fmt(addDays(parse(sitBase()), sit.ric)) : sit.ricontrolla || fmt(addDays(parse(todayStr), 14)) };
  }
  if (sit.tipo === "fuori") return { tipo: "fuori", presenze: sit.presenze.filter((r) => r.dal || r.al).map((r) => ({ dal: r.dal, al: r.al })) };
  return null;
}
const sitSync = () => { const f = $("player-form").elements.situazione; if (f) f.value = JSON.stringify(sitValue() || ""); };
// con messaggio e {ok:false} se qualcosa non va
function sitValidate() {
  const bad = (m) => { toast(m); return { ok: false }; };
  if (sit.tipo === "assente") {
    if (!sit.dal || !sit.al) return bad("Assente: scrivi da quando a quando");
    if (sit.al < sit.dal) return bad("Assente: la fine deve essere dopo l'inizio");
  }
  if (sit.tipo === "fuori") {
    for (const r of sit.presenze) {
      if ((r.dal || r.al) && !(r.dal && r.al)) return bad("Fuori sede: completa le date del periodo in cui c'è");
      if (r.dal && r.al && r.al < r.dal) return bad("Fuori sede: la fine del periodo deve essere dopo l'inizio");
    }
  }
  return { ok: true, value: sitValue() };
}
function sitDateField(label, value, onChange, min = "") {
  const row = el("label", "fs-row ps-field");
  const inp = Object.assign(el("input"), { type: "date", value: value || "" });
  if (min) inp.min = min;
  inp.addEventListener("input", () => onChange(inp.value));
  row.append(el("span", "fs-lbl", label), inp);
  return row;
}
function sitRender() {
  const seg = $("ps-sitseg");
  seg.replaceChildren(...SIT_TYPES.map(([v, lab]) => {
    const b = el("button", "ps-sitbtn" + (sit.tipo === v ? " on" : ""), lab);
    b.type = "button"; b.dataset.v = v;
    b.setAttribute("aria-pressed", String(sit.tipo === v));
    b.addEventListener("click", () => {
      if (sit.tipo === v) return;
      sit.tipo = v;
      if (v === "assente" && !sit.dal) sit.dal = todayStr;
      if (v === "infortunato") { if (!sit.dal) sit.dal = todayStr; if (!sit.ric && !sit.ricontrolla) sit.ric = 14; }
      sitRender();
    });
    return b;
  }));
  const body = $("ps-sit-body"), hint = $("ps-sit-hint");
  const rows = [];
  const upd = () => { sitSync(); sitHint(); };
  if (sit.tipo === "assente") {
    rows.push(sitDateField("Dal", sit.dal, (v) => { sit.dal = v; upd(); }), sitDateField("Al", sit.al, (v) => { sit.al = v; upd(); }, sit.dal));
  } else if (sit.tipo === "infortunato") {
    rows.push(sitDateField("Da", sit.dal, (v) => { sit.dal = v; upd(); }));
    const r = el("div", "fs-row ps-sit-ric");
    r.append(el("span", "fs-lbl", "Ricontrolla tra"));
    const pills = el("div", "ps-sitpills"); pills.setAttribute("role", "group"); pills.setAttribute("aria-label", "Ricontrolla tra");
    SIT_RECHECK.forEach((n) => {
      const b = el("button", "ps-sitpill" + (sit.ric === n ? " on" : ""), `${n} giorni`);
      b.type = "button"; b.setAttribute("aria-pressed", String(sit.ric === n));
      b.addEventListener("click", () => { sit.ric = n; sit.ricontrolla = ""; sitRender(); });
      pills.append(b);
    });
    r.append(pills);
    rows.push(r);
  } else if (sit.tipo === "fuori") {
    const head = el("div", "fs-row ps-sit-head");
    head.append(el("span", "fs-lbl", "Periodi in cui c'è"));
    rows.push(head);
    if (!sit.presenze.length) { const e = el("div", "fs-row ps-none"); e.append(el("span", "fs-lbl", "Nessun periodo in programma")); rows.push(e); }
    sit.presenze.forEach((per, i) => {
      const r = el("div", "fs-row ps-per");
      const mk = (key, label) => {
        const inp = Object.assign(el("input"), { type: "date", value: per[key] || "" });
        inp.setAttribute("aria-label", `${label} (periodo ${i + 1})`);
        inp.addEventListener("input", () => { per[key] = inp.value; upd(); });
        return inp;
      };
      r.append(el("span", "ps-per-l", "dal"), mk("dal", "C'è dal"), el("span", "ps-per-l", "al"), mk("al", "C'è fino al"),
        iconBtn("close", "Togli questo periodo", () => { sit.presenze.splice(i, 1); sitRender(); }, "sm"));
      rows.push(r);
    });
    const add = el("button", "fs-row fs-pick ps-sit-add");
    add.type = "button";
    add.append(icon("add"), el("span", "fs-lbl", "Aggiungi periodo"));
    add.addEventListener("click", () => { sit.presenze.push({ dal: "", al: "" }); sitRender(); const ins = $("ps-sit-body").querySelectorAll(".ps-per"); ins[ins.length - 1].querySelector("input").focus(); });
    rows.push(add);
    const back = el("button", "fs-row fs-pick ps-sit-back");
    back.type = "button";
    back.append(icon("undo"), el("span", "fs-lbl", "È tornato"), el("span", "fs-val", "Torna Normale"));
    back.addEventListener("click", sitBack);
    rows.push(back);
  }
  body.replaceChildren(...rows);
  $("ps-sit").classList.toggle("is-normal", !sit.tipo);
  sitSync(); sitHint();
}
function sitHint() {
  const h = $("ps-sit-hint");
  const t = { assente: "Nei giorni dell'assenza non viene consigliato. Dopo la data di fine torna normale da solo.",
    infortunato: `Non viene consigliato finché non lo segni guarito.${sit.tipo === "infortunato" ? ` Te lo richiedo il ${sitDM(sitValue().ricontrolla)}, nei promemoria.` : ""}`,
    fuori: "Negli altri giorni non viene consigliato. Una disponibilità segnata per un giorno vale sempre." }[sit.tipo] || "";
  h.textContent = t; h.hidden = !t;
}
// «È tornato»: torna Normale subito (si salva senza passare da «Salva»), con Annulla
async function sitBack() {
  const p = editingPlayerId ? state.players.get(editingPlayerId) : null;
  const prevDoc = p && p.situazione ? JSON.parse(JSON.stringify(p.situazione)) : null, prevForm = sitValue();
  const was = colDirty();
  if (prevDoc && !(await writeSituazione(p, null))) return;
  sitLoad(null);
  if (!was) colSnap = colSnapshot();
  const name = p ? p.nome : "Il giocatore";
  undoToast(`${name} è tornato: valgono di nuovo i suoi giorni abituali`, async () => {
    if (prevDoc) await writeSituazione(p, prevDoc);
    sitLoad({ situazione: prevForm });
    if (!was) colSnap = colSnapshot();
  });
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
    nickname: fd.get("nickname").trim(),
    note: fd.get("note").trim(),
    lato: fd.get("lato") || "",
  };
  // "si adatta" ha senso solo con un lato preferito (destra o sinistra)
  data.adatta = (data.lato === "D" || data.lato === "S") && fd.get("adatta") === "on";
  const habit = readAvailRows();
  if (!habit) return; // orari non validi: messaggio già mostrato
  Object.assign(data, habit);
  const sitR = sitValidate(); // V39
  if (!sitR.ok) return;
  if (sitR.value) data.situazione = sitR.value; else if (editingPlayerId) data.situazione = deleteField();
  if (data.telefono && !waNumber(data.telefono)) { toast("Numero di telefono non valido"); return; }
  if (!data.nome || !data.cognome) return;

  const old = editingPlayerId ? state.players.get(editingPlayerId) : null;
  if (old && old.sesso !== data.sesso && state.matches.some((m) => m.players.includes(old.id))) {
    toast("Per cambiare il sesso togli prima il giocatore dalle partite");
    return;
  }
  let newRef = null;
  const saved = await run(async () => {
    if (editingPlayerId) await updateDoc(doc(db, "players", editingPlayerId), data);
    else newRef = await addDoc(collection(db, "players"), { ...data, createdAt: serverTimestamp() });
  });
  if (!saved) return; // se fallisce resta aperta e mostra l'errore
  // squadre spuntate nel profilo: l'elenco dei componenti sta nella squadra
  const pid = editingPlayerId || newRef?.id;
  if (pid && !(await syncPlayerSquads(pid, readPlayerSquads()))) return;
  $("player-dialog").close();
  if (newRef && onPlayerCreated) onPlayerCreated(newRef.id);
  onPlayerCreated = null;
});

$("player-delete").addEventListener("click", async () => {
  const pid = editingPlayerId;
  const p = state.players.get(pid);
  if (!p) return;
  const sure = await confirmDialog({
    title: `Eliminare ${p.nome} ${p.cognome}?`,
    text: "Verrà tolto anche da partite, contattati e disponibilità. L'operazione non si può annullare.",
    okLabel: "Elimina", icon: "person_remove", danger: true,
  });
  if (!sure) return;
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
  if (!deleted) return;
  // e dalle squadre
  if (squadList().some((sq) => sq.members.includes(pid))) {
    await editSquads((teams) => Object.fromEntries(Object.entries(teams).map(([id, t]) => [id, { ...t, members: (t.members || []).filter((x) => x !== pid) }])));
  }
  $("player-dialog").close();
});

/* ===== SIDEBAR v12: al PC filtri, statistiche e scheda giocatore stanno dentro la colonna di destra =====
 * Si riusa lo stesso DOM: il foglio filtri e la scheda (<dialog>) vengono spostati nella colonna e aperti senza modale;
 * le statistiche hanno un riquadro proprio in cima. Al telefono nulla cambia (fogli dal basso). */
const colMode = () => !isMobile() && !dayDialog.open && !document.querySelector("dialog:modal");
const colReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function colFlash(box) { // dissolvenza + leggero scorrimento (CSS .col-in), niente con «riduci animazioni»
  if (colReduced()) return;
  box.classList.remove("col-in"); void box.offsetWidth; box.classList.add("col-in");
}
function colSetMode() {
  const panel = $("players-panel"), side = $("side-col");
  const stats = !$("col-stats").hidden, filt = filterSheet.open && filterSheet.classList.contains("incol");
  const fixed = stats || colEditing, was = side.classList.contains("m-fixed"); // V13: il pannello filtri non blocca più la colonna: scorre via con l'elenco
  panel.classList.toggle("m-stats", stats);
  panel.classList.toggle("m-filters", filt);
  side.classList.toggle("m-fixed", fixed);
  side.classList.toggle("m-edit", colEditing);
  if (!fixed && was && !colHold) side.scrollTop = colScroll;
}
// lo scorrimento della colonna si memorizza prima che compaia un riquadro e si ripristina quando non ne resta nessuno
function colSaveScroll() { const side = $("side-col"); if (!side.classList.contains("m-fixed")) colScroll = side.scrollTop; }
const colHome = (n) => ({ parent: n.parentNode, next: n.nextSibling });
const colPutBack = (n, h) => h.parent.insertBefore(n, h.next && h.next.isConnected && h.next.parentNode === h.parent ? h.next : null);
const colBlocked = () => !!document.querySelector("dialog:modal") || $("menu").matches(":popover-open");

/* --- C. pannello filtri in cima alla colonna --- */
const filtHome = colHome(filterSheet);
let cfScroll = 0;
function cfOpen() {
  colSaveScroll(); colHold = true;
  cfScroll = $("side-col").scrollTop; $("side-col").scrollTop = 0; // V13: il pannello compare in cima; alla chiusura si torna dov'era
  if (csOpen()) csClose({ focus: false });
  filterSheet.classList.remove("pop"); filterSheet.classList.add("incol");
  $("col-filters").append(filterSheet); $("col-filters").hidden = false;
  filterSheet.show();
  colHold = false; colSetMode(); colFlash($("col-filters"));
  $("fs-title").focus({ preventScroll: true });
  fsumUpdate();
}
function cfAfterClose() {
  if (!filterSheet.classList.contains("incol")) return;
  const hadFocus = filterSheet.contains(document.activeElement);
  filterSheet.classList.remove("incol");
  colPutBack(filterSheet, filtHome);
  $("col-filters").hidden = true;
  colSetMode();
  if (!$("side-col").classList.contains("m-fixed")) $("side-col").scrollTop = cfScroll;
  fsumUpdate();
  if (hadFocus) $("filter-toggle").focus({ preventScroll: true });
}

/* --- V13: riga riassunto dei filtri, appiccicata sotto la ricerca quando il pannello aperto è scorso fuori vista --- */
const fsumBox = $("fsum");
function fsumText() {
  const bits = [];
  const sx = { S: "SX", D: "DX" };
  if (state.filterSex) bits.push(state.filterSex === "M" ? "Uomini" : "Donne");
  if (state.filterSide) bits.push(sx[state.filterSide] || state.filterSide);
  if (state.filterDay !== "") bits.push(DAY_NAMES[Number(state.filterDay)]);
  if (state.filterMin !== "" || state.filterMax !== "") bits.push(state.filterMin !== "" && state.filterMax !== "" ? `Liv. ${state.filterMin}–${state.filterMax}` : state.filterMin !== "" ? `Liv. da ${state.filterMin}` : `Liv. fino a ${state.filterMax}`);
  if (state.filterLunch) bits.push("A pranzo"); // V37b
  if (state.filterSit) bits.push(state.filterSit === "ok" ? "Disponibili" : "Fuori o fermi"); // V39
  if (state.filterIdle) bits.push(`Fermi ${state.filterIdle === "14" ? "2" : "4"}+ sett.`);
  const sq = state.filterSquad && squadById(state.filterSquad);
  if (sq) bits.push(sq.name);
  if (state.freeDate) bits.push(`Liberi ${dayLabel(state.freeDate).toLowerCase()}`);
  const SORTS = { "name-desc": "nome Z–A", "level-desc": "livello ↓", "level-asc": "livello ↑", "games-desc": "partite ↓", "games-asc": "partite ↑", "last-desc": "ultima più lontana", "last-asc": "ultima più recente" }; // V51
  const txt = bits.length ? `Filtri: ${bits.join(" · ")}` : "";
  const sort = SORTS[state.sortBy] ? `Ordina: ${SORTS[state.sortBy]}` : "";
  return { on: !!(bits.length || sort), txt: [txt, sort].filter(Boolean).join(" · ") || "Nessun filtro" };
}
function fsumUpdate() {
  const open = filterSheet.open && filterSheet.classList.contains("incol");
  const f = fsumText();
  $("fsum-txt").textContent = f.txt; $("fsum-txt").title = f.txt;
  $("fsum-x").hidden = !f.on;
  let away = false;
  if (open) { // il pannello è «fuori vista» quando il suo fondo è sotto la ricerca appiccicata (la colonna è scorsa)
    const side = $("side-col").getBoundingClientRect(), r = $("col-filters").getBoundingClientRect();
    away = r.bottom < side.top + 64;
  }
  fsumBox.hidden = !away;
}
$("side-col").addEventListener("scroll", fsumUpdate, { passive: true });
addEventListener("resize", fsumUpdate);
$("fsum-edit").addEventListener("click", () => {
  $("side-col").scrollTo({ top: 0, behavior: colReduced() ? "auto" : "smooth" });
  $("fs-title").focus({ preventScroll: true });
});
$("fsum-x").addEventListener("click", () => { $("filter-reset").click(); });

/* --- A. riquadro statistiche --- */
const csBox = $("col-stats");
const csOpen = () => !csBox.hidden;
let csOrigin = null, csPicking = false, csPickScroll = 0;
function csMark() {
  let cur = null;
  $("players-list").querySelectorAll(".prow").forEach((r) => { const on = r.dataset.pid === csId; r.classList.toggle("cur", on); if (on) cur = r; });
  return cur;
}
function csReveal(row) { // porta la riga evidenziata in vista scorrendo solo l'elenco
  if (!row) return;
  const l = $("players-list"), lr = l.getBoundingClientRect(), rr = row.getBoundingClientRect();
  if (l.scrollHeight <= l.clientHeight + 1) return;
  if (rr.top < lr.top) l.scrollTop -= lr.top - rr.top; else if (rr.bottom > lr.bottom) l.scrollTop += rr.bottom - lr.bottom;
}
function csRender(reset) {
  const p = state.players.get(csId);
  if (!p) { csClose({ focus: false }); return; }
  $("cs-av").className = `pr-av ps-av sex-${p.sesso}`;
  $("cs-av").textContent = skInitials(p);
  $("cs-name").textContent = `${p.nome} ${p.cognome}`;
  const side = p.lato ? (p.lato === "X" ? "DX/SX" : p.lato === "D" ? "DX" : "SX") : "";
  { // V14: livello in grassetto e lato con ⇄ (come la lista), 0.875rem
    const meta = $("cs-meta"), sb = sideBadge(p, "cs-side");
    meta.replaceChildren();
    if (hasLevel(p)) meta.append(el("strong", "cs-lv", fmtLevel(p.livello)));
    if (hasLevel(p) && sb) meta.append(document.createTextNode(" · "));
    if (sb) meta.append(sb);
  }
  csBox.removeAttribute("aria-labelledby");
  csBox.setAttribute("aria-label", `Statistiche di ${fullName(p)}`);
  const wa = $("cs-wa"); wa.replaceChildren();
  if (waNumber(p.telefono)) { const w = waButton(p); w.classList.add("cs-wa-btn"); wa.append(w); }
  $("cs-edit").title = "Modifica"; $("cs-edit").setAttribute("aria-label", `Modifica ${fullName(p)}`); // V13: pulsante a sola icona
  const body = $("cs-body");
  csPicking = false;
  renderPlayerStats(p, body, { dense: true, onFull: () => colOpenFull(p.id) }); // V13: versione densa; i compagni stanno nella versione completa
  if (reset) body.scrollTop = 0;
}
function csRefresh() { // dati cambiati (cuore, partite…): si rifà il contenuto senza perdere scorrimento e fuoco
  if (!csOpen()) return false;
  if (!state.players.get(csId)) { csClose({ focus: false }); return true; }
  if (csPicking) return true;
  const body = $("cs-body"), top = body.scrollTop, keep = document.activeElement?.dataset?.fav, fk = document.activeElement?.dataset?.fk; // V14: data-fk = pulsanti del riquadro
  csRender(false);
  body.scrollTop = top;
  if (fk) body.querySelector(`[data-fk="${fk}"]`)?.focus({ preventScroll: true });
  if (keep) body.querySelector(`.sk-heart[data-fav="${keep}"]`)?.focus({ preventScroll: true });
  return true;
}
function csOpenPicker(pid) {
  csPicking = true; csPickScroll = $("cs-body").scrollTop;
  const back = el("button", "text-btn cs-back");
  back.type = "button"; back.append(icon("chevron_left"), document.createTextNode("Statistiche"));
  back.addEventListener("click", csPickBack);
  $("cs-body").replaceChildren(back, skPicker(pid, csPickBack));
  $("cs-body").scrollTop = 0;
  $("cs-body").querySelector("input")?.focus({ preventScroll: true });
}
function csPickBack() {
  if (!csPicking) return;
  csPicking = false; csRender(false); $("cs-body").scrollTop = csPickScroll;
}
async function csShow(pid, from = null, focus = true) {
  if (!state.players.get(pid)) return;
  if (colEditing && !(await colLeaveEdit())) return;
  const was = csOpen();
  colSaveScroll(); colHold = true;
  if (filterSheet.open && filterSheet.classList.contains("incol")) closeFilterSheet();
  const changed = csId !== pid;
  csId = pid;
  if (!was) csOrigin = from ? pid : null;
  csBox.hidden = false;
  if (!was || changed) csRender(true);
  colHold = false; colSetMode();
  if (!was) { colFlash(csBox); if (focus) $("cs-name").focus({ preventScroll: true }); }
  csReveal(csMark());
}
function csClose({ focus = true } = {}) {
  const was = csOpen(), org = csOrigin;
  csBox.hidden = true; csId = null; csPicking = false; csOrigin = null;
  $("players-list").querySelectorAll(".prow.cur").forEach((n) => n.classList.remove("cur"));
  colSetMode();
  if (was && focus && org) $("players-list").querySelector(`.prow[data-pid="${org}"] .pcard`)?.focus({ preventScroll: true });
}
$("cs-close").addEventListener("click", () => csClose());
$("cs-edit").addEventListener("click", () => { if (csId) openPlayerDialog(csId); });
// trascinare il giocatore dalla testata su una partita: stesso meccanismo della riga
$("cs-who").addEventListener("dragstart", (e) => { if (csId) startDrag(e, $("cs-who"), csId, { kind: "panel" }); });
$("cs-who").addEventListener("dragend", endDrag);
document.addEventListener("keydown", (e) => {
  if (!csOpen() || colEditing || colBlocked() || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target, field = t.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']");
  if (e.key === "Escape") {
    if (field && field.value) return; // prima si svuota il campo
    if (csPicking) { csPickBack(); return; }
    csClose(); e.preventDefault();
  } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !field && !t.closest?.("[role='menu'], .seg")) {
    const rows = [...$("players-list").querySelectorAll(".prow")];
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.dataset.pid === csId);
    const n = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    e.preventDefault();
    if (i !== n || i < 0) csShow(rows[n].dataset.pid);
  }
});

/* --- B. scheda Nuovo/Modifica a colonna intera --- */
const dlgHome = colHome($("player-dialog"));
let colRet = null, colSnap = "";
const colSnapshot = () => JSON.stringify([...$("player-form").elements].map((x) => (x.type === "checkbox" || x.type === "radio" ? x.checked : x.value))) + JSON.stringify(readPlayerSquads());
const colDirty = () => $("player-dialog").open && !$("player-dialog").classList.contains("sv") && colSnapshot() !== colSnap; // V13: vale anche al telefono
function askLeave() {
  const p = editingPlayerId ? state.players.get(editingPlayerId) : null;
  return confirmDialog({ title: "Lasciare senza salvare?", text: `Le modifiche ${p ? `a ${fullName(p)}` : "al nuovo giocatore"} non sono state salvate.`, okLabel: "Esci", cancelLabel: "Resta", icon: "edit_note", danger: true });
}
async function colLeaveEdit() { // per passare ad altro: chiede se ci sono modifiche, poi chiude la scheda senza tornare alle statistiche
  if (colDirty() && !(await askLeave())) return false;
  if (colRet) colRet.skip = true;
  $("player-dialog").close();
  return true;
}
async function colTryClose() {
  if (colDirty() && !(await askLeave())) return false;
  $("player-dialog").close();
  return true;
}
// V13: «Tutte le statistiche e i compagni»: versione completa a colonna intera (stessa scheda, vista statistiche); chiudendo si torna al riquadro
async function colOpenFull(pid) {
  const p = state.players.get(pid), dlg = $("player-dialog");
  if (!p || colEditing) return;
  colRet = { stats: pid, list: $("players-list").scrollTop, origin: null, pid, skip: false };
  colSaveScroll(); colHold = true; colEditing = true;
  csClose({ focus: false });
  colHold = false;
  $("col-card").append(dlg); $("col-card").hidden = false;
  dlg.classList.add("incol");
  $("ps-cancel-tx").textContent = "Giocatori"; $("sv-cancel-tx").textContent = "Giocatori";
  $("col-card").setAttribute("aria-label", `Statistiche di ${fullName(p)}`);
  colSetMode(); colFlash($("col-card"));
  openPlayerStatsCore(pid);
  $("sv-title").focus({ preventScroll: true });
}
async function colOpenEdit(pid, prefill, onCreated) {
  const dlg = $("player-dialog");
  if (colEditing && dlg.classList.contains("sv")) { // V13: dalla versione completa delle statistiche alla modifica dello stesso (o di un altro) giocatore
    $("col-card").setAttribute("aria-label", pid ? "Modifica giocatore" : "Nuovo giocatore");
    openPlayerDialogCore(pid, prefill, onCreated);
    return;
  }
  if (colEditing) {
    if (pid ? pid === editingPlayerId : (!editingPlayerId && !prefill)) { $("player-dialog-title").focus({ preventScroll: true }); return; }
    if (colDirty() && !(await askLeave())) return;
    openPlayerDialogCore(pid, prefill, onCreated); // un altro giocatore nella stessa scheda
    colSnap = colSnapshot();
    return;
  }
  colRet = { stats: csOpen() ? csId : null, list: $("players-list").scrollTop, origin: document.activeElement, pid, skip: false };
  colSaveScroll(); colHold = true; colEditing = true;
  if (filterSheet.open && filterSheet.classList.contains("incol")) closeFilterSheet();
  if (csOpen()) csClose({ focus: false });
  colHold = false;
  $("col-card").append(dlg); $("col-card").hidden = false;
  dlg.classList.add("incol");
  $("ps-cancel-tx").textContent = "Giocatori";
  $("col-card").setAttribute("aria-label", pid ? "Modifica giocatore" : "Nuovo giocatore");
  colSetMode(); colFlash($("col-card"));
  openPlayerDialogCore(pid, prefill, onCreated);
  colSnap = colSnapshot();
}
$("player-dialog").addEventListener("close", () => {
  const dlg = $("player-dialog");
  if (!dlg.classList.contains("incol")) return;
  const r = colRet || {};
  dlg.classList.remove("incol"); colEditing = false;
  colPutBack(dlg, dlgHome);
  $("col-card").hidden = true;
  $("ps-cancel-tx").textContent = "Annulla"; $("sv-cancel-tx").textContent = "Chiudi";
  colSetMode();
  $("players-list").scrollTop = 0;
  colRet = null;
  if (r.skip) return;
  if (r.stats && state.players.get(r.stats)) { csShow(r.stats).then(() => { $("players-list").scrollTop = r.list || 0; csReveal(csMark()); }); return; }
  const back = (r.origin && r.origin.isConnected && r.origin) || (r.pid && $("players-list").querySelector(`.prow[data-pid="${r.pid}"] .pcard`)) || (!r.pid && $("add-player"));
  back?.focus?.({ preventScroll: true });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !colEditing || colBlocked() || e.defaultPrevented) return;
  const dlg = $("player-dialog");
  if (!dlg.contains(e.target) && e.target !== document.body) return;
  e.preventDefault();
  if (psPage2) psBack(); else colTryClose();
});

/* ------------------------------------------------------------------ *
 *  Dialog: partita
 * ------------------------------------------------------------------ */
let editingMatch = null;
let matchDate = null;

// Orari di inizio selezionabili: ogni 30 minuti dalle 14:00 alle 22:00 (l'ultima partita finisce alle 23:30)
const SLOT_FIRST = 14 * 60, SLOT_LAST = 22 * 60, SLOT_STEP = 30, SLOT_DEFAULT = "18:00";
const fromMin = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
let timeSlots = [];
const timeInput = $("time-input");
function setMatchTime(t) {
  timeInput.value = t;
  timeInput.classList.remove("invalid");
}
// Orario scritto a mano → "HH:MM" (accetta 18, 930, 1830, 18.30, 18:30, 18h30); null se non valido
function normTime(s) {
  const m = String(s || "").trim().replace(/[.,h\s]+/gi, ":").match(/^(\d{1,2})(?::?(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2] || 0);
  return h > 23 || mi > 59 ? null : `${pad(h)}:${pad(mi)}`;
}
timeInput.addEventListener("blur", () => {
  const t = normTime(timeInput.value);
  if (t) setMatchTime(t); else timeInput.classList.toggle("invalid", timeInput.value.trim() !== "");
});
timeInput.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); $("time-btn").click(); } });
function fillTimeSlots(current) {
  timeSlots = [];
  for (let n = SLOT_FIRST; n <= SLOT_LAST; n += SLOT_STEP) timeSlots.push(fromMin(n));
  // una partita già salvata con un orario fuori elenco (es. 18:15) resta selezionabile
  if (current && !timeSlots.includes(current)) timeSlots.push(current), timeSlots.sort();
  setMatchTime(current || SLOT_DEFAULT);
}
// Elenco orari a comparsa (stile mat-select): alto poche voci, si scorre, parte dall'orario scelto
$("time-btn").addEventListener("click", (e) => {
  e.preventDefault();
  const cur = normTime(timeInput.value);
  // si apre sull'orario scritto o, se non è in elenco, su quello più vicino
  let near = 0;
  if (cur) timeSlots.forEach((t, i) => { if (Math.abs(toMin(t) - toMin(cur)) < Math.abs(toMin(timeSlots[near]) - toMin(cur))) near = i; });
  openMenu($("time-field"), timeSlots.map((t) => ({
    checked: t === cur, label: t, onClick: () => { setMatchTime(t); timeInput.focus(); },
  })), { cls: "scroll", align: "left", selected: near, title: "Orario" });
});

// V31: tipo = tre pulsanti (radio con lo stesso nome «type»); sotto, in piccolo, chi serve
const TYPE_HINT = { M: "4 uomini", X: "2 uomini + 2 donne", F: "4 donne" };
function syncTypeHint() { $("type-hint").textContent = TYPE_HINT[$("match-form").elements.type.value] || ""; }
$("type-seg").addEventListener("change", syncTypeHint);
// V32: giorno della partita nuova. Base = i prossimi 10 giorni da oggi (senza domenica), sempre uguale;
// mdExtra = una data scelta fuori dalla fila («Altra data» o letta da un messaggio)
let mdBase = [], mdExtra = null, mdFrom = null;
const fmtMdMonth = new Intl.DateTimeFormat("it-IT", { month: "short" });
function setMatchDay(date) {
  matchDate = date;
  $("match-dialog-date").textContent = capFirst(fmtLong.format(parse(date)));
}
function renderMatchDays(focusSel) {
  const box = $("md-days");
  const sel = matchDate;
  const dates = mdExtra ? [...mdBase, mdExtra] : [...mdBase];
  const items = dates.map((date) => {
    const d = parse(date), extra = date === mdExtra;
    const lab = el("label", "md-opt" + (date === todayStr ? " today" : "") + (date < todayStr ? " past" : "") + (extra ? " extra" : ""));
    const inp = el("input"); inp.type = "radio"; inp.name = "mday"; inp.value = date; inp.checked = date === sel;
    inp.setAttribute("aria-label", capFirst(fmtLong.format(d)) + (date === todayStr ? " (oggi)" : ""));
    inp.addEventListener("change", () => { if (inp.checked) setMatchDay(date); syncMatchDayMessage(); });
    lab.append(inp, el("span", "md-face", "")); 
    const face = lab.lastChild;
    face.append(el("span", "md-wd", fmtWeekday.format(d).replace(".", "")), el("span", "md-num", extra ? `${d.getDate()} ${fmtMdMonth.format(d).replace(".", "")}` : String(d.getDate())));
    return lab;
  });
  const other = el("button", "md-other"); other.type = "button";
  other.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">calendar_month</span>Altra data';
  other.addEventListener("click", () => {
    const i = $("md-other"); i.value = matchDate;
    try { i.showPicker(); } catch { i.focus(); i.click(); }
  });
  box.replaceChildren(...items, other);
  if (focusSel) box.querySelector("input:checked")?.focus();
}
// porta la pastiglia scelta in vista (scorrimento solo orizzontale, senza muovere il dialog)
function scrollMatchDayIntoView() {
  const box = $("md-days"), on = box.querySelector("input:checked")?.parentElement;
  if (!on) return;
  if (box.scrollWidth <= box.clientWidth + 1) { box.scrollLeft = 0; return; } // la fila entra tutta: niente scorrimento
  box.scrollLeft = Math.max(0, on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2);
}
// un giorno qualsiasi (da «Altra data» o dal messaggio): nella fila se c'è, se no come pastiglia in più
function pickMatchDay(date, focusSel = false) {
  if (!date) return;
  setMatchDay(date);
  if (!mdBase.includes(date)) mdExtra = date;
  renderMatchDays(focusSel);
  scrollMatchDayIntoView();
}
function syncMatchDayMessage() { if (mmParse) renderMatchMessage(); }
$("md-other").addEventListener("change", (e) => {
  const v = e.target.value;
  if (!v) return;
  if (parse(v).getDay() === 0) { toast("La domenica non c'è: scegli un altro giorno"); return; }
  pickMatchDay(v, true); syncMatchDayMessage();
});
function openMatchDialog(date, m = null, opts = {}) {
  editingMatch = m;
  matchDate = date;
  mdFrom = opts.from || null; // V32: "open" = da «Da fare», altrimenti dalla settimana
  const f = $("match-form");
  f.reset();
  $("match-dialog-title").textContent = m ? "Modifica partita" : "Nuova partita";
  $("match-dialog-date").textContent = capFirst(fmtLong.format(parse(date))); // V31
  $("match-delete").hidden = !m;
  // V32: solo partita nuova; in modifica il giorno resta testo
  mdExtra = null;
  $("md-day").hidden = !!m;
  if (!m) {
    // V32: la fila è sempre la stessa: i prossimi 10 giorni da oggi, senza la domenica (non c'è)
    mdBase = Array.from({ length: 12 }, (_, i) => addDays(parse(todayStr), i)).filter((d) => d.getDay() !== 0).slice(0, 10).map(fmt);
    // V32b: la domenica non c'è (es. «+» da Da fare di domenica): si parte dal primo giorno della fila
    if (parse(date).getDay() === 0) { date = mdBase.find((x) => x > date) || mdBase[0]; setMatchDay(date); }
    if (!mdBase.includes(date)) mdExtra = date;
    renderMatchDays(false);
  }
  fillTimeSlots(m ? m.time : null);
  if (m) f.elements.type.value = m.type;
  syncTypeHint();
  // lettura da messaggio: solo per una partita nuova, chiusa all'apertura
  mmParse = null;
  $("mm-open").hidden = !!m;
  $("mm-box").hidden = true;
  $("mm-text").value = "";
  $("mm-result").hidden = true;
  $("match-save").textContent = "Salva";
  $("match-dialog").showModal();
  if (!m) scrollMatchDayIntoView();
}

$("match-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (mmParse && !editingMatch) { await applyMatchMessage(); return; }
  const fd = new FormData(e.target);
  const time = normTime(fd.get("time"));
  const type = fd.get("type");
  if (!time) { timeInput.classList.add("invalid"); toast("Orario non valido: scrivilo come 18:30"); return; }
  setMatchTime(time);

  if (!editingMatch) {
    let ref = null;
    const created = await run(async () => {
      ref = await addDoc(collection(db, "matches"), {
        date: matchDate, time, type, players: [], contacted: [],
        createdAt: serverTimestamp(), createdBy: auth.currentUser.email,
      });
    });
    if (!created) return;
    // V32: data fuori dalla settimana mostrata → la settimana va lì (da «Da fare» si resta dove si è)
    if (mdFrom !== "open" && !weekDates().includes(matchDate)) openMatchWeek({ id: ref.id, date: matchDate });
    else selectNewMatch(ref.id); // pronta da riempire: il pannello mostra subito i compatibili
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
      const clash = allMatches().find((o) => o.id !== m.id && o.date === m.date &&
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

/* ------------------------------------------------------------------ *
 *  Partita da un messaggio incollato
 *  Va bene il messaggio che l'app copia per WhatsApp ("🟢 PARTITA APERTA",
 *  "📅 Giovedì 3 dicembre 2026", "🕙 Ore 19:30", "👥 Partita mista", "🎾 Nome
 *  Cognome", "🆚"…) ma anche uno scritto a mano: giorno e ora, poi un nome per riga.
 *  Se in quel giorno e a quell'ora c'è già una partita (o una dello stesso giorno con
 *  almeno due dei giocatori del messaggio) si aggiorna: entra chi manca, esce chi
 *  non è più nel messaggio. Altrimenti se ne crea una nuova con quei giocatori.
 * ------------------------------------------------------------------ */
let mmParse = null;          // risultato della lettura (null = finestra normale)
let mmKeep = new Set();      // giocatori che il messaggio toglierebbe ma si è scelto di tenere

function parseMatchMessage(text) {
  const raw = String(text).replace(/[​-‏⁠-⁤﻿­]/g, "").replace(/\r/g, "");
  const monthNames = Object.keys(MONTHS_RE).join("|");
  const headRe = new RegExp(`\\b([01]?\\d|2[0-3])[:.][0-5]\\d\\b|\\b(oggi|domani|dopodomani|ore|stasera|stamattina|stamani|stanotte|domattina|prossim[oa])\\b|\\b(questa\\s+(sera|mattina)|questo\\s+pomeriggio)\\b|\\b(tra|fra)\\s+(\\d{1,2}|un|uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci)\\s+giorn[oi]\\b|\\b(lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica)\\b|\\b\\d{1,2}\\s+(${monthNames})\\b|\\b\\d{1,2}\\/\\d{1,2}\\b`);
  let type = null;
  const head = [], groups = [[]];
  raw.split("\n").forEach((line) => {
    if (/🆚/u.test(line) || /^\W*(vs\.?|contro)\W*$/i.test(line)) { groups.push([]); return; }
    // via emoji, elenchi puntati e formattazione di WhatsApp (*grassetto*, _corsivo_)
    const l = line.replace(/[*_~]/g, "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}.)]+$/u, "").trim();
    if (!l) return;
    const n = normText(l);
    if (/\bpartita (aperta|chiusa|completa)\b/.test(n) || /\bcerchiamo\b|\bmanca(no)?\b|\bposti? liber/.test(n)) return;
    const tm = n.match(/\b(mist[ao]|maschile|femminile)\b/);
    if (tm && !headRe.test(n) && n.split(" ").length <= 3) { type = tm[1].startsWith("mist") ? "X" : tm[1] === "maschile" ? "M" : "F"; return; }
    if (tm) type = tm[1].startsWith("mist") ? "X" : tm[1] === "maschile" ? "M" : "F";
    if (headRe.test(n) && !groups.some((g) => g.length)) head.push(l.replace(/\b(partita|mist[ao]|maschile|femminile)\b/gi, " "));
    else groups[groups.length - 1].push(l);
  });
  const names = groups.flat();
  const r = parseTrainingMessage([head.join(" "), ...names].filter(Boolean).join("\n"));
  r.type = type;
  // coppie: due nomi prima di "🆚" e due dopo
  r.teams = null;
  if (groups.length === 2 && groups[0].length && groups[1].length) {
    const a = parseTrainingMessage(groups[0].join("\n")).matched, b = parseTrainingMessage(groups[1].join("\n")).matched;
    if (a.length === 2 && b.length === 2) r.teams = { A: a, B: b };
  }
  return r;
}

// Cosa succederebbe salvando: partita trovata (o nuova), chi entra, chi esce, chi non può entrare
function matchMessagePlan() {
  const r = mmParse;
  const date = matchDate;
  const time = normTime(timeInput.value);
  const type = $("match-form").elements.type.value;
  const wanted = [...new Set(r.matched)];
  const games = allMatches().filter((m) => m.date === date);
  let target = time ? games.find((m) => m.time === time) : null;
  if (!target && wanted.length >= 2) target = games.find((m) => m.players.filter((id) => wanted.includes(id)).length >= 2) || null;
  const removed = target ? target.players.filter((id) => !wanted.includes(id)) : [];
  const out = removed.filter((id) => !mmKeep.has(id));
  const base = target ? target.players.filter((id) => !out.includes(id)) : [];
  const virt = { id: target ? target.id : "__nuova", date, time: target ? target.time : time, type, players: [...base], contacted: [] };
  const added = [], refused = [];
  let baseBad = "";
  const need = TYPES[type].need, cnt = sexCount(base);
  if (cnt.M > need.M || cnt.F > need.F) baseBad = `Chi resta in partita non è compatibile con una partita ${TYPES[type].label.toLowerCase()}`;
  wanted.filter((id) => !base.includes(id)).forEach((id) => {
    const c = time ? checkJoin(id, virt) : { ok: true };
    if (c.ok) { virt.players.push(id); added.push(id); } else refused.push({ id, reason: c.reason });
  });
  const already = target ? wanted.filter((id) => base.includes(id)) : [];
  return { target, date, time, type, added, removed, out, refused, already, final: virt.players, baseBad };
}

function readMatchMessage() {
  const text = $("mm-text").value;
  if (!text.trim()) { toast("Incolla prima il messaggio della partita"); return; }
  const r = parseMatchMessage(text);
  mmParse = r;
  mmKeep = new Set();
  if (r.date) pickMatchDay(r.date); // V32: la fila si allinea alla data del messaggio
  if (r.time) { timeInput.value = r.time; timeInput.classList.remove("invalid"); }
  // tipo: dal messaggio, se no quello della partita trovata, se no dai giocatori (tutte donne = femminile…)
  const f = $("match-form").elements;
  if (r.type) f.type.value = r.type;
  else {
    const found = matchMessagePlan().target;
    if (found) f.type.value = found.type;
    else {
      const c = sexCount(r.matched);
      f.type.value = c.F && !c.M ? "F" : c.F && c.M ? "X" : "M";
    }
  }
  // gli indecisi tra due giocatori o sconosciuti: chi esce si tiene finché non si è scelto
  if (r.ambiguous.length || r.unknown.length) {
    const p = matchMessagePlan();
    p.removed.forEach((id) => mmKeep.add(id));
  }
  syncTypeHint(); // V31
  renderMatchMessage();
}

function renderMatchMessage() {
  const box = $("mm-result");
  if (!mmParse) { box.hidden = true; return; }
  const p = matchMessagePlan();
  const r = mmParse;
  const name = (id) => fullName(state.players.get(id));
  const parts = [];
  const sum = el("p", "tr-parse-sum");
  if (p.target) {
    sum.append(icon("sync"), document.createTextNode(`C'è già: ${dayLabel(p.date).toLowerCase()} alle ${p.target.time}, ${seats(p.target)}/4. Salvando si aggiorna.`));
  } else {
    sum.append(icon("add_circle"), document.createTextNode(`Partita nuova: ${dayLabel(p.date).toLowerCase()}${p.time ? ` alle ${p.time}` : ""}, ${p.final.length}/4.`));
  }
  parts.push(sum);
  if (!r.date) parts.push(el("p", "mm-note", "Il giorno non è nel messaggio: resta quello della finestra."));
  if (p.target && p.time && p.target.time !== p.time) parts.push(el("p", "mm-note", `Riconosciuta dai giocatori: l'orario resta ${p.target.time}.`));
  if (p.baseBad) parts.push(el("p", "mm-note warn", p.baseBad));
  const row = (label, ids, cls, onClick, title) => {
    if (!ids.length) return;
    const rw = el("div", "tr-parse-row");
    rw.append(el("span", "tr-parse-tok", label));
    ids.forEach((x) => {
      const id = typeof x === "string" ? x : x.id;
      const b = el("button", `tr-pick ${typeof cls === "function" ? cls(id) : cls}`, name(id));
      b.type = "button";
      if (typeof x !== "string") b.title = `${x.reason} (tocca per leggerlo)`;
      else if (title) b.title = title(id);
      if (onClick) b.addEventListener("click", () => onClick(id)); else b.disabled = true;
      rw.append(b);
    });
    parts.push(rw);
  };
  row("Entrano:", p.added, "in");
  row("Già dentro:", p.already, "same");
  row("Escono:", p.removed, (id) => (mmKeep.has(id) ? "keep" : "out"), (id) => { mmKeep.has(id) ? mmKeep.delete(id) : mmKeep.add(id); renderMatchMessage(); },
    (id) => (mmKeep.has(id) ? "Resta in partita: tocca per toglierlo" : "Esce dalla partita: tocca per tenerlo"));
  row("Non entrano:", p.refused, "unknown", (id) => { const x = p.refused.find((y) => y.id === id); toast(`${fullName(state.players.get(id))}: ${x.reason.charAt(0).toLowerCase()}${x.reason.slice(1)}`, 4000); });
  r.ambiguous.forEach((a) => {
    const rw = el("div", "tr-parse-row");
    rw.append(el("span", "tr-parse-tok", `"${a.token}" è:`));
    a.cands.forEach((id) => {
      const b = el("button", "tr-pick", name(id));
      b.type = "button";
      b.addEventListener("click", () => {
        r.matched.push(id);
        r.ambiguous = r.ambiguous.filter((x) => x !== a);
        if (!r.ambiguous.length && !r.unknown.length) mmKeep = new Set();
        renderMatchMessage();
      });
      rw.append(b);
    });
    parts.push(rw);
  });
  if (r.unknown.length) {
    const rw = el("div", "tr-parse-row");
    rw.append(el("span", "tr-parse-tok", "Non trovati:"));
    r.unknown.forEach((tok) => { const b = el("button", "tr-pick unknown", tok); b.type = "button"; b.disabled = true; rw.append(b); });
    parts.push(rw);
  }
  if (!r.matched.length && !r.ambiguous.length) parts.push(el("p", "mm-note", "Nessun giocatore riconosciuto nel messaggio."));
  box.replaceChildren(...parts);
  box.hidden = false;
  $("match-save").textContent = p.target ? "Aggiorna partita" : "Crea partita";
  $("match-dialog-title").textContent = p.target ? "Aggiorna partita" : "Nuova partita";
}

async function applyMatchMessage() {
  const p = matchMessagePlan();
  if (!p.time) { timeInput.classList.add("invalid"); toast("Orario non valido: scrivilo come 18:30"); return; }
  if (p.baseBad) { toast(p.baseBad); return; }
  if (mmParse.ambiguous.length) { toast("Scegli prima chi è chi tra i nomi uguali"); return; }
  setMatchTime(p.time);
  const r = mmParse;
  const b = writeBatch(db);
  // chi entra: segnato disponibile quel giorno, come quando lo si trascina in partita
  p.added.forEach((pid) => { const cur = rawAvail(p.date, pid); if (!cur || cur.status !== "available") bSetAvail(b, p.date, pid, "available", "keep"); });
  const teamsOk = r.teams && [...r.teams.A, ...r.teams.B].every((id) => p.final.includes(id)) && p.final.length === 4;
  let ref;
  if (p.target) {
    const m = p.target;
    const before = { players: [...m.players], type: m.type, teams: { ...(m.teams || {}) }, contacted: [...m.contacted] };
    const upd = { players: p.final, type: p.type, contacted: m.contacted.filter((id) => !p.final.includes(id)) };
    if (teamsOk) upd.teams = Object.fromEntries([...r.teams.A.map((id) => [id, "A"]), ...r.teams.B.map((id) => [id, "B"])]);
    else p.out.forEach((id) => { upd[`teams.${id}`] = deleteField(); });
    b.update(matchRef(m.id), upd);
    if (!(await run(() => b.commit()))) return;
    $("match-dialog").close();
    const bits = [p.added.length && `${p.added.length} entra${p.added.length === 1 ? "" : "no"}`, p.out.length && `${p.out.length} esc${p.out.length === 1 ? "e" : "ono"}`].filter(Boolean);
    undoToast(`Partita delle ${m.time} aggiornata${bits.length ? `: ${bits.join(", ")}` : ", nessun cambio"}`,
      () => updateDoc(matchRef(m.id), before));
    ref = { id: m.id };
  } else {
    ref = doc(collection(db, "matches"));
    const data = { date: p.date, time: p.time, type: p.type, players: p.final, contacted: [], createdAt: serverTimestamp(), createdBy: auth.currentUser.email };
    if (teamsOk) data.teams = Object.fromEntries([...r.teams.A.map((id) => [id, "A"]), ...r.teams.B.map((id) => [id, "B"])]);
    b.set(ref, data);
    if (!(await run(() => b.commit()))) return;
    $("match-dialog").close();
    toast(`Partita creata: ${dayLabel(p.date).toLowerCase()} alle ${p.time}, ${p.final.length}/4${p.refused.length ? ` (${p.refused.length} non entra${p.refused.length === 1 ? "" : "no"})` : ""}`, 4000);
  }
  if (p.refused.length && p.target) toast(`${p.refused.map((x) => fullName(state.players.get(x.id))).join(", ")}: ${p.refused[0].reason.toLowerCase()}`, 5000);
  openMatchWeek({ id: ref.id, date: p.date }); // anche in un'altra settimana: il tabellone ci va e la seleziona
}

$("mm-open").addEventListener("click", () => {
  $("mm-open").hidden = true;
  $("mm-box").hidden = false;
  $("mm-text").focus();
});
$("mm-paste").addEventListener("click", async () => {
  try {
    const txt = await navigator.clipboard.readText();
    if (txt) { $("mm-text").value = txt; readMatchMessage(); }
  } catch { toast("Non riesco a leggere gli appunti: incolla il messaggio nel riquadro (tieni premuto › Incolla)"); }
});
$("mm-read").addEventListener("click", () => readMatchMessage());
// cambiando orario o tipo a mano si ricalcola (può diventare un'altra partita)
timeInput.addEventListener("input", () => { if (mmParse) renderMatchMessage(); });
$("type-seg").addEventListener("change", () => { if (mmParse) renderMatchMessage(); }); // V31: radio

// Seleziona la partita appena creata e la porta in vista. Se Firestore non l'ha ancora
// consegnata, la selezione avviene all'arrivo dei dati (vedi subscribeWeek).
// porta il tabellone alla settimana della partita e la seleziona
function openMatchWeek(m) {
  if (!weekDates().includes(m.date)) {
    state.weekStart = weekStartOf(parse(m.date));
    state.selectedMatchId = null;
    state.panelDay = null;
    if (state.focusDay && !isMobile()) state.focusDay = null; // V25
    subscribeWeek();
  }
  state.mobileDay = m.date;
  selectNewMatch(m.id);
}
function selectNewMatch(id) {
  if (!matchById(id)) { state.pendingSelectId = id; return; }
  state.pendingSelectId = null;
  state.selectedMatchId = isMobile() ? null : id; // V28: al telefono la partita nuova si porta in vista, non si seleziona
  { const nm = matchById(id); if (state.focusDay && !isMobile() && nm && nm.date !== state.focusDay) state.focusDay = nm.date; } // V25: la partita creata in un altro giorno porta l'agenda lì
  render();
  requestAnimationFrame(() => {
    const host = dayDialog.open ? $("day-view") : $("days");
    const card = host.querySelector(`[data-id="${id}"]`);
    if (card) card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (state.pendingNoteId === id) {
      state.pendingNoteId = null;
      const m = matchById(id);
      if (card) { card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash"); }
      if (m && m.nota) openNoteDialog(m);
    }
  });
}

/* Finestra di conferma (stile Material) al posto di confirm() del browser.
 * Restituisce una Promise: true = confermato, false = annullato (anche con Esc o clic fuori). */
function confirmDialog({ title, text, okLabel = "Conferma", cancelLabel = "Annulla", icon: ic = "help", danger = false }) {
  const d = $("confirm-dialog");
  $("confirm-icon").textContent = ic;
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text || "";
  const ok = $("confirm-ok");
  ok.textContent = okLabel;
  d.querySelector('button[value="cancel"]').textContent = cancelLabel; // SIDEBAR v12
  ok.classList.toggle("danger-filled", danger);
  d.classList.toggle("danger", danger);
  d.returnValue = "";
  d.showModal();
  // azione distruttiva: il fuoco va su Annulla, così Invio non elimina per sbaglio
  (danger ? d.querySelector('button[value="cancel"]') : ok).focus();
  return new Promise((resolve) => d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true }));
}
$("confirm-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// Elimina una partita dopo conferma (dal menu ⋮ o dalla finestra di modifica); true se eliminata
// Eliminazione immediata, con "Annulla" per 8 secondi (la partita torna con lo stesso id)
async function deleteMatch(m) {
  const t = TYPES[m.type] || TYPES.X;
  const { id, ...data } = m;
  const wasSelected = state.selectedMatchId === id;
  if (wasSelected) state.selectedMatchId = null;
  const removed = await run(() => deleteDoc(matchRef(id)));
  if (!removed) return false;
  const day = fmtLong.format(parse(m.date));
  undoToast(`Partita ${t.adj} delle ${m.time} di ${day} eliminata`, async () => {
    // chi nel frattempo è finito in un'altra partita sovrapposta non può tornare in questa
    const start = toMin(m.time);
    const busy = (pid) => state.matches.some((o) => o.date === m.date && o.players.includes(pid) &&
      Math.abs(toMin(o.time) - start) < MATCH_MIN);
    const left = data.players.filter(busy);
    await setDoc(matchRef(id), { ...data, players: data.players.filter((pid) => !busy(pid)) });
    if (wasSelected) { state.selectedMatchId = id; render(); }
    if (!left.length) return null;
    const names = left.map((pid) => fullName(state.players.get(pid))).join(", ");
    return `Partita ripristinata senza ${names}: ${left.length === 1 ? "è già" : "sono già"} in un'altra partita a quell'ora`;
  });
  return true;
}
$("match-delete").addEventListener("click", async () => {
  if (editingMatch && await deleteMatch(editingMatch)) $("match-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Dialog: stato del giocatore nel giorno
 * ------------------------------------------------------------------ */
let statusCtx = null;
// V31: lo stato è un gruppo di tre radio (stesso nome «status»: FormData e .value restano quelli di prima)
const statusVal = () => $("status-form").elements.status.value;
function toggleTimes() { $("status-times").hidden = statusVal() !== "available"; }
const stRange = () => { const f = $("status-form").elements; return { from: f.from ? f.from.value.trim() : "", to: f.to ? f.to.value.trim() : "" }; };
// V31: pastiglie rapide «Tutto il giorno» / «Come di solito»: accese quando i campi coincidono
// V37b: + «+ Pranzo 13–15» (stLunch = pranzo: true oltre alla fascia). stAll = «tutto il giorno» scelto apposta: tutto il giorno TRANNE il pranzo;
// con stLunch = tutto il giorno compreso il pranzo (fascia vuota + pranzo: true). Il «solo pranzo» è la fascia scritta 13:00–15:00, senza pranzo: true.
let stLunch = false, stAll = false;
const lunchCovered = (nf, nt) => !!(nf || nt) && (!nf || toMin(nf) <= toMin(LUNCH.from)) && (!nt || toMin(nt) >= toMin(LUNCH.to)); // la fascia scritta comprende già 13–15
function syncStatusPills() {
  if (!statusCtx) return;
  const r = stRange();
  const nf = normTime(r.from) || "", nt = normTime(r.to) || "";
  const empty = !r.from && !r.to;
  const allDay = empty && stAll; // V37b: «Tutto il giorno» scelto apposta (con o senza pranzo accanto)
  const h = statusCtx.hab;
  $("status-allday").classList.toggle("on", allDay);
  $("status-allday").setAttribute("aria-pressed", String(allDay));
  // V37b: il pranzo è sempre attivabile. Acceso = pranzo aggiunto (stLunch) oppure orari scritti che già lo comprendono (13–15 da solo = «solo pranzo»)
  const lb = $("status-lunch"), lOn = stLunch || lunchCovered(nf, nt);
  lb.textContent = `${lOn ? "" : "+ "}Pranzo ${habitLunchTxt}`;
  lb.classList.toggle("on", lOn);
  lb.setAttribute("aria-pressed", String(lOn));
  const same = !!h && (empty ? stAll === (!h.from && !h.to) : nf === h.from && nt === h.to) && stLunch === h.lunch;
  $("status-usual").classList.toggle("on", same);
  $("status-usual").setAttribute("aria-pressed", String(same));
}
const habitLunchTxt = "13–15";
function setStatusRange(from, to) {
  const f = $("status-form").elements;
  f.from.value = from; f.to.value = to;
  f.from.classList.remove("invalid"); f.to.classList.remove("invalid");
  syncStatusPills();
}
$("status-form").addEventListener("change", (e) => { if (e.target.name === "status") toggleTimes(); syncStatusPills(); });
$("status-form").addEventListener("input", (e) => { if (e.target.name === "from" || e.target.name === "to") { if (stRange().from || stRange().to) stAll = false; syncStatusPills(); } });
$("status-allday").addEventListener("click", () => { stLunch = false; stAll = true; setStatusRange("", ""); }); // V37b: tutto il giorno SENZA pranzo; il pranzo si aggiunge con la pastiglia accanto
$("status-lunch").addEventListener("click", () => {
  // V37b: «Tutto il giorno» acceso = si aggiunge/toglie il pranzo (tutto il giorno + pranzo). Nessuna fascia scelta = «solo pranzo» (13:00–15:00 nei campi);
  // premuta di nuovo con 13–15 scritto da solo lo toglie. Altrimenti si aggiunge/toglie il pranzo alla fascia scritta.
  const r = stRange(), nf = normTime(r.from) || "", nt = normTime(r.to) || "";
  if (!r.from && !r.to) {
    if (stAll) { stLunch = !stLunch; syncStatusPills(); return; }
    stLunch = false; setStatusRange(LUNCH.from, LUNCH.to); return;
  }
  if (nf === LUNCH.from && nt === LUNCH.to) { stLunch = false; setStatusRange("", ""); return; }
  if (lunchCovered(nf, nt) && !stLunch) return; // gli orari scritti comprendono già il pranzo
  stLunch = !stLunch;
  syncStatusPills();
});
$("status-usual").addEventListener("click", () => {
  const h = statusCtx && statusCtx.hab;
  if (!h) return;
  stAll = !h.from && !h.to; stLunch = h.lunch; // V37b: l'abituale può essere «tutto il giorno»
  setStatusRange(h.from, h.to);
});

function openStatusDialog(date, pid) {
  const p = state.players.get(pid);
  if (!p) return;
  const a = rawAvail(date, pid);
  const f = $("status-form");
  // V37: l'abituale del giorno: fascia (non «tutto il giorno») + pranzo. Se è solo pranzo la fascia da copiare è 13–15 (e il pranzo non si aggiunge due volte)
  // V37b: giorno abituale (anche «tutto il giorno», senza pranzo) + pranzo se acceso; solo pranzo = 13:00–15:00
  const hd = habitDayWin(p, date), hl = lunchDays(p).includes(weekdayIdx(date));
  const hab = hd ? { from: hd.from, to: hd.to, lunch: hl } : hl ? { from: LUNCH.from, to: LUNCH.to, lunch: false } : null;
  const hw = habitWindows(p, date);
  statusCtx = { date, pid, hab, habWins: hw, habit: hab };
  // V31: testata con iniziali, nome, lato e livello; sotto il giorno
  const av = $("status-av");
  av.textContent = ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase();
  av.className = `fd-av sex-${p.sesso}`;
  const ttl = $("status-title");
  ttl.replaceChildren(el("span", "fd-name", `${p.cognome} ${p.nome}`));
  const sb = sideBadge(p);
  if (sb) ttl.append(sb);
  if (hasLevel(p)) ttl.append(el("span", "chip-level", fmtLevel(p.livello)));
  $("status-date").textContent = capFirst(fmtLong.format(parse(date)));
  f.elements.status.value = a ? a.status : "";
  const useH = !a || a.status !== "available";
  // V37: stato iniziale di fascia e pranzo. Record già salvato: from/to + pranzo.
  // Altrimenti si propone l'abituale (fascia + pranzo).
  let from = "", to = "";
  stLunch = false; stAll = false;
  if (a && a.status === "available") {
    from = a.from || ""; to = a.to || ""; stLunch = !!a.pranzo;
    if (!from && !to) stAll = true;
  } else if (useH && hab) { from = hab.from; to = hab.to; stLunch = hab.lunch; if (!from && !to) stAll = true; }
  $("status-from").replaceChildren(timeField("from", from));
  $("status-to").replaceChildren(timeField("to", to));
  // il combo manda «change» quando si sceglie dall'elenco
  $("status-times").querySelectorAll(".combo input").forEach((i) => i.addEventListener("change", () => { if (stRange().from || stRange().to) stAll = false; syncStatusPills(); }));
  const d = parse(date);
  $("status-scope").textContent = `Vale solo per ${DOW_FULL[d.getDay()]} ${d.getDate()}, al posto dell'abituale.`;
  const usual = $("status-usual");
  usual.hidden = !hab;
  if (hab) usual.textContent = `Come di solito ${winsText(hw, hl && hd ? "tutto il giorno + pranzo" : "tutto il giorno")}`;
  // V31: la riga abituale compare solo se la pastiglia «Come di solito» non c'è (non ripete la stessa fascia)
  const habTxt = hab ? "" : hasHabit(p) ? `Di solito il ${DAY_LONG[weekdayIdx(date)]} non è disponibile` : "";
  $("status-habit").textContent = habTxt;
  $("status-habit").hidden = !habTxt;
  toggleTimes();
  syncStatusPills();
  $("status-dialog").showModal();
}
// V31: «18–21», «9.30–12», «…–21»
const habitShort = (h) => `${h.from ? shortTime(h.from) : "…"}–${h.to ? shortTime(h.to) : "…"}`;

$("status-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { date, pid } = statusCtx;
  const fd = new FormData(e.target);
  const status = fd.get("status");
  let range = status === "available" ? readRange(fd.get("from"), fd.get("to")) : { from: "", to: "" };
  if (!range) return;
  // V37b: pranzo acceso (e non già compreso dagli orari scritti); fascia vuota + pranzo = tutto il giorno compreso il pranzo
  if (status === "available" && stLunch && !lunchCovered(range.from, range.to)) range = { ...range, pranzo: true };
  const b = writeBatch(db);
  if (status === "") bClearAvail(b, date, pid);
  else bSetAvail(b, date, pid, status, range);
  const done = await run(() => b.commit());
  if (done) $("status-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Pulizia: si tengono solo gli ultimi 30 giorni (con backup JSON)
 *  Giocatori e note generali non vengono toccati.
 * ------------------------------------------------------------------ */
const KEEP_DAYS = 30;

/* ------------------------------------------------------------------ *
 *  V50: archivio leggero degli allenamenti con allenatore (lezioni, sessioni guidate, squadre con allenatori).
 *  Prima di cancellarli, la Pulizia li copia in forma compatta in notes/allen-AAAA-MM (uno per mese, nessuna collezione nuova):
 *  { items: { <id>: { date, time, end?, kind, coachIds, size, players, names?, court?, squadId? } }, parts?, updatedAt }.
 *  Se un mese supera ARCH_MAX byte, il resto va in notes/allen-AAAA-MM-2, -3… e il documento principale tiene il numero di parti.
 *  Non vengono mai riletti all'avvio: si leggono solo quando si apre il mese di un allenatore.
 * ------------------------------------------------------------------ */
const ARCH_MAX = 700000;
const archRef = (ym, part = 1) => doc(db, "notes", `allen-${ym}${part > 1 ? "-" + part : ""}`);
// com'è legato un allenamento a un allenatore: lezione, sessione (guidata/allenamento) o squadra con allenatori salvati; null = nessuno
function coachRel(t) {
  if (!t || t.kind !== "training") return null;
  if (t.lesson) return t.coachId ? { kind: "lezione", coachIds: [t.coachId] } : null;
  if (t.coachId) return { kind: coachKindOf(t), coachIds: [t.coachId] };
  const ids = Array.isArray(t.coachIds) ? t.coachIds.filter(Boolean) : [];
  return ids.length ? { kind: "squadra", coachIds: ids } : null;
}
function archItem(t) {
  const r = coachRel(t);
  if (!r) return null;
  const pl = t.players || [];
  const it = { date: t.date, time: t.time, kind: r.kind, coachIds: r.coachIds, size: t.lesson ? Math.max(t.ptSize || 0, (t.ptNames || []).length, pl.length) : pl.length, players: pl };
  if (t.end) it.end = t.end;
  const names = t.lesson ? (t.ptUnknown || []).filter(Boolean) : [];
  if (names.length) it.names = names;
  if (t.court) it.court = t.court;
  if (t.squadId) it.squadId = t.squadId;
  return it;
}
// legge (dentro la transazione, prima di qualsiasi scrittura) i documenti dei mesi toccati e decide in quale parte va ogni voce
async function archPlan(tx, docs) {
  const byYm = {};
  docs.forEach((d) => { const it = archItem(d); if (it) (byYm[it.date.slice(0, 7)] ||= {})[d.id] = it; });
  const plans = [];
  for (const [ym, items] of Object.entries(byYm)) {
    const main = await tx.get(archRef(ym));
    const np = main.exists() ? Math.max(1, main.data().parts || 1) : 1;
    const parts = [main];
    for (let p = 2; p <= np; p++) parts.push(await tx.get(archRef(ym, p)));
    const cur = parts.map((s) => (s.exists() ? s.data().items || {} : {}));
    const size = cur.map((o) => JSON.stringify(o).length);
    const add = cur.map(() => ({}));
    Object.entries(items).forEach(([id, it]) => {
      let k = cur.findIndex((o) => id in o); // già archiviata: stessa parte (si sovrascrive con gli stessi dati)
      if (k < 0) {
        k = cur.length - 1;
        if (size[k] > ARCH_MAX) { cur.push({}); size.push(0); add.push({}); k = cur.length - 1; }
        size[k] += JSON.stringify(it).length + id.length + 6;
      }
      add[k][id] = it;
    });
    plans.push({ ym, add, np: cur.length });
  }
  return plans;
}
function archApply(tx, plans) {
  plans.forEach(({ ym, add, np }) => add.forEach((items, i) => {
    if (!Object.keys(items).length && !(i === 0 && np > 1)) return;
    tx.set(archRef(ym, i + 1), { items, ...(i === 0 && np > 1 ? { parts: np } : {}), updatedAt: serverTimestamp() }, { merge: true });
  }));
}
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
    const nTr = m.docs.filter((d) => d.data().kind === "training").length, nGames = m.size - nTr;
    const sure = await confirmDialog({
      title: "Pulizia dei dati vecchi",
      text: `Verranno eliminate ${nGames} partit${nGames === 1 ? "a" : "e"}${nTr ? `, ${nTr} allenament${nTr === 1 ? "o" : "i"}` : ""} e ${a.size} disponibilità precedenti al ${cutoffTxt}.\n\n` +
        "Prima viene scaricato un file di backup. Le statistiche dei giocatori restano: le partite vengono riassunte prima di eliminarle. " +
        "Giocatori, note e cose da fare non vengono toccati.\n\n" +
        "Le lezioni degli allenatori restano consultabili mese per mese nella scheda dell'allenatore.", // V50
      okLabel: "Scarica backup ed elimina", icon: "cleaning_services", danger: true,
    });
    if (!sure) return;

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

    // 2) le partite si riassumono nello storico dei giocatori e si cancellano insieme (a blocchi,
    //    nella stessa transazione: o tutte e due le cose o nessuna, così niente si conta due volte)
    for (let i = 0; i < m.docs.length; i += 300) {
      const chunk = m.docs.slice(i, i + 300);
      await runTransaction(db, async (tx) => {
        const hs = await tx.get(historyRef);
        const plans = await archPlan(tx, chunk.map((d) => ({ id: d.id, ...d.data() }))); // V50: prima tutte le letture
        const x = hs.exists() ? hs.data() : {};
        const players = x.players || {};
        const training = x.training || {};
        const add = {}, addTr = {};
        chunk.forEach((d) => {
          const dd = { ...d.data(), players: d.data().players || [] };
          if (isTraining(dd)) addTrainHist(addTr, dd); else addToHistory(add, dd);
        });
        Object.entries(add).forEach(([pid, v]) => { players[pid] = mergeHist(players[pid], v); });
        Object.entries(addTr).forEach(([pid, v]) => { training[pid] = mergeTrain(training[pid], v); });
        tx.set(historyRef, { ...x, players, training, updatedAt: serverTimestamp() });
        archApply(tx, plans); // V50: archivio leggero delle lezioni, nella stessa transazione che cancella
        chunk.forEach((d) => tx.delete(d.ref));
      });
    }
    moArch.clear(); // V50: l'archivio letto in precedenza non è più completo
    // 3) disponibilità vecchie (limite Firestore: 500 operazioni per batch)
    const refs = a.docs.map((d) => d.ref);
    for (let i = 0; i < refs.length; i += 400) {
      const b = writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => b.delete(r));
      await b.commit();
    }
    toast(`Eliminate ${nGames} partite${nTr ? `, ${nTr} allenamenti` : ""} e ${a.size} disponibilità precedenti al ${cutoffTxt}.`, 7000);
  });
});


/* ------------------------------------------------------------------ *
 *  Collaboratori (documento notes/collaborators)
 *  Chi entra nel planner viene aggiunto da solo; nome e telefono si
 *  modificano dalla finestra "Collaboratori".
 * ------------------------------------------------------------------ */
// I nomi si usano nei tag (@Nome): una sola parola, solo lettere, numeri, "_" e "-"
const cleanName = (s) => String(s || "").trim().replace(/\s+/g, "").replace(/[^\p{L}\p{N}_-]/gu, "");
const collabList = () => Object.entries(state.collab)
  .map(([uid, c]) => ({ uid, ...c }))
  .sort((a, b) => (a.name || "").localeCompare(b.name || "", "it"));
const collabByName = (name) => collabList().find((c) => (c.name || "").toLowerCase() === name.toLowerCase());
const initials = (name) => (name || "?").slice(0, 2).toUpperCase();

// Colore di ogni collaboratore (sfondo, testo): salvato come indice, così resta lo stesso per tutti
const PALETTE = [
  ["#d7e3ff", "#0b3a75"], ["#ffd8e4", "#7d2550"], ["#c8f1d4", "#0f5223"], ["#ffdcc2", "#7a3500"],
  ["#e9ddff", "#4a2a8a"], ["#c2ecf5", "#004e5c"], ["#fff0b3", "#5c4a00"], ["#ffdad5", "#8c1d18"],
  ["#dbe7c9", "#344b16"], ["#f3dafc", "#6b2b80"],
];
function colorIdx(uid) {
  const c = state.collab[uid];
  if (c && Number.isInteger(c.color)) return c.color % PALETTE.length;
  let h = 0;
  for (const ch of String(uid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % PALETTE.length;
}
function paint(node, uid) {
  const [bg, fg] = PALETTE[colorIdx(uid)];
  node.style.background = bg;
  node.style.color = fg;
  node.style.setProperty("--tag-bg", bg);
  return node;
}
function freeColor(people) {
  const used = new Set(Object.values(people).map((c) => c.color));
  for (let i = 0; i < PALETTE.length; i++) if (!used.has(i)) return i;
  return Object.keys(people).length % PALETTE.length;
}

// Testo con i tag @Nome trasformati in etichette colorate
function richText(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of String(text || "").matchAll(MENTION_RE)) {
    const c = collabByName(m[1]);
    if (!c) continue;
    frag.append(text.slice(last, m.index), paint(el("span", "tag", `@${c.name}`), c.uid));
    last = m.index + m[0].length;
  }
  frag.append(String(text || "").slice(last));
  return frag;
}

function uniqueName(base, people, selfUid) {
  const taken = new Set(Object.entries(people).filter(([u]) => u !== selfUid).map(([, c]) => (c.name || "").toLowerCase()));
  let name = base || "Utente", i = 2;
  while (taken.has(name.toLowerCase())) name = `${base || "Utente"}${i++}`;
  return name;
}

// Al login: si aggiunge alla lista (se manca) con un nome ricavato dall'email
async function registerMe() {
  const u = auth.currentUser;
  if (!u) return;
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(collabRef);
      const people = s.exists() ? { ...(s.data().people || {}) } : {};
      const cur = people[u.uid];
      if (cur && cur.email === u.email && Number.isInteger(cur.color)) return; // già registrato: nessuna scrittura
      const base = cleanName(capFirst(u.email.split("@")[0].split(/[._]/)[0]));
      people[u.uid] = cur
        ? { ...cur, email: u.email, color: Number.isInteger(cur.color) ? cur.color : freeColor(people) }
        : { email: u.email, name: uniqueName(base, people, u.uid), phone: "", color: freeColor(people) };
      tx.set(collabRef, { people, updatedAt: serverTimestamp() });
    });
  } catch (err) { console.error(err); }
}

// Finestra "Collaboratori": nome e telefono di ognuno
$("collab-btn").addEventListener("click", () => { renderCollabDialog(); $("collab-dialog").showModal(); });

function renderCollabDialog() {
  const me = auth.currentUser?.uid;
  const rows = collabList().map((c) => {
    const row = el("div", "collab-row");
    row.dataset.uid = c.uid;
    const av = paint(el("span", "avatar", initials(c.name)), c.uid);
    const name = Object.assign(el("input"), { name: "name", value: c.name || "", maxLength: 20, placeholder: "Nome", title: "Nome usato nei tag (@Nome)" });
    const phone = Object.assign(el("input"), { name: "phone", type: "tel", value: c.phone || "", maxLength: 20, placeholder: "Telefono WhatsApp" });
    const info = el("div", "collab-info");
    info.append(name, el("span", "collab-email", c.email + (c.uid === me ? " (tu)" : "")));
    const del = iconBtn("person_remove", "Togli dall'elenco", async () => {
      const sure = await confirmDialog({
        title: `Togliere ${c.name} dai collaboratori?`,
        text: "Non comparirà più nei tag e nelle assegnazioni. Se accede di nuovo al planner verrà aggiunto di nuovo.",
        okLabel: "Togli", icon: "person_remove", danger: true,
      });
      if (!sure) return;
      await run(() => runTransaction(db, async (tx) => {
        const s = await tx.get(collabRef);
        const people = { ...(s.data()?.people || {}) };
        delete people[c.uid];
        tx.set(collabRef, { people, updatedAt: serverTimestamp() });
      }));
    }, "sm");
    row.append(av, info, phone, del);
    return row;
  });
  $("collab-list").replaceChildren(...(rows.length ? rows : [el("div", "empty", "Nessun collaboratore")]));
}

$("collab-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const edits = [...$("collab-list").querySelectorAll(".collab-row")].map((r) => ({
    uid: r.dataset.uid,
    name: cleanName(r.querySelector('[name="name"]').value),
    phone: r.querySelector('[name="phone"]').value.trim(),
  }));
  if (edits.some((x) => !x.name)) { toast("Ogni collaboratore deve avere un nome"); return; }
  const lower = edits.map((x) => x.name.toLowerCase());
  if (new Set(lower).size !== lower.length) { toast("Due collaboratori non possono avere lo stesso nome"); return; }
  const bad = edits.find((x) => x.phone && !waNumber(x.phone));
  if (bad) { toast(`Telefono non valido per ${bad.name}`); return; }
  const ok = await run(() => runTransaction(db, async (tx) => {
    const s = await tx.get(collabRef);
    const people = { ...(s.data()?.people || {}) };
    edits.forEach((x) => { if (people[x.uid]) people[x.uid] = { ...people[x.uid], name: x.name, phone: x.phone }; });
    tx.set(collabRef, { people, updatedAt: serverTimestamp() });
  }));
  if (ok) { $("collab-dialog").close(); toast("Collaboratori salvati"); }
});

/* ------------------------------------------------------------------ *
 *  Menzioni (@Nome) e avviso su WhatsApp
 * ------------------------------------------------------------------ */
const MENTION_RE = /@([\p{L}\p{N}_-]+)/gu;

// uid dei collaboratori menzionati in un testo
function mentionsIn(text) {
  const out = new Set();
  for (const [, name] of String(text || "").matchAll(MENTION_RE)) {
    const c = collabByName(name);
    if (c) out.add(c.uid);
  }
  return out;
}

const NOTIFY_TEXT = (c) => `Ciao ${c.name}, hai nuove consegne su Olympus Planner!`;

function notifyCollab(uid) {
  const c = state.collab[uid];
  if (!c) return;
  const n = waNumber(c.phone);
  if (!n) {
    toast(`${c.name} non ha un telefono: aggiungilo in Collaboratori`, 6000,
      { label: "Apri", onClick: () => $("collab-btn").click() });
    return;
  }
  openWhatsApp(n, NOTIFY_TEXT(c));
}

// Snackbar "Hai assegnato a Marco · Avvisa su WhatsApp" (con più persone apre un menu)
function offerNotify(uids, verb) {
  const ids = uids.filter((u) => state.collab[u]);
  if (!ids.length) return;
  const names = ids.map((u) => state.collab[u].name).join(", ");
  toast(`${verb} ${names}`, 10000, {
    label: "Avvisa su WhatsApp",
    onClick: (btn) => {
      if (ids.length === 1) { notifyCollab(ids[0]); return; }
      openMenu(btn, ids.map((u) => ({ icon: "chat", label: `Avvisa ${state.collab[u].name}`, onClick: () => notifyCollab(u) })), { title: "Avvisa su WhatsApp" });
    },
  });
}

// Avatar con iniziali: clic = avviso WhatsApp a quella persona
function avatarBtn(uid) {
  const c = state.collab[uid];
  const b = el("button", "avatar", initials(c ? c.name : "?"));
  if (c) paint(b, uid);
  b.type = "button";
  b.title = c ? `${c.name} · clic per avvisarlo su WhatsApp` : "Collaboratore non più in elenco";
  b.addEventListener("click", (e) => { e.stopPropagation(); if (c) notifyCollab(uid); });
  return b;
}

/* Suggerimenti mentre si scrive "@…" in un campo di testo (note e cose da fare) */
const mentionMenu = $("mention-menu");
let mentionCtx = null; // {input, start, items, index}

function mentionQuery(input) {
  const before = input.value.slice(0, input.selectionStart);
  const m = before.match(/(^|\s)@([\p{L}\p{N}_-]*)$/u);
  return m ? { start: before.length - m[2].length - 1, q: m[2].toLowerCase() } : null;
}
function closeMentions() {
  mentionCtx = null;
  try { mentionMenu.hidePopover(); } catch { /* già chiuso */ }
}
function showMentions(input) {
  const mq = mentionQuery(input);
  const items = mq ? collabList().filter((c) => (c.name || "").toLowerCase().startsWith(mq.q)) : [];
  if (!mq || !items.length) { closeMentions(); return; }
  const prev = mentionCtx && mentionCtx.input === input ? mentionCtx.index : 0;
  mentionCtx = { input, start: mq.start, items, index: Math.min(prev, items.length - 1) };
  mentionMenu.replaceChildren(...items.map((c, i) => {
    const b = el("button", "menu-item" + (i === mentionCtx.index ? " active" : ""));
    b.type = "button";
    b.append(paint(el("span", "avatar", initials(c.name)), c.uid), el("span", "", c.name), el("span", "muted", c.email));
    b.addEventListener("mousedown", (e) => { e.preventDefault(); pickMention(i); }); // non togliere il focus al campo
    return b;
  }));
  try { mentionMenu.showPopover(); } catch { /* già aperto */ }
  const r = input.getBoundingClientRect();
  const h = mentionMenu.offsetHeight;
  const top = r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4;
  const left = Math.max(8, Math.min(r.left, innerWidth - mentionMenu.offsetWidth - 8));
  Object.assign(mentionMenu.style, { left: `${left}px`, top: `${top}px` });
}
function pickMention(i) {
  const { input, start, items } = mentionCtx;
  const c = items[i];
  const end = input.selectionStart;
  const ins = `@${c.name} `;
  input.value = input.value.slice(0, start) + ins + input.value.slice(end);
  input.selectionStart = input.selectionEnd = start + ins.length;
  closeMentions();
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function attachMentions(input) {
  input.addEventListener("input", () => showMentions(input));
  input.addEventListener("click", () => showMentions(input));
  input.addEventListener("blur", () => setTimeout(closeMentions, 100));
  input.addEventListener("keydown", (e) => {
    if (!mentionCtx || mentionCtx.input !== input) return;
    const n = mentionCtx.items.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      mentionCtx.index = (mentionCtx.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      showMentions(input);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pickMention(mentionCtx.index);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeMentions();
    }
  });
}
attachMentions($("nb-text")); // V44
attachMentions(todoInput());

/* ------------------------------------------------------------------ *
 *  TODO list condivisa (documento notes/todo) con assegnazioni
 * ------------------------------------------------------------------ */
// Ogni modifica rilegge la lista dentro una transazione, così due persone non si sovrascrivono
async function editTodos(fn) {
  return run(() => runTransaction(db, async (tx) => {
    const s = await tx.get(todoRef);
    const items = s.exists() ? (s.data().items || []) : [];
    tx.set(todoRef, { items: fn(items), updatedAt: serverTimestamp(), updatedBy: auth.currentUser.email });
  }));
}

const TODO_FILTER_STORE = "padel-todo-filter";
try { state.todoFilter = localStorage.getItem(TODO_FILTER_STORE) || "all"; } catch { /* ignora */ }
document.querySelectorAll("#todo-filter [data-f]").forEach((b) => b.addEventListener("click", () => {
  state.todoFilter = b.dataset.f;
  try { localStorage.setItem(TODO_FILTER_STORE, state.todoFilter); } catch { /* ignora */ }
  renderTodos();
}));

async function toggleAssignee(t, uid) {
  const adding = !(t.assignees || []).includes(uid);
  const ok = await editTodos((xs) => xs.map((x) => {
    if (x.id !== t.id) return x;
    const cur = new Set(x.assignees || []);
    if (adding) cur.add(uid); else cur.delete(uid);
    return { ...x, assignees: [...cur] };
  }));
  if (ok && adding && uid !== auth.currentUser.uid) {
    offerNotify([uid], "Hai assegnato a");
    pushNotifs([uid], () => ({ kind: "todo", text: t.text, todoId: t.id }));
  }
}

const todoClear = $("todo-clear"); // si sposta nella riga "Fatte" dell'elenco: va tenuto anche quando non è nella pagina
function renderTodos() {
  const me = auth.currentUser?.uid;
  const mine = (t) => (t.assignees || []).includes(me);
  const all = [...state.todos];
  const openMine = all.filter((t) => !t.done && mine(t)).length;
  const open = all.filter((t) => !t.done).length;
  $("todo-count").textContent = all.length ? `${open}${openMine ? ` · ${openMine} per te` : ""}` : "";
  // barra sotto (telefono): quante sono da fare; rossa se almeno una è assegnata a te, grigia altrimenti
  const nb = $("nav-todo-badge");
  nb.hidden = !open;
  nb.textContent = String(open);
  nb.classList.toggle("mine", !!openMine);
  const navLabel = open ? `Da fare: ${open} da fare${openMine ? `, ${openMine} assegnat${openMine === 1 ? "a" : "e"} a te` : ""}` : "Da fare";
  nb.closest("button").setAttribute("aria-label", navLabel);
  nb.closest("button").title = navLabel;
  const mineBtn = document.querySelector('#todo-filter [data-f="mine"]');
  if (mineBtn) mineBtn.textContent = openMine ? `Assegnate a me (${openMine})` : "Assegnate a me";
  document.querySelectorAll("#todo-filter [data-f]").forEach((b) => b.classList.toggle("on", b.dataset.f === state.todoFilter));

  const items = all.filter((t) => state.todoFilter === "all" || mine(t)).sort((a, b) => Number(a.done) - Number(b.done));
  todoClear.hidden = !items.some((t) => t.done);
  const rows = items.map((t) => {
    const li = el("li", (t.done ? "done" : "") + (mine(t) ? " mine" : ""));
    li.dataset.id = t.id;
    const cb = Object.assign(el("input"), { type: "checkbox", checked: !!t.done, title: "Fatto" });
    cb.addEventListener("change", () => editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: cb.checked } : x))));
    const who = el("span", "avatars");
    (t.assignees || []).forEach((u) => who.append(avatarBtn(u)));
    const more = iconBtn("more_vert", "Altre azioni", () => openMenu(more, [
      ...collabList().map((c) => {
        const has = (t.assignees || []).includes(c.uid);
        return { icon: has ? "person_remove" : "person_add", label: `${has ? "Togli" : "Assegna a"} ${c.name}`, onClick: () => toggleAssignee(t, c.uid) };
      }),
      { icon: "delete", label: "Elimina", danger: true, sep: true, onClick: () => editTodos((xs) => xs.filter((y) => y.id !== t.id)) },
    ], { title: "Promemoria" }), "sm");
    const txt = el("span", "todo-text");
    // chi è assegnato si vede dall'avatar a destra: nel testo il "@Nome" non si ripete
    let shown = t.text;
    (t.assignees || []).forEach((u) => {
      const n = state.collab[u]?.name;
      if (n) shown = shown.replace(new RegExp(`\\s*@${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "giu"), "");
    });
    txt.append(richText(shown.trim() ? shown.trim() : t.text));
    li.append(cb, txt, who, more);
    return li;
  });
  const empty = state.todoFilter === "mine" ? "Niente assegnato a te" : "Niente da fare";
  // le fatte in fondo, sotto una riga "Fatte N" con il comando per toglierle
  const nDone = items.filter((t) => t.done).length;
  if (nDone) {
    const sep = el("li", "todo-sep");
    sep.append(el("span", "", `Fatte ${nDone}`), todoClear);
    rows.splice(rows.length - nDone, 0, sep);
  }
  $("todo-list").replaceChildren(...(rows.length ? rows : [el("li", "empty", empty)]));
  renderTodoGroups(); // REDESIGN v4
}

// REDESIGN v4: gruppo «Da fare» dentro «Da completare» (telefono) e in cima alla colonna destra (PC)
const DF_STORE = "padel-df-scope";
state.dfScope = "mine"; // "mine" = assegnate a me + senza assegnato | "all"
try { state.dfScope = localStorage.getItem(DF_STORE) === "all" ? "all" : "mine"; } catch { /* ignora */ }
const dfJust = new Set(); // spuntate da meno di 1 secondo: restano in lista, barrate
let dfShowAll = false;     // telefono: «Vedi tutte»
function dfData() {
  const me = auth.currentUser?.uid;
  const ass = (t) => t.assignees || [];
  const forMe = (t) => !ass(t).length || ass(t).includes(me);
  const keep = (t) => state.dfScope === "all" || forMe(t);
  const isOpen = (t) => !t.done || dfJust.has(t.id);
  // V49: una sola voce «Da collegare · N» (N = nomi diversi, allievi e ospiti, eventi da 30 giorni fa in poi) al posto di una riga per nome per evento
  const dl = dlData();
  const autos = dl.count ? [{ kind: "link", dl }] : [];
  const open = state.todos.filter((t) => isOpen(t) && keep(t));
  const mineT = open.filter((t) => ass(t).includes(me)).map((t) => ({ kind: "todo", t }));
  const restT = open.filter((t) => !ass(t).includes(me)).map((t) => ({ kind: "todo", t }));
  // V23
  const byUrg = (a, b) => (b.t.urg || 0) - (a.t.urg || 0);
  const list = [...[...mineT, ...restT].sort(byUrg), ...autos]; // V23: prima per urgenza, a parità miei, altri, ordine attuale (sort stabile)
  return {
    list,
    count: list.filter((r) => r.kind === "link" || !dfJust.has(r.t.id)).length,
    done: state.todos.filter((t) => t.done && !dfJust.has(t.id) && keep(t)),
    totalOpen: autos.length + state.todos.filter((t) => !t.done).length,
    mineAssigned: state.todos.filter((t) => !t.done && ass(t).includes(me)).length,
  };
}
async function dfComplete(t) {
  dfJust.add(t.id);
  renderTodoGroups();
  const ok = await editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: true } : x)));
  if (!ok) { dfJust.delete(t.id); renderTodoGroups(); return; }
  setTimeout(() => { dfJust.delete(t.id); renderTodoGroups(); }, 1000);
  toast("Fatta", 6000, { label: "Annulla", onClick: (b) => {
    b.disabled = true;
    dfJust.delete(t.id);
    editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: false } : x))).then(() => hideToast());
  } });
}
function dfText(t) {
  let shown = t.text;
  (t.assignees || []).forEach((u) => {
    const n = state.collab[u]?.name;
    if (n) shown = shown.replace(new RegExp(`\\s*@${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "giu"), "");
  });
  return shown.trim() || t.text;
}
// V23: due pallini giallo/rosso a interruttore (aria-pressed); get() = 0|1|2
function urgPicker(init = 0, onChange = null) {
  let val = init || 0;
  const box = el("span", "urg-pick");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Urgenza");
  const btns = [[1, "Urgenza gialla", "y"], [2, "Urgenza rossa", "r"]].map(([v, lb, c]) => {
    const b = el("button", `urg-dot ${c}`);
    b.type = "button";
    b.title = lb;
    b.setAttribute("aria-label", lb);
    b.append(el("span", "urg-fill"));
    // il campo di testo accanto non deve perdere il fuoco (salverebbe prima del clic)
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => { val = val === v ? 0 : v; paint(); onChange?.(val); });
    return [v, b];
  });
  const paint = () => btns.forEach(([v, b]) => { b.classList.toggle("on", val === v); b.setAttribute("aria-pressed", String(val === v)); });
  paint();
  box.append(...btns.map(([, b]) => b));
  return { el: box, get: () => val, set: (v) => { val = v || 0; paint(); } };
}
// V23: testo da salvare dopo la modifica. Si modifica il testo «pulito» (senza i @Nome degli assegnati, come lo vede chi legge);
// gli assegnatari restano in t.assignees (non si toccano), e il @Nome già presente nel testo salvato viene rimesso in coda,
// così il testo salvato mantiene la stessa forma di quando è stato creato. Nuovi @Nome digitati aggiungono assegnatari.
function dfNewText(t, clean, assignees) {
  if (clean === dfText(t)) return t.text;
  const had = (u) => { const n = state.collab[u]?.name; return n && new RegExp(`@${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "iu").test(t.text); };
  const tail = assignees.filter((u) => had(u)).map((u) => ` @${state.collab[u].name}`).join("");
  return clean + tail;
}
let dfReflow = false; // V23
let dfEditing = null; // V23: id del promemoria in modifica al PC: la lista non si ridisegna finché non finisce
function dfStartEdit(li, t, pc = true) {
  if (dfEditing && document.querySelector(".df-row.editing")) return;
  dfEditing = t.id;
  li.classList.add("editing");
  const txt = li.querySelector(".df-text");
  const input = Object.assign(el("input", "df-edit"), { type: "text", value: dfText(t), maxLength: 200, autocomplete: "off" });
  input.setAttribute("aria-label", "Modifica promemoria");
  if (!pc) input.enterKeyHint = "done"; // V24: tastiera del telefono: «Fine» salva
  const pick = urgPicker(t.urg || 0);
  txt.replaceChildren(input, pick.el);
  txt.classList.add("is-edit");
  li.querySelectorAll(":scope > .avatars, :scope > .icon-btn").forEach((n) => { n.hidden = true; });
  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    const clean = input.value.trim();
    const urg = pick.get();
    const changed = save && clean && (clean !== dfText(t) || urg !== (t.urg || 0));
    dfEditing = null;
    document.removeEventListener("pointerdown", outside, true); // V24
    if (changed) {
      const mentions = mentionsIn(clean);
      const assignees = [...new Set([...(t.assignees || []), ...mentions])];
      const text = dfNewText(t, clean, assignees);
      const added = assignees.filter((u) => !(t.assignees || []).includes(u));
      const ok = await editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, text, assignees: [...new Set([...(x.assignees || []), ...assignees])], urg: urg || 0 } : x)));
      if (ok && added.length) { offerNotify(added.filter((u) => u !== auth.currentUser.uid), "Hai assegnato a"); pushNotifs(added, () => ({ kind: "todo", text, todoId: t.id })); }
    }
    renderTodoGroups();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  li.addEventListener("focusout", (e) => { if (dfReflow || !li.isConnected) return; if (!li.contains(e.relatedTarget)) finish(true); });
  // V24: al telefono toccare un punto vuoto non toglie sempre il fuoco al campo (iOS): il tocco fuori salva comunque
  const outside = (e) => { if (!li.contains(e.target)) finish(true); };
  if (!pc) document.addEventListener("pointerdown", outside, true);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  if (!pc) setTimeout(() => { if (li.isConnected) li.scrollIntoView({ block: "center", behavior: "smooth" }); }, 120); // V24: la riga sopra la tastiera
}
function dfRow(r, pc) {
  if (r.kind === "link") { // V49: «Da collegare · 7» con i primi nomi sotto
    const b = el("button", "df-row auto df-link");
    b.type = "button";
    const lead = el("span", "df-lead");
    lead.append(icon("person_search"));
    const txt = el("span", "df-text");
    const names = [...r.dl.allievi, ...r.dl.ospiti].map((g) => g.name);
    txt.append(el("span", "df-main", `Da collegare · ${r.dl.count}`), el("span", "df-sub df-names", names.join(", ")));
    b.append(lead, txt, icon("chevron_right"));
    b.title = "Allievi e ospiti che non sono ancora giocatori: collegali o creali";
    b.addEventListener("click", () => dlOpen());
    return b;
  }
  const t = r.t;
  const fresh = dfJust.has(t.id);
  const urg = !fresh && t.urg ? t.urg : 0; // V23: solo gialli/rossi si evidenziano; la riga appena spuntata torna neutra
  const li = el("div", "df-row" + (fresh ? " fresh" : "") + (urg ? ` urg${urg}` : ""));
  li.dataset.id = t.id;
  const cb = el("button", "df-check");
  cb.type = "button";
  cb.setAttribute("aria-label", `Segna come fatta: ${dfText(t)}`);
  cb.append(el("span", "df-ring"));
  cb.firstChild.append(icon("check"));
  cb.addEventListener("click", () => { if (!fresh) dfComplete(t); });
  const txt = el("span", "df-text");
  txt.append(el("span", "df-main", dfText(t)));
  if (urg) txt.append(el("span", "sr-only", urg === 2 ? "Urgenza rossa" : "Urgenza gialla"));
  const who = el("span", "avatars");
  // REDESIGN v4: l'avatar si mostra solo se assegnata ad altri, non a me
  (t.assignees || []).filter((u) => u !== auth.currentUser?.uid).forEach((u) => who.append(avatarBtn(u)));
  const menu = () => [
    ...collabList().map((c) => {
      const has = (t.assignees || []).includes(c.uid);
      return { icon: has ? "person_remove" : "person_add", label: `${has ? "Togli" : "Assegna a"} ${c.name}`, onClick: () => toggleAssignee(t, c.uid) };
    }),
    { icon: "delete", label: "Elimina", danger: true, sep: true, onClick: () => editTodos((xs) => xs.filter((y) => y.id !== t.id)) },
  ];
  li.append(cb, txt, who);
  // REDESIGN v4: «⋯» su ogni riga manuale (PC piccolo, telefono con target 44px); al telefono il tocco sul testo apre lo stesso menu
  const more = iconBtn(pc ? "more_vert" : "more_horiz", "Altre azioni", () => openMenu(more, menu(), { title: "Promemoria" }), pc ? "sm" : "");
  if (!pc) more.classList.add("df-more-btn");
  li.append(more);
  // V23: il tocco/clic sul testo modifica (PC: nella riga; telefono: foglio «Modifica promemoria»); il menu assegna/elimina resta nel «⋯»
  txt.classList.add("df-editable");
  if (!fresh) txt.addEventListener("click", (e) => {
    if (li.classList.contains("editing")) return;
    dfStartEdit(li, t, pc); // V24: anche al telefono la modifica è nella riga (il foglio non serve più)
  });
  return li;
}
function dfDoneRow(t) {
  const li = el("div", "df-row doneRow");
  const cb = el("button", "df-check on");
  cb.type = "button";
  cb.setAttribute("aria-label", `Riapri: ${dfText(t)}`);
  cb.append(el("span", "df-ring"));
  cb.firstChild.append(icon("check"));
  cb.addEventListener("click", () => editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: false } : x))));
  const txt = el("span", "df-text");
  txt.append(el("span", "df-main", dfText(t)));
  const who = el("span", "avatars");
  (t.assignees || []).filter((u) => u !== auth.currentUser?.uid).forEach((u) => who.append(avatarBtn(u))); // REDESIGN v4: solo se di altri
  li.append(cb, txt, who);
  return li;
}
function dfSeg() {
  const seg = el("div", "df-seg");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", "Quali promemoria");
  [["mine", "Mie"], ["all", "Tutte"]].forEach(([k, lb]) => {
    const b = el("button", state.dfScope === k ? "on" : "", lb);
    b.type = "button";
    b.setAttribute("aria-pressed", String(state.dfScope === k));
    b.addEventListener("click", () => {
      if (state.dfScope === k) return;
      state.dfScope = k;
      try { localStorage.setItem(DF_STORE, k); } catch { /* ignora */ }
      renderTodoGroups();
    });
    seg.append(b);
  });
  return seg;
}
// riempie intestazione e righe del gruppo (telefono: al massimo 4 righe e «Vedi tutte»; PC: tutte)
function dfFill(headBox, listBox, d, pc, sec) {
  const h = el("h3", "", "Promemoria");
  h.append(el("span", "muted", ` ${d.count}`)); // V24: il numero anche al telefono
  const seg = dfSeg();
  // V20/V24: il gruppo si chiude (PC: «todo-pc», telefono: «todo-m»): chevron a sinistra, il selettore non apre/chiude
  seg.addEventListener("click", (e) => e.stopPropagation());
  headBox.replaceChildren(chevBtn(sec, pc ? "todo-pc" : "todo-m", true, "Apri/chiudi i promemoria"), h, seg);
  const rows = [];
  const LIMIT = 4;
  const linkRow = d.list.find((r) => r.kind === "link"); // V49: «Da collegare» sta sempre in vista, fuori dal limite delle righe
  const items = d.list.filter((r) => r.kind !== "link");
  const more = !pc && items.length > LIMIT;
  const shown = !more || dfShowAll ? items : items.slice(0, LIMIT);
  shown.forEach((r) => rows.push(dfRow(r, pc)));
  if (!d.list.length) rows.push(el("div", "df-empty", state.dfScope === "mine" ? "Niente assegnato a te." : "Niente da fare."));
  if (more && !dfShowAll) {
    const b = el("button", "df-more");
    b.type = "button";
    b.append(el("span", "", `Vedi tutte (${items.length})`), icon("expand_more"));
    b.addEventListener("click", () => { dfShowAll = true; renderTodoGroups(); });
    rows.push(b);
  }
  if (linkRow) rows.push(dfRow(linkRow, pc)); // V49
  if ((pc || dfShowAll) && d.done.length) {
    const sep = el("div", "df-sep");
    const clr = el("button", "df-clear", "Svuota");
    clr.type = "button";
    clr.addEventListener("click", () => editTodos((xs) => xs.filter((t) => !t.done)));
    sep.append(el("span", "", `Fatte ${d.done.length}`), clr);
    rows.push(sep);
    d.done.forEach((t) => rows.push(dfDoneRow(t)));
  }
  if (more && dfShowAll) {
    const b = el("button", "df-more");
    b.type = "button";
    b.append(el("span", "", "Mostra meno"), icon("expand_less"));
    b.addEventListener("click", () => { dfShowAll = false; renderTodoGroups(); });
    rows.push(b);
  }
  listBox.replaceChildren(...rows);
}
// PC: gruppo persistente in cima alla colonna destra (il campo #todo-form resta lo stesso, così non perde il testo scritto)
let dfPc = null;
function dfPcSection() {
  if (!dfPc) {
    const sec = el("section", "df-group df-pc");
    sec.setAttribute("aria-label", "Promemoria");
    dfPc = { sec, head: el("div", "df-head col-head"), list: el("div", "df-list") };
    dfPc.head.dataset.collapse = "1"; // V20: intestazione cliccabile (cursore a mano)
    dfPc.head.addEventListener("click", () => toggleOpen(sec, "todo-pc", true));
    sec.append(dfPc.head, dfPc.list, todoForm());
  }
  if (todoForm().parentNode !== dfPc.sec) dfPc.sec.append(todoForm()); // V24: il campo torna qui se era nel gruppo del telefono
  dfPc.sec.classList.toggle("collapsed", !isOpen("todo-pc", true)); // V20
  if (!dfEditing) dfFill(dfPc.head, dfPc.list, dfData(), true, dfPc.sec);
  return dfPc.sec;
}
function renderTodoGroups() {
  if (dfEditing && !document.querySelector(".df-row.editing")) dfEditing = null; // V23: la riga in modifica è sparita (es. cambio di layout): sblocca
  renderOpenList();
  if (dfPc && !isMobile() && !dfEditing) dfFill(dfPc.head, dfPc.list, dfData(), true, dfPc.sec);
}

// chi è taggato con @Nome viene assegnato; dal pannello del telefono anche chi è stato toccato
async function addTodo(text, extra = [], urg = 0) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const assignees = [...new Set([...mentionsIn(text), ...extra])];
  const ok = await editTodos((xs) => [...xs, { id, text, done: false, assignees, ...(urg ? { urg } : {}) }]);
  if (ok) {
    offerNotify(assignees.filter((u) => u !== auth.currentUser.uid), "Hai assegnato a");
    pushNotifs(assignees, () => ({ kind: "todo", text, todoId: id }));
  }
  return ok;
}
todoForm().addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = todoInput();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  const u = todoUrg.get();
  todoUrg.set(0);
  syncTyping(); // V24: dopo l'invio il campo resta a fuoco (si scrive il successivo): i pallini restano, spenti
  input.focus();
  await addTodo(text, [], u);
});
const todoUrg = urgPicker(0); // V23: pallini accanto al campo «Aggiungi…»
$("todo-urg").replaceWith(todoUrg.el);
todoUrg.el.id = "todo-urg";
// V24: i pallini dell'urgenza compaiono solo mentre si scrive: campo a fuoco (o fuoco su un pallino) oppure testo già dentro.
// Il pallino non ruba il fuoco (mousedown annullato in urgPicker) e, se comunque lo prende, il fuoco resta nel form: i pallini restano.
// Perso il fuoco con il campo vuoto spariscono e l'urgenza scelta si azzera (non resta un valore invisibile).
function syncTyping(focusGone = false, related = null) {
  const f = todoForm(), i = todoInput();
  const inside = focusGone ? !!(related && f.contains(related)) : f.contains(document.activeElement);
  const on = inside || !!i.value.trim();
  f.classList.toggle("typing", on);
  if (!on) todoUrg.set(0);
}
todoForm().addEventListener("focusin", () => syncTyping());
todoForm().addEventListener("focusout", (e) => syncTyping(true, e.relatedTarget));
todoInput().addEventListener("input", () => syncTyping());

/* Telefono: "+" in basso → pannello "Nuova cosa da fare".
   La tastiera non sposta l'app: il pannello si appoggia sopra di lei (visualViewport). */
const todoSheet = $("todo-sheet");
const todoPick = new Set();
function renderTodoPeople() {
  const box = $("todo-sheet-people");
  box.replaceChildren(...collabList().map((c) => {
    const b = el("button", "todo-person" + (todoPick.has(c.uid) ? " on" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(todoPick.has(c.uid)));
    const av = el("span", "avatar", initials(c.name));
    paint(av, c.uid);
    b.append(todoPick.has(c.uid) ? icon("check") : av, document.createTextNode(c.name || "?"));
    b.addEventListener("click", () => {
      todoPick.has(c.uid) ? todoPick.delete(c.uid) : todoPick.add(c.uid);
      renderTodoPeople();
      $("todo-sheet-input").focus();
    });
    return b;
  }));
  todoSheet.querySelector(".todo-sheet-who").hidden = !box.children.length;
}
function placeTodoSheet() {
  const vv = window.visualViewport;
  const kb = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
  todoSheet.style.setProperty("--kb", `${kb}px`);
  todoSheet.classList.toggle("kb", kb > 40);
}
let todoEdit = null; // V23: promemoria in modifica nel foglio (null = nuovo)
let sheetUrg = null;
function openTodoSheet(t = null) {
  todoEdit = t;
  todoPick.clear();
  (t?.assignees || []).forEach((u) => todoPick.add(u));
  $("todo-sheet-input").value = t ? dfText(t) : "";
  $("todo-sheet-title").textContent = t ? "Modifica promemoria" : "Nuovo promemoria";
  $("todo-sheet-go").textContent = t ? "Salva" : "Aggiungi";
  $("todo-sheet-close").textContent = t ? "Annulla" : "Fine";
  if (!sheetUrg) { sheetUrg = urgPicker(0); $("todo-sheet-urg").replaceWith(sheetUrg.el); sheetUrg.el.id = "todo-sheet-urg"; }
  sheetUrg.set(t?.urg || 0);
  renderTodoPeople();
  todoSheet.showModal();
  placeTodoSheet();
  $("todo-sheet-input").focus();
}
window.visualViewport?.addEventListener("resize", () => { if (todoSheet.open) placeTodoSheet(); });
window.visualViewport?.addEventListener("scroll", () => { if (todoSheet.open) placeTodoSheet(); });
todoSheet.addEventListener("close", () => { window.scrollTo(0, 0); todoSheet.style.removeProperty("--kb"); });
$("todo-sheet-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("todo-sheet-input");
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  const who = [...todoPick];
  if (todoEdit) { // V23: modifica: testo, assegnatari e urgenza; poi il foglio si chiude
    const t = todoEdit, urg = sheetUrg.get();
    const assignees = [...new Set([...who, ...mentionsIn(text)])];
    const newText = dfNewText(t, text, assignees);
    const added = assignees.filter((u) => !(t.assignees || []).includes(u));
    todoSheet.close();
    const ok = await editTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, text: newText, assignees, urg: urg || 0 } : x)));
    if (ok && added.length) { offerNotify(added.filter((u) => u !== auth.currentUser.uid), "Hai assegnato a"); pushNotifs(added, () => ({ kind: "todo", text: newText, todoId: t.id })); }
    return;
  }
  const u = sheetUrg.get();
  sheetUrg.set(0);
  input.value = "";
  todoPick.clear();
  renderTodoPeople();
  input.focus(); // resta aperto: si possono scrivere più cose di fila
  if (await addTodo(text, who, u)) toast("Aggiunta", 1500);
});
attachMentions($("todo-sheet-input"));
todoClear.addEventListener("click", () => editTodos((xs) => xs.filter((t) => !t.done)));

/* ------------------------------------------------------------------ *
 *  Notifiche (documento notes/notifications: inbox per utente)
 * ------------------------------------------------------------------ */
const NOTIF_MAX = 50; // per utente si tengono le ultime 50

// La riga del testo in cui compare la menzione (accorciata), per l'anteprima
function mentionSnippet(text, uid) {
  const name = state.collab[uid]?.name || "";
  const line = String(text).split("\n").find((l) => l.toLowerCase().includes(`@${name.toLowerCase()}`)) || "";
  const s = line.trim();
  return s.length > 140 ? s.slice(0, 137) + "…" : s;
}

// Aggiunge una notifica a ciascun destinatario (mai a sé stessi). make(uid) → {kind, text, todoId?}
async function pushNotifs(uids, make) {
  const me = auth.currentUser?.uid;
  const to = [...new Set(uids)].filter((u) => u && u !== me && state.collab[u]);
  if (!to.length) return;
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(notifRef);
      const inbox = s.exists() ? { ...(s.data().inbox || {}) } : {};
      for (const u of to) {
        const n = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, from: me, at: Date.now(), read: false, ...make(u) };
        inbox[u] = [n, ...(inbox[u] || [])].slice(0, NOTIF_MAX);
      }
      tx.set(notifRef, { inbox, updatedAt: serverTimestamp() });
    });
  } catch (err) { console.error(err); toast("Notifica non inviata: " + explain(err), 6000); }
}

// ids = null → tutte
async function markRead(ids = null) {
  const me = auth.currentUser?.uid;
  await run(() => runTransaction(db, async (tx) => {
    const s = await tx.get(notifRef);
    const inbox = s.exists() ? { ...(s.data().inbox || {}) } : {};
    inbox[me] = (inbox[me] || []).map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n));
    tx.set(notifRef, { inbox, updatedAt: serverTimestamp() });
  }));
}

const rtf = new Intl.RelativeTimeFormat("it", { numeric: "auto" });
function ago(ts) {
  const s = (ts - Date.now()) / 1000, a = Math.abs(s);
  if (a < 60) return "adesso";
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), "day");
  return new Date(ts).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

/* Una notifica vale finché esiste ancora il suo motivo:
 *  - menzione: il destinatario è ancora menzionato nelle note
 *  - attività: l'attività esiste ed è ancora assegnata al destinatario
 * Finché i dati non sono tutti arrivati non si giudica (per non cancellare per errore). */
const allLoaded = () => ["notes", "todos", "collab", "notifs"].every((k) => state.loaded[k]);
function validNotif(n) {
  if (!allLoaded()) return true;
  const me = auth.currentUser?.uid;
  if (n.kind === "todo") return state.todos.some((t) => t.id === n.todoId && (t.assignees || []).includes(me));
  if (n.kind === "match") {
    // si giudica solo se la partita è nella settimana caricata (le altre non si conoscono)
    if (!state.loaded.week || !weekDates().includes(n.date)) return true;
    const m = matchById(n.matchId);
    return !!m && mentionsIn(m.nota).has(me);
  }
  // V44: la nota (con noteId) esiste, è attiva e ti menziona; le notifiche vecchie senza noteId valgono finché una nota attiva ti menziona
  if (n.noteId) { const x = state.board.items[n.noteId]; return !!x && nbActive(x) && mentionsIn(x.text).has(me); }
  return nbActiveList().some((x) => mentionsIn(x.text).has(me));
}
const visibleNotifs = () => state.notifs.filter(validNotif);

// Toglie dai dati le notifiche non più valide (una scrittura alla volta)
let pruning = false;
async function pruneNotifs() {
  if (pruning || !allLoaded()) return;
  // solo quelle con più di un minuto: una notifica nuova può arrivare un attimo prima dell'attività
  const bad = state.notifs.filter((n) => !validNotif(n) && Date.now() - (n.at || 0) > 60000).map((n) => n.id);
  if (!bad.length) return;
  pruning = true;
  const me = auth.currentUser?.uid;
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(notifRef);
      const inbox = s.exists() ? { ...(s.data().inbox || {}) } : {};
      inbox[me] = (inbox[me] || []).filter((n) => !bad.includes(n.id));
      tx.set(notifRef, { inbox, updatedAt: serverTimestamp() });
    });
  } catch (err) { console.error(err); }
  pruning = false;
}

// All'accesso, quando tutti i dati sono arrivati: avviso se ci sono notifiche non lette
function maybeLoginToast() {
  if (!notifFirstLoad || !allLoaded()) return;
  notifFirstLoad = false;
  const unread = visibleNotifs().filter((n) => !n.read).length;
  if (unread) {
    toast(`Hai ${unread} notific${unread === 1 ? "a" : "he"} nuov${unread === 1 ? "a" : "e"}`, 8000,
      { label: "Apri", onClick: () => $("notif-btn").click() });
  }
}

// V44: note attive che ti menzionano (non scritte da te) e che non hai ancora segnato «Visto»
const nbToSee = () => { const me = auth.currentUser?.uid; return nbActiveList().some((n) => n.by !== me && mentionsIn(n.text).has(me) && !(n.seen || {})[me]); };
function renderBell() {
  pruneNotifs();
  maybeLoginToast();
  const unread = visibleNotifs().filter((n) => !n.read).length;
  const badge = $("notif-badge");
  badge.hidden = !unread;
  badge.textContent = unread > 99 ? "99+" : String(unread);
  $("notif-btn").title = unread ? `${unread} notifiche non lette` : "Notifiche";
  // telefono: finché c'è una nota attiva che ti menziona e non hai toccato «Visto», "@" rosso su "Note" (V44).
  // Aprendo la scheda la notifica della campanella si segna come letta, il segno in basso resta.
  const noteIds = visibleNotifs().filter((n) => !n.read && n.kind === "note").map((n) => n.id);
  const tagged = nbToSee(); // V44
  const nb = $("nav-notes-badge");
  nb.hidden = !tagged;
  nb.textContent = "@";
  nb.closest("button").setAttribute("aria-label", tagged ? "Note: ti hanno menzionato" : "Note");
  if (noteIds.length && state.tab === "notes" && window.matchMedia("(max-width: 760px)").matches) markRead(noteIds);
  $("notif-btn").querySelector(".material-symbols-outlined").textContent = unread ? "notifications_active" : "notifications";
  if ($("notif-panel").matches(":popover-open")) renderNotifPanel();
}

function renderNotifPanel() {
  const p = $("notif-panel");
  const notifs = visibleNotifs();
  const unread = notifs.some((n) => !n.read);
  const head = el("div", "notif-head");
  head.append(el("strong", "", "Notifiche"));
  if (unread) {
    const all = el("button", "text-btn small", "Segna tutte come lette");
    all.type = "button";
    all.addEventListener("click", () => markRead());
    head.append(all);
  }
  const list = el("div", "notif-list");
  if (!notifs.length) list.append(el("div", "empty", "Nessuna notifica"));
  notifs.forEach((n) => {
    const who = state.collab[n.from]?.name || "Qualcuno";
    const item = el("button", "notif-item" + (n.read ? "" : " unread"));
    item.type = "button";
    const av = el("span", "avatar", initials(who));
    if (state.collab[n.from]) paint(av, n.from);
    const body = el("span", "notif-body");
    const line = el("span", "notif-line");
    const what = n.kind === "todo" ? " ti ha assegnato un'attività"
      : n.kind === "match" ? ` ti ha citato nella partita di ${n.date ? DAY_LONG[weekdayIdx(n.date)] ?? "" : ""} ${n.time || ""}`.replace(/\s+$/, "")
      : " ti ha menzionato nelle note";
    line.append(el("strong", "", who), document.createTextNode(what));
    const snip = el("span", "notif-snippet");
    snip.append(richText(n.text || ""));
    body.append(line, snip, el("span", "notif-time", ago(n.at)));
    item.append(av, body);
    item.addEventListener("click", () => {
      p.hidePopover();
      if (!n.read) markRead([n.id]);
      goToNotif(n);
    });
    list.append(item);
  });
  p.replaceChildren(head, list);
}

$("notif-btn").addEventListener("click", () => {
  const p = $("notif-panel");
  renderNotifPanel();
  p.showPopover();
  const r = $("notif-btn").getBoundingClientRect();
  const w = p.offsetWidth;
  Object.assign(p.style, { left: `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`, top: `${r.bottom + 6}px` });
});

// Porta alla sezione della notifica (aprendola se chiusa) e la evidenzia
function goToNotif(n) {
  if (n.kind === "match") { goToMatchNote(n); return; }
  if (n.kind === "note") { goToBoardNote(n.noteId || null); return; } // V44
  const box = document.querySelector(n.kind === "todo" ? ".todo" : ".notes");
  setOpen(box, n.kind === "todo" ? "todo" : "notes", true);
  let target = box;
  if (n.kind === "todo") {
    if (state.todoFilter === "mine" && !state.todos.find((t) => t.id === n.todoId && (t.assignees || []).includes(auth.currentUser.uid))) {
      state.todoFilter = "all";
      renderTodos();
    }
    target = $("todo-list").querySelector(`li[data-id="${CSS.escape(n.todoId || "")}"]`) || box;
    if (target === box) toast("L'attività non c'è più");
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("flash");
  void target.offsetWidth; // riavvia l'animazione
  target.classList.add("flash");
}

// Notifica di una nota: va alla settimana e al giorno della partita, la seleziona e apre la nota
function goToMatchNote(n) {
  if (!n.date || !n.matchId) return;
  if (state.tab !== "week") setTab("week");
  state.mobileDay = n.date;
  state.pendingNoteId = n.matchId;
  if (!weekDates().includes(n.date)) {
    state.weekStart = weekStartOf(parse(n.date));
    state.selectedMatchId = null;
    if (dayDialog.open) dayDialog.close();
    if (state.focusDay && !isMobile()) state.focusDay = null; // V25
    subscribeWeek();
    state.mobileDay = n.date;
  }
  selectNewMatch(n.matchId);
  // se la partita non arriva (eliminata) lo si dice invece di restare in attesa
  setTimeout(() => {
    if (state.pendingNoteId !== n.matchId) return;
    state.pendingNoteId = state.pendingSelectId = null;
    toast("La partita non c'è più");
  }, 6000);
}

/* ------------------------------------------------------------------ *
 *  Disponibilità abituale del giocatore
 *  player.orari = {"0": {from, to}, ...}  (0 = lunedì … 5 = sabato; from/to vuoti = tutto il giorno)
 *  player.giorni = [0, 2, ...]            (gli stessi giorni, per i filtri e le versioni precedenti)
 *  Una disponibilità segnata per una data precisa ha sempre la precedenza.
 * ------------------------------------------------------------------ */
const DAY_LONG = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const weekdayIdx = (date) => (parse(date).getDay() + 6) % 7;
// V37: pranzo 13–15. player.pranzo = [0, 3, …] (giorni liberi a pranzo, indipendenti da giorni/orari: un giorno solo-pranzo NON è in giorni/orari,
// lì vorrebbe dire «tutto il giorno»). Una disponibilità di data può avere pranzo: true (= oltre a from/to, libero anche 13–15).
const LUNCH = { from: "13:00", to: "15:00" };
const lunchDays = (p) => (p && Array.isArray(p.pranzo) ? p.pranzo : []);
const hasHabit = (p) => !!((p.giorni && p.giorni.length) || (p.orari && Object.keys(p.orari).length) || lunchDays(p).length);
// giorni (0 = lun) in cui di solito è libero: giorno abituale, orario del giorno o solo pranzo
const habitDays = (p) => new Set([...(p.giorni || []), ...Object.keys(p.orari || {}).map(Number), ...lunchDays(p)]);

// la fascia «di sera / tutto il giorno» del giorno (null se non c'è); NON comprende il pranzo
function habitDayWin(p, date) {
  const i = weekdayIdx(date);
  const o = p.orari && p.orari[i];
  if (o) return { from: o.from || "", to: o.to || "" };
  return (p.giorni || []).includes(i) ? { from: "", to: "" } : null;
}
// V37: tutte le fasce abituali del giorno, in ordine di inizio: pranzo (se non già compreso da «tutto il giorno») + la fascia del giorno
const winStart = (w) => (w.from ? toMin(w.from) : 0);
function habitWindows(p, date) {
  const day = habitDayWin(p, date);
  const out = [];
  if (day) out.push(day);
  if (lunchDays(p).includes(weekdayIdx(date))) out.push({ ...LUNCH }); // V37b: il pranzo si aggiunge sempre; «tutto il giorno» da solo non lo comprende
  return out.sort((a, b) => winStart(a) - winStart(b));
}
// una fascia sola, per chi ne vuole una: quella del giorno, altrimenti il pranzo; null se non è libero
function habitFor(p, date) {
  const day = habitDayWin(p, date);
  if (day) return day;
  return lunchDays(p).includes(weekdayIdx(date)) ? { ...LUNCH } : null;
}
// V37: regola unica: una partita (inizio s, MATCH_MIN minuti) rientra se sta tutta dentro almeno una fascia
// V37b: fascia vuota (from e to vuoti) = tutto il giorno TRANNE 13:00–15:00: la partita rientra se non si sovrappone al pranzo.
// «Tutto il giorno + pranzo» = due fasce, quella vuota e LUNCH (insieme coprono davvero tutto). Orari scritti a mano valgono per quello che dicono.
const winFits = (w, s) => (!w.from && !w.to ? (s + MATCH_MIN <= toMin(LUNCH.from) || s >= toMin(LUNCH.to)) : (!w.from || s >= toMin(w.from)) && (!w.to || s + MATCH_MIN <= toMin(w.to)));
// V37b: «tutto il giorno» + una fascia che comprende il pranzo (pranzo acceso o orari scritti) coprono davvero tutto il giorno, anche per una partita a cavallo di 13:00
const winCoversLunch = (w) => (w.from || w.to) && (!w.from || toMin(w.from) <= toMin(LUNCH.from)) && (!w.to || toMin(w.to) >= toMin(LUNCH.to));
const winsFit = (ws, s) => (ws.some((w) => !w.from && !w.to) && ws.some(winCoversLunch)) || ws.some((w) => winFits(w, s));
// V37: le fasce di una disponibilità per data: from/to (vuoti = tutto il giorno) più il pranzo se acceso
function availWindows(a) {
  if (!a || a.status !== "available") return [];
  const base = { from: a.from || "", to: a.to || "" };
  if (a.pranzo) return [{ ...LUNCH }, base].sort((x, y) => winStart(x) - winStart(y)); // V37b: anche con fascia vuota (= tutto il giorno + pranzo)
  return [base];
}

// V37b: libero a pranzo = ha una fascia che arriva dentro 13–15 per scelta (pranzo acceso o orari scritti che lo toccano); «tutto il giorno» da solo NON conta
const winLunch = (w) => !!(w.from || w.to) && (!w.to || toMin(w.to) > toMin(LUNCH.from)) && (!w.from || toMin(w.from) < toMin(LUNCH.to));
function freeAtLunch(p, date) { // quel giorno: disponibilità della data, altrimenti l'abituale
  const a = getAvail(date, p.id);
  if (a) return a.status === "available" && !a.training && availWindows(a).some(winLunch);
  return hasHabit(p) && habitWindows(p, date).some(winLunch);
}
const lunchOnHabitDay = (p, i) => hasHabit(p) && habitWindows(p, `2026-01-${String(5 + i).padStart(2, "0")}`).some(winLunch); // i: 0 = lunedì
const lunchAnyDay = (p) => [0, 1, 2, 3, 4, 5].some((i) => lunchOnHabitDay(p, i));

// "yes" | "no" | "unknown": la partita rientra nella disponibilità abituale?
function habitFit(m, p) {
  if (getAvail(m.date, p.id)) return "yes"; // vale quella della data (già filtrata in eligibleFor)
  if (!hasHabit(p)) return "unknown";
  const ws = habitWindows(p, m.date);
  return ws.length && winsFit(ws, toMin(m.time)) ? "yes" : "no";
}

/* V39: «Situazione» del giocatore: player.situazione = {tipo: "assente" | "infortunato" | "fuori", dal, al, ricontrolla, presenze: [{dal, al}]}.
 * Assente il campo = Normale. giorni/orari/pranzo non si toccano mai. awayRaw dice cosa vale per quella data; awayOn aggiunge la regola
 * «una disponibilità segnata per quella data vince sempre». Restituisce null (consigliabile come sempre) oppure {tipo, txt}. */
const sitDM = (d) => fmtDayMonth.format(parse(d)).replace(".", "");
// V39: «al 15» / «all'8» / «all'11» (e «dal»/«dall'»)
const sitPrep = (pre, txt) => (/^(8|11)\b/.test(txt) ? `${pre.slice(0, -1)}ll'${txt}` : `${pre} ${txt}`);
const SIT_FAR = "9999-12-31";
function awayRaw(p, date) {
  const s = p && p.situazione;
  if (!s || !s.tipo || !date) return null;
  if (s.tipo === "assente") {
    if (!s.dal || date < s.dal || date > (s.al || SIT_FAR)) return null; // dopo «al» torna normale da solo, senza scritture
    return { tipo: "assente", txt: s.al ? `Assente fino ${sitPrep("al", sitDM(s.al))}` : "Assente" };
  }
  if (s.tipo === "infortunato") {
    if (s.dal && date < s.dal) return null;
    const n = s.dal ? daysFrom(s.dal, date < todayStr ? date : todayStr) : 0; // i giorni contano fino a oggi, non fino alla data della partita
    return { tipo: "infortunato", txt: n >= 1 ? `Infortunato da ${n} ${n === 1 ? "giorno" : "giorni"}` : s.dal > todayStr ? `Infortunato dal ${sitDM(s.dal)}` : "Infortunato da oggi" };
  }
  if (s.tipo === "fuori") {
    const pr = (s.presenze || []).filter((r) => r && r.dal).sort((a, b) => a.dal.localeCompare(b.dal));
    if (pr.some((r) => r.dal <= date && date <= (r.al || SIT_FAR))) return null; // dentro una presenza valgono gli abituali
    const next = pr.find((r) => r.dal > date);
    return { tipo: "fuori", txt: next ? `Fuori sede · c'è ${sitPrep("dal", sitDM(next.dal))}` : "Fuori sede · nessun periodo", noPeriods: !next };
  }
  return null;
}
function awayOn(p, date) {
  const a = date && p ? getAvail(date, p.id) : null;
  if (a && a.status === "available" && !a.training) return null; // la disponibilità segnata per quel giorno vince sempre
  return awayRaw(p, date);
}
// V39: etichetta breve nell'elenco Giocatori, solo se attiva oggi (fuori sede: sempre, con «C'è fino al…» dentro una presenza)
function sitTag(p) {
  const s = p.situazione;
  if (!s || !s.tipo) return null;
  const r = awayRaw(p, todayStr);
  const day = (d) => (d.slice(0, 7) === todayStr.slice(0, 7) ? String(parse(d).getDate()) : sitDM(d));
  if (r) {
    if (r.tipo === "assente") return { tipo: "assente", ic: "event_busy", txt: s.al ? `Assente fino ${sitPrep("al", day(s.al))}` : "Assente" };
    if (r.tipo === "infortunato") return { tipo: "infortunato", ic: "healing", txt: "Infortunato" };
    return { tipo: "fuori", ic: "flight", txt: r.noPeriods ? "Fuori sede · nessun periodo" : "Fuori sede" };
  }
  if (s.tipo === "fuori") { // dentro una presenza
    const cur = (s.presenze || []).find((x) => x && x.dal && x.dal <= todayStr && todayStr <= (x.al || SIT_FAR));
    return { tipo: "fuori-qui", ic: "flight_land", txt: cur && cur.al ? `C'è fino ${sitPrep("al", day(cur.al))}` : "C'è" };
  }
  return null;
}
const sitActive = (p) => !!awayRaw(p, todayStr);
// V39: infortunati da richiedere (ricontrolla scaduto o oggi), per il promemoria «Ancora infortunati?»
function injuryReview() {
  return [...state.players.values()].filter((p) => p.situazione && p.situazione.tipo === "infortunato" && p.situazione.ricontrolla && p.situazione.ricontrolla <= todayStr)
    .sort((a, b) => byName(a, b));
}

// V37: testo di una fascia: «18–22», «dalle 17», «fino alle 21»; vuota (tutto il giorno) → ""
const shortTime = (t) => (t.endsWith(":00") ? String(Number(t.slice(0, 2))) : `${Number(t.slice(0, 2))}.${t.slice(3)}`);
const winText = (w) => (!w.from && !w.to ? "" : w.from && w.to ? `${shortTime(w.from)}–${shortTime(w.to)}` : w.from ? `dalle ${shortTime(w.from)}` : `fino alle ${shortTime(w.to)}`);
// «13–15 + 18–22»; con una fascia vuota (tutto il giorno) il testo è quello di «tutto il giorno»
const winsText = (ws, all = "tutto il giorno") => (ws.some((w) => !w.from && !w.to) ? all : ws.map(winText).join(" + "));
// "Lun 13–15 + 18–22 · Mer 13–15 · Gio · Sab 9.30–12"
function habitSummary(p) {
  return [...habitDays(p)].sort().map((i) => {
    const ws = habitWindows(p, `2026-01-${String(5 + i).padStart(2, "0")}`); // 5 gen 2026 è un lunedì: i giorni 0…5 → lun…sab
    const t = winsText(ws, "");
    return t ? `${DAY_NAMES[i]} ${t}` : DAY_NAMES[i];
  }).join(" · ");
}

/* Campo orario riutilizzabile: si scrive a mano (18, 1830, 18.30…) o si sceglie dall'elenco */
const AVAIL_SLOTS = [];
for (let n = 8 * 60; n <= 23 * 60 + 30; n += 30) AVAIL_SLOTS.push(fromMin(n));

function timeField(name, value = "") {
  const wrap = el("span", "combo");
  const inp = Object.assign(el("input"), { name, value: value || "", placeholder: "hh:mm", maxLength: 5, autocomplete: "off" });
  inp.inputMode = "numeric";
  inp.addEventListener("blur", () => {
    if (!inp.value.trim()) { inp.classList.remove("invalid"); return; }
    const t = normTime(inp.value);
    if (t) { inp.value = t; inp.classList.remove("invalid"); } else inp.classList.add("invalid");
  });
  const btn = iconBtn("arrow_drop_down", "Scegli dall'elenco", () => {
    const cur = normTime(inp.value);
    let near = AVAIL_SLOTS.indexOf("18:00");
    if (cur) AVAIL_SLOTS.forEach((t, i) => { if (Math.abs(toMin(t) - toMin(cur)) < Math.abs(toMin(AVAIL_SLOTS[near]) - toMin(cur))) near = i; });
    const items = AVAIL_SLOTS.map((t) => ({ checked: t === cur, label: t, onClick: () => {
      inp.value = t;
      inp.classList.remove("invalid");
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    } }));
    if (cur || inp.value) items.unshift({ icon: "backspace", label: "Nessun orario", onClick: () => { inp.value = ""; inp.classList.remove("invalid"); } });
    openMenu(wrap, items, { cls: "scroll", align: "left", selected: near + (items.length > AVAIL_SLOTS.length ? 1 : 0), title: "Orario" });
  }, "sm");
  inp.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); btn.click(); } });
  wrap.append(inp, btn);
  return wrap;
}

// Legge una fascia "dalle/alle": null (con messaggio) se non valida
function readRange(fromRaw, toRaw, what = "") {
  const fromTxt = String(fromRaw || "").trim(), toTxt = String(toRaw || "").trim();
  const from = fromTxt ? normTime(fromTxt) : "", to = toTxt ? normTime(toTxt) : "";
  if (from === null || to === null) { toast(`Orario non valido${what}: scrivilo come 18:30`); return null; }
  if (from && to && toMin(from) >= toMin(to)) { toast(`L'orario di fine deve essere dopo quello di inizio${what}`); return null; }
  return { from, to };
}

// Righe Lun…Sab nella scheda giocatore
function renderAvailRows(p) {
  const rows = DAY_NAMES.map((d, i) => {
    const o = p && ((p.orari || {})[i] || ((p.giorni || []).includes(i) ? { from: "", to: "" } : null));
    const row = el("div", "avail-row" + (o ? "" : " off"));
    const lab = el("label", "avail-day");
    const cb = Object.assign(el("input"), { type: "checkbox", name: "giorni", value: String(i), checked: !!o });
    lab.append(cb, document.createTextNode(` ${d}`));
    const from = timeField(`from-${i}`, o?.from), to = timeField(`to-${i}`, o?.to);
    cb.addEventListener("change", () => row.classList.toggle("off", !cb.checked));
    // scrivere un orario spunta da solo il giorno
    [from, to].forEach((f) => f.addEventListener("change", () => { if (f.querySelector("input").value) { cb.checked = true; row.classList.remove("off"); } }));
    [from, to].forEach((f) => f.querySelector("input").addEventListener("input", () => { cb.checked = true; row.classList.remove("off"); }));
    // V37: pranzo 13–15 di quel giorno (indipendente dalla spunta del giorno). Lo stato vive in questa casella; nella scheda lo cambiano le pastiglie
    const lunch = el("label", "avail-lunch");
    const lcb = Object.assign(el("input"), { type: "checkbox", name: "pranzo", value: String(i), checked: !!(p && lunchDays(p).includes(i)) });
    lunch.append(lcb, document.createTextNode(` Pranzo ${LUNCH_TXT}`));
    row.append(lab, from, el("span", "avail-sep", "–"), to, lunch);
    return row;
  });
  $("avail-rows").replaceChildren(...rows);
}

// → {giorni, orari, pranzo} oppure null se qualche orario non è valido
// V37b: pranzo = giorni con il pranzo acceso e non già compreso da orari scritti che includono 13–15; un giorno solo-pranzo non entra in giorni/orari
function readAvailRows() {
  const giorni = [], orari = {}, pranzo = [];
  for (const row of $("avail-rows").querySelectorAll(".avail-row")) {
    const cb = row.querySelector('input[type="checkbox"]');
    const i = Number(cb.value);
    let r = { from: "", to: "" };
    if (cb.checked) {
      const [f, t] = row.querySelectorAll(".combo input");
      r = readRange(f.value, t.value, ` (${DAY_NAMES[i]})`);
      if (!r) return null;
      giorni.push(i);
      orari[i] = r;
    }
    const comp = cb.checked && lunchCovered(r.from, r.to); // V37b: solo gli orari scritti che comprendono già 13–15; «tutto il giorno» non lo comprende
    if (row.querySelector('input[name="pranzo"]').checked && !comp) pranzo.push(i);
  }
  return { giorni, orari, pranzo };
}
const LUNCH_TXT = "13–15";

/* ================================================================== *
 *  SMARTPHONE
 *  - barra in basso con le sezioni, un giorno alla volta, pulsante +
 *  - "+" su posti liberi e liste: scelta del giocatore da un pannello
 *  Il drag & drop non esiste sui touch: qui si aggiunge toccando.
 * ================================================================== */
const mobileMQ = matchMedia("(max-width: 760px)");
function isMobile() { return mobileMQ.matches; }
mobileMQ.addEventListener("change", () => { setTab(state.tab); render(); });
// da telefono a PC (e viceversa) con qualcosa di aperto: si chiude tutto; i dati salvati restano, quelli in modifica si perdono
mobileMQ.addEventListener("change", () => {
  const dlg = $("player-dialog");
  if (colEditing) { if (colRet) colRet.skip = true; dlg.close(); }
  else if (dlg.open) dlg.close();
  if (csOpen()) csClose({ focus: false });
  if (filterSheet.open) closeFilterSheet();
});

/* Sezioni (barra in basso) */
const TAB_STORE = "padel-tab";
try { state.tab = localStorage.getItem(TAB_STORE) || "week"; } catch { /* ignora */ }
// REDESIGN v4: al telefono l'app si apre su «Da completare», tranne se è stata usata negli ultimi 30 minuti: allora riapre l'ultima scheda
const LAST_ACT_STORE = "padel-last-active";
const touchActivity = () => { try { localStorage.setItem(LAST_ACT_STORE, String(Date.now())); } catch { /* ignora */ } };
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") touchActivity(); });
if (isMobile()) {
  let last = 0;
  try { last = Number(localStorage.getItem(LAST_ACT_STORE)) || 0; } catch { /* ignora */ }
  const recent = Date.now() - last < 30 * 60 * 1000;
  if (!recent || !["open", "week", "players", "notes"].includes(state.tab)) state.tab = "open";
}
function setTab(t) {
  state.tab = t;
  document.body.dataset.tab = t;
  try { localStorage.setItem(TAB_STORE, t); } catch { /* ignora */ }
  touchActivity(); // REDESIGN v4
  // REDESIGN v3: «Da fare» vive dentro la voce «Squadra» (selettore a due metà nella pagina)
  document.querySelectorAll("#bottom-nav [data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === (t === "todo" ? "notes" : t)));
  document.querySelectorAll("#squad-seg [data-tab]").forEach((b) => { b.classList.toggle("on", b.dataset.tab === t); b.setAttribute("aria-pressed", String(b.dataset.tab === t)); });
  const fab = { notes: ["edit", "Scrivi"], open: ["add", "Partita"], week: ["add", "Partita"], players: ["person_add", "Giocatore"], todo: ["add", "Cosa da fare"] }[t];
  $("fab").hidden = !fab;
  // REDESIGN v3: il + è sempre un cerchio staccato dalla capsula; su «Da completare» crea una partita, su Settimana apre la scelta partita/allenamento
  $("fab").classList.toggle("round", true);
  $("fab").setAttribute("aria-label", t === "week" ? "Nuova partita o allenamento" : t === "todo" ? "Nuova cosa da fare" : t === "open" ? "Nuova partita" : fab ? `Nuovo ${fab[1].toLowerCase()}` : "");
  $("fab").setAttribute("aria-haspopup", t === "week" ? "menu" : "false");
  setFabMenu(false);
  if (fab) { $("fab").querySelector(".material-symbols-outlined").textContent = fab[0]; $("fab-label").textContent = fab[1]; }
}
function setFabMenu(open) {
  $("fab-menu").hidden = !open;
  $("fab-scrim").hidden = !open;
  $("fab").classList.toggle("open", open);
  $("fab").setAttribute("aria-expanded", String(open));
}
$("fab-scrim").addEventListener("click", () => setFabMenu(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("fab-menu").hidden) setFabMenu(false); });
$("fab-menu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  setFabMenu(false);
  const day = state.mobileDay || weekDates()[0];
  if (b.dataset.act === "training") openTrainingDialog(state.mobileDay || todayStr); else openMatchDialog(day);
});
// al telefono scorre solo il contenuto (.layout), non la pagina: si torna in cima lì
function scrollMainTop(smooth) {
  const opts = { top: 0, behavior: smooth ? "smooth" : "auto" };
  document.querySelector("#app > .layout")?.scrollTo(opts);
  window.scrollTo(opts);
}
document.querySelectorAll("#bottom-nav [data-tab]").forEach((b) => b.addEventListener("click", () => {
  if (state.tab === b.dataset.tab) {
    if (b.dataset.tab === "week") changeWeek(0); // "Oggi" toccato di nuovo: torna a oggi
    scrollMainTop(true);
    return;
  }
  setTab(b.dataset.tab);
  scrollMainTop(false);
  if (b.dataset.tab === "notes") renderBell(); // segna lette le menzioni nelle note
}));
$("fab").addEventListener("click", () => {
  if (state.tab === "week") setFabMenu($("fab-menu").hidden);
  else if (state.tab === "players") openPlayerDialog();
  else if (state.tab === "todo") focusTodoAdd(); // V24: niente più foglio
  else if (state.tab === "open") openMatchDialog(todayStr, null, { from: "open" }); // REDESIGN v3 + V32
  else if (state.tab === "notes") openNbDialog(); // V44: il cerchio apre il foglio della nuova nota
});
// REDESIGN v3: selettore Note | Da fare nella pagina Squadra
document.querySelectorAll("#squad-seg [data-tab]").forEach((b) => b.addEventListener("click", () => {
  if (state.tab === b.dataset.tab) return;
  setTab(b.dataset.tab);
  scrollMainTop(false);
  if (b.dataset.tab === "notes") renderBell();
}));
setTab(state.tab);
// V24: «+» sulla scheda Da fare: apre il gruppo Promemoria se chiuso, porta in vista il campo «Aggiungi…» e gli dà il fuoco
function focusTodoAdd() {
  if (state.tab !== "open") { setTab("open"); scrollMainTop(false); }
  if (dfM && !isOpen("todo-m", true)) setOpen(dfM.sec, "todo-m", true);
  const f = todoForm(), i = todoInput();
  i.focus({ preventScroll: true });
  f.scrollIntoView({ block: "center", behavior: "smooth" });
}
// V24: la tastiera del telefono non deve coprire il campo (o la riga) in uso
window.visualViewport?.addEventListener("resize", () => {
  if (!isMobile()) return;
  const a = document.activeElement;
  if (a && (a.id === "todo-input" || a.classList?.contains("df-edit"))) setTimeout(() => a.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
});

/* Menu ⋮ in alto: collaboratori, WhatsApp, pulizia ed esci (cose che si usano di rado), al PC e al telefono */
// TOPBAR v5: lo stesso menu si apre dal cerchio avatar (telefono e PC), con in più la voce del tema
function openAccountMenu(anchor) {
  const dark = document.documentElement.dataset.theme === "dark";
  openMenu(anchor, [
    { header: { name: state.collab[auth.currentUser?.uid]?.name || "", email: auth.currentUser?.email || "", initials: initials(state.collab[auth.currentUser?.uid]?.name || auth.currentUser?.email || "?"), uid: auth.currentUser?.uid } }, // V52: testata non cliccabile
    { icon: dark ? "light_mode" : "dark_mode", label: dark ? "Tema chiaro" : "Tema scuro", onClick: () => $("theme-btn").click() },
    { icon: "group", label: "Collaboratori", sep: true, onClick: () => $("collab-btn").click() },
    { icon: "sports_tennis", label: "Allenatori", onClick: () => openPtDialog() },
    { icon: "upload", label: "Importa giocatori", sep: true, onClick: () => openImportDialog() }, // V48
    { icon: "download", label: "Scarica giocatori", onClick: () => downloadPlayers() }, // V48
    { icon: "chat", label: "Come aprire WhatsApp", sep: true, onClick: () => openWaModeMenu(anchor) },
    { icon: "cleaning_services", label: "Pulizia dati vecchi", onClick: () => $("cleanup").click() },
    { icon: "logout", label: "Esci", sep: true, onClick: () => signOut(auth) },
  ]);
}
$("more-btn").addEventListener("click", () => openAccountMenu($("avatar-btn")));
$("avatar-btn").addEventListener("click", () => openAccountMenu($("avatar-btn")));

/* TOPBAR v5: barra in alto che cambia con lo scorrimento (classe «scrolled» sul body) e titolo piccolo al centro (telefono) */
const TB_TITLES = { open: "Da fare", week: "Settimana", players: "Giocatori", notes: "Note", todo: "Promemoria" };
const TB_BIG = { open: "#open-list .oq-title h2", week: "#wh-title", players: "#players-panel > h2.col-head", notes: ".notes h2.sec-head", todo: ".todo h2.sec-head" };
function updateTopbar() {
  const lay = document.querySelector("#app > .layout");
  const y = isMobile() ? (lay ? lay.scrollTop : 0) : window.scrollY;
  document.body.classList.toggle("scrolled", y > 4);
  // TOPBAR v5b: striscia dei giorni appiccicata sotto la barra → il filo lo porta lei, non la barra
  const ds = $("day-strip");
  document.body.classList.toggle("strip-stuck", isMobile() && state.tab === "week" && ds.getBoundingClientRect().height > 0 && ds.getBoundingClientRect().top <= $("app").querySelector(".topbar").getBoundingClientRect().bottom + 1);
  const tb = $("tb-title");
  let show = false;
  if (isMobile()) {
    const big = document.querySelector(TB_BIG[state.tab] || "");
    const barBottom = $("app").querySelector(".topbar").getBoundingClientRect().bottom;
    const br = big && big.getBoundingClientRect();
    show = !!br && br.height > 0 && br.bottom < barBottom + 4; // titolo nascosto o non ancora disegnato: niente titolo piccolo
  }
  tb.textContent = TB_TITLES[state.tab] || "";
  tb.classList.toggle("on", show);
}
document.querySelector("#app > .layout").addEventListener("scroll", updateTopbar, { passive: true });
addEventListener("scroll", updateTopbar, { passive: true });
addEventListener("resize", updateTopbar);
new MutationObserver(updateTopbar).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
$("wh-today").addEventListener("click", () => $("today-week").click());
updateTopbar();

/* Striscia dei giorni: un giorno alla volta, frecce per la settimana */
function renderDayStrip(dates) {
  const strip = $("day-strip");
  const days = dates.map((date) => {
    const d = parse(date);
    const { total: n, todo, gone } = matchCounts(state.matches.filter((m) => m.date === date));
    const b = el("button", "ds-day" + (date === state.mobileDay ? " on" : "") + (date === todayStr ? " today" : ""));
    b.type = "button";
    // pallino: quante partite mancano di giocatori, oppure ✓ se sono tutte complete
    // REDESIGN v3: puntino di stato per giorno: arancio pieno (oggi/domani da completare), arancio tenue (più avanti), verde (tutto completo)
    const soonD = date === todayStr || date === fmt(addDays(parse(todayStr), 1));
    const dot = el("span", "ds-dot" + (n ? (todo ? (soonD ? " ds-todo ds-urg" : " ds-todo") : gone ? "" : " ds-done") : ""));
    b.append(el("span", "ds-wd", fmtWeekday.format(d).replace(".", "")), el("span", "ds-num", String(d.getDate())), dot);
    const desc = n ? `${n} partit${n === 1 ? "a" : "e"}, ${todo ? `${todo} da completare` : gone ? `${gone} incomplet${gone === 1 ? "a" : "e"}` : n === 1 ? "completa" : "tutte complete"}` : "nessuna partita";
    b.title = desc;
    b.setAttribute("aria-label", `${fmtLong.format(d)}: ${desc}`);
    b.addEventListener("click", () => { state.mobileDay = date; render(); });
    return b;
  });
  strip.replaceChildren(
    iconBtn("chevron_left", "Settimana precedente", () => changeWeek(-1)),
    el("div", "ds-days"),
    iconBtn("chevron_right", "Settimana successiva", () => changeWeek(1)),
  );
  strip.children[1].append(...days);
}

// Swipe a destra/sinistra sul giorno = giorno precedente/successivo (anche cambiando settimana).
// Vale su tutta l'area che scorre (anche le zone vuote sotto le partite), solo nella scheda Oggi
let touch0 = null;
const swipeArea = document.querySelector("#app > .layout");
swipeArea.addEventListener("touchstart", (e) => {
  touch0 = isMobile() && state.tab === "week" && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
swipeArea.addEventListener("touchcancel", () => { touch0 = null; }, { passive: true });
swipeArea.addEventListener("touchend", (e) => {
  if (!touch0 || !isMobile() || state.tab !== "week") return;
  const dx = e.changedTouches[0].clientX - touch0.x, dy = e.changedTouches[0].clientY - touch0.y;
  touch0 = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
  const dates = weekDates();
  const i = dates.indexOf(state.mobileDay) + (dx < 0 ? 1 : -1);
  if (i >= 0 && i < dates.length) { state.mobileDay = dates[i]; render(); return; }
  changeWeek(dx < 0 ? 1 : -1);
  state.mobileDay = fmt(addDays(state.weekStart, dx < 0 ? 0 : WEEK_DAYS - 1));
  render();
}, { passive: true });

/* ------------------------------------------------------------------ *
 *  Scelta del giocatore da aggiungere
 *  ctx: {kind: "match", matchId} | {kind: "contacted", matchId} | {kind: "avail", date, status}
 * ------------------------------------------------------------------ */
let pickerCtx = null;
const picker = $("picker");
// V28: niente più tendine: i filtri sono pastiglie (pkFilters), vedi renderPicker
const pkFilters = { lvl: false, day: false, side: false, lunch: false }; // V37b: + «A pranzo» (solo per le partite che toccano 13–15)
const pkTouchesLunch = (m) => { const s = toMin(m.time); return s < toMin(LUNCH.to) && s + MATCH_MIN > toMin(LUNCH.from); };
// V37b: libero a pranzo quel giorno E la partita rientra nelle sue fasce (disponibilità della data, altrimenti abituale)
function pkLunchFree(p, m) {
  const a = getAvail(m.date, p.id);
  if (a && (a.status !== "available" || a.training)) return false;
  const ws = a ? availWindows(a) : hasHabit(p) ? habitWindows(p, m.date) : [];
  return ws.some(winLunch) && winsFit(ws, toMin(m.time));
}
$("picker-search").addEventListener("input", () => renderPicker());
// V40: Invio con 0 risultati = aggiungi quel nome come ospite
$("picker-search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || !pickerCtx || pickerCtx.kind !== "match") return;
  e.preventDefault();
  const m = pickerCtx.matchId ? matchById(pickerCtx.matchId) : null;
  const nm = guestOffer(m, e.target.value);
  if (!nm || pickerCandidates().arr.length) return;
  $("picker-list").querySelector(".guest-add")?.click();
});
$("picker-done").addEventListener("click", () => picker.close());
picker.addEventListener("click", (e) => { if (e.target === picker) picker.close(); });

/* Bottom sheet (smartphone): trascinandolo verso il basso si chiude, come con Esc.
 * Se il dito parte su una parte già scorsa (lista, finestra lunga, nota) il gesto la scorre. */
const scrolledAbove = (t, dlg) => {
  for (let n = t; n && n !== dlg.parentNode; n = n.parentElement) if (n.scrollTop > 0) return true;
  return false;
};
document.querySelectorAll("dialog:not(.day-dialog)").forEach((d) => swipeToClose(d));
swipeToClose($("menu"), () => { try { $("menu").hidePopover(); } catch { /* già chiuso */ } }, true); // V52
function swipeToClose(dlg, closeFn = () => dlg.close(), keepFocus = false) { // V52: closeFn per il foglio del menu (popover)
  const CLOSE_DIST = 110, CLOSE_SPEED = 0.6; // px, px/ms
  let g = null;
  const reset = () => { dlg.style.transition = ""; dlg.style.transform = ""; };
  dlg.addEventListener("touchstart", (e) => {
    g = null;
    if (!isMobile() || e.touches.length !== 1) return;
    if (scrolledAbove(e.target, dlg)) return;
    g = { y0: e.touches[0].clientY, t0: e.timeStamp, dy: 0, drag: false };
  }, { passive: true });
  dlg.addEventListener("touchmove", (e) => {
    if (!g) return;
    const dy = e.touches[0].clientY - g.y0;
    if (!g.drag) {
      if (dy < -4 || scrolledAbove(e.target, dlg)) { g = null; return; } // sta scorrendo la lista
      if (dy < 8) return;
      g.drag = true;
      g.y0 += dy; // parte da qui, senza scatto
      dlg.style.transition = "none";
      if (!keepFocus) document.activeElement?.blur?.(); // chiude la tastiera se aperta (non per il foglio del menu: il fuoco deve tornare al pulsante)
    }
    e.preventDefault(); // niente rimbalzo della lista mentre si trascina
    g.dy = Math.max(0, e.touches[0].clientY - g.y0);
    dlg.style.transform = `translateY(${g.dy}px)`;
  }, { passive: false });
  const end = (e) => {
    if (!g || !g.drag) { g = null; return; }
    const speed = g.dy / Math.max(1, e.timeStamp - g.t0);
    const close = g.dy > CLOSE_DIST || (speed > CLOSE_SPEED && g.dy > 30);
    g = null;
    dlg.style.transition = "transform .2s ease-out";
    if (!close) { dlg.style.transform = ""; setTimeout(reset, 220); return; }
    dlg.style.transform = "translateY(100%)";
    setTimeout(() => { closeFn(); reset(); }, 200);
  };
  dlg.addEventListener("touchend", end);
  dlg.addEventListener("touchcancel", end);
}

// V41: al PC «Manca N» non apre più il foglio: seleziona la partita, riapre la colonna se chiusa, porta in vista «Giocatori» e dà il fuoco alla ricerca
function pcFocusPlayers(m) {
  if (state.selectedMatchId !== m.id) selectMatch(m.id); // seleziona (e riapre la colonna); se è già selezionata non si deseleziona
  else if (document.body.classList.contains("side-hidden")) setSideHidden(false);
  const go = () => {
    const panel = $("players-panel"), side = $("side-col"), head = panel.querySelector(":scope > .col-head"), search = $("player-search");
    if (!head || !search) return;
    const red = fsReduced();
    // la colonna scorre (tranne quando un riquadro la blocca): «Giocatori» in cima, sotto il bordo
    if (!side.classList.contains("m-fixed")) {
      const top = head.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop - 8;
      side.scrollTo({ top: Math.max(0, top), behavior: red ? "auto" : "smooth" });
    } else head.scrollIntoView({ block: "nearest" });
    search.focus({ preventScroll: true });
    panel.classList.remove("pc-flash"); void panel.offsetWidth;
    if (!red) { panel.classList.add("pc-flash"); setTimeout(() => panel.classList.remove("pc-flash"), 1000); }
  };
  setTimeout(go, 0); // il render è già fatto (sincrono); niente rAF: in una scheda in secondo piano non partirebbe
}
function openPicker(ctx) {
  if (ctx.kind === "match" && !isMobile()) { const pm = matchById(ctx.matchId); if (pm) return pcFocusPlayers(pm); } // V41
  pickerCtx = ctx;
  pkFilters.lvl = pkFilters.day = pkFilters.side = pkFilters.lunch = false; // V28: i filtri partono spenti
  pkHold = pkPending = false;
  $("picker-search").value = "";
  renderPicker();
  picker.showModal();
  $("picker-list").scrollTop = 0;
}

// V28: foglio «Manca N» ridisegnato. Filtri = pastiglie (pkFilters) che agiscono direttamente qui sotto (niente tendine nascoste).
const DOW_FULL = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const pkDayThe = (date) => `${parse(date).getDay() === 0 ? "la" : "il"} ${DOW_FULL[parse(date).getDay()]}`;
const pkPlaysOn = (p, date) => (p.giorni || []).includes(weekdayIdx(date)) || lunchDays(p).includes(weekdayIdx(date)) || getAvail(date, p.id)?.status === "available";
// lato che serve: quello di neededSide (coppie) oppure, senza coppie, quello che manca per non avere più di due giocatori dallo stesso lato
function pkNeed(c, m) {
  if (!m || c.kind === "avail") return null;
  const n = neededSide(m, c.team || null);
  if (n || c.team || seats(m) >= 4) return n;
  const ps = m.players.map((id) => state.players.get(id)).filter(Boolean);
  const d = ps.filter((p) => p.lato === "D").length, s = ps.filter((p) => p.lato === "S").length;
  return d >= 2 && s < 2 ? "S" : s >= 2 && d < 2 ? "D" : null;
}
// «Livello 2.7–4.7»: media dei presenti ±1 (non per i disponibili: lì non c'è una partita)
function pkLevelRange(c, m) {
  const lv = m && c.kind !== "avail" ? matchLevel(m) : null;
  return lv === null ? null : [Math.max(0, lv - 1), Math.min(7, lv + 1)];
}

function pickerCandidates() {
  const c = pickerCtx;
  const m = c.matchId ? matchById(c.matchId) : null;
  if (c.kind !== "avail" && !m) return { arr: [], m: null };
  const date = m ? m.date : c.date;
  let arr = [...state.players.values()];
  if (c.kind === "match") arr = arr.filter((p) => (eligibleFor(m, p) || ctDeclined(m, p.id)) && (!c.team || teamCheck(m, p.id, c.team).ok));
  else if (c.kind === "contacted") arr = arr.filter((p) => checkContact(p.id, m).ok);
  else {
    // come nella lista del giorno: chi è già in una partita non va tra i disponibili
    const inMatch = new Set(state.matches.filter((x) => x.date === date).flatMap((x) => x.players));
    arr = arr.filter((p) => {
      const a = getAvail(date, p.id);
      return !(a && a.status === c.status) && !(c.status === "available" && inMatch.has(p.id));
    });
  }
  const need = pkNeed(c, m);
  const lvr = pkLevelRange(c, m);
  const q = $("picker-search").value.trim().toLowerCase();
  if (q) arr = arr.filter((p) => `${p.nome} ${p.cognome}`.toLowerCase().includes(q));
  if (pkFilters.day) arr = arr.filter((p) => pkPlaysOn(p, date));
  if (pkFilters.lvl && lvr) arr = arr.filter((p) => hasLevel(p) && Number(p.livello) >= lvr[0] - 1e-9 && Number(p.livello) <= lvr[1] + 1e-9);
  if (pkFilters.side && need) arr = arr.filter((p) => p.lato === need || p.lato === "X" || p.adatta);
  if (pkFilters.lunch && m && pkTouchesLunch(m)) arr = arr.filter((p) => pkLunchFree(p, m));
  // prima chi di solito è disponibile, poi i più affini e chi ha già risposto
  const fitRank = (p) => {
    if (awayOn(p, date)) return 3; // V39: in fondo
    if (m) return habitFit(m, p) === "no" ? 2 : habitFit(m, p) === "yes" ? 0 : 1;
    return habitFor(p, date) ? 0 : hasHabit(p) ? 2 : 1;
  };
  // compagno già nella coppia scelta: conta anche come hanno giocato insieme
  const mate = m && c.team ? teamIds(m, c.team)[0] : null;
  const aff = (p) => (m && m.players.length ? affinity(p.id, m.players) : 0) + (mate ? partnerScore(p.id, mate) : 0);
  // compagni preferiti in cima: del compagno di coppia, o di chi è già in partita; in fondo le coppie andate male
  const favRank = (p) => (c.kind !== "match" || !m ? 1 : mate ? (isFav(p.id, mate) ? 0 : badPair(p.id, mate) ? 2 : 1)
    : (m.players.some((x) => isFav(p.id, x)) ? 0 : 1));
  arr.sort((a, b) => fitRank(a) - fitRank(b) || favRank(a) - favRank(b) || sideRank(a, need) - sideRank(b, need) || aff(b) - aff(a) ||
    (getAvail(date, a.id) ? 0 : 1) - (getAvail(date, b.id) ? 0 : 1) || byName(a, b));
  return { arr, m, date, need, lvr };
}

// V28: la partita in breve, sotto la testata (presenti, livello medio, lato che manca, contattati, coppia scelta)
function pkBox(c, m) {
  if (c.kind === "avail" || !m) return null;
  const box = el("div", "pk-in");
  const tok = (p) => {
    const t = el("span", `pk-p sex-${p.sesso}`);
    t.append(el("span", "pk-dot"), el("span", "pk-pn", shortName(p).trim()));
    const sd = sideBadge(p, "side");
    if (sd) t.append(sd);
    t.append(el("span", "chip-level", fmtLevel(p.livello)));
    return t;
  };
  const pl = el("div", "pk-pl");
  const gTok = (nm) => { const t = el("span", "pk-p guest"); t.title = "Ospite"; t.append(el("span", "pk-dot"), el("span", "pk-pn", nm), el("span", "guest-tag", "ospite")); return t; }; // V40
  const byId = (ids) => ids.map((id) => state.players.get(id)).filter(Boolean);
  if (hasTeams(m)) {
    TEAMS.forEach((tm) => {
      const ps = byId(teamIds(m, tm));
      if (!ps.length) return;
      const row = el("div", "pk-row");
      row.append(el("span", "pk-tl", tm));
      ps.forEach((p) => row.append(tok(p)));
      pl.append(row);
    });
    const un = byId(unassigned(m));
    if (un.length) { const row = el("div", "pk-row"); un.forEach((p) => row.append(tok(p))); pl.append(row); }
  } else {
    const row = el("div", "pk-row");
    byId(m.players).forEach((p) => row.append(tok(p)));
    guestsOf(m).forEach((g) => row.append(gTok(g))); // V40
    pl.append(row);
  }
  if (hasTeams(m) && guestsOf(m).length) { const row = el("div", "pk-row"); guestsOf(m).forEach((g) => row.append(gTok(g))); pl.append(row); } // V40
  if (!m.players.length && !guestsOf(m).length) pl.replaceChildren(el("div", "pk-none", "Ancora nessun giocatore"));
  box.append(pl);
  const facts = el("div", "pk-facts");
  const lv = matchLevel(m);
  if (lv !== null) facts.append(el("span", "pk-f", `Livello medio ${lv.toFixed(1)}`));
  const need = pkNeed(c, m);
  if (need && seats(m) < 4) facts.append(el("span", "pk-f pk-need", c.team || hasTeams(m) ? `Manca un ${need === "S" ? "SX" : "DX"}` : `Serve un ${need === "S" ? "SX" : "DX"}`));
  if (c.team) {
    const mate = byId(teamIds(m, c.team))[0];
    facts.append(el("span", "pk-f", mate ? `Coppia ${c.team} con ${shortName(mate).trim()}` : `Coppia ${c.team}`));
  }
  if (facts.children.length) box.append(facts);
  const pend = ctPending(m).map((id) => state.players.get(id)).filter(Boolean), no = ctNo(m).map((id) => state.players.get(id)).filter(Boolean);
  if (pend.length || no.length) {
    const ct = el("div", "pk-ct");
    ct.append(el("span", "pk-ct-l", "Contattati: "));
    [...pend.map((p) => `${shortName(p).trim()} (in attesa)`), ...no.map((p) => `${shortName(p).trim()} (no)`)].forEach((t, i) => ct.append(document.createTextNode((i ? " · " : "") + t)));
    box.append(ct);
  }
  return box;
}

// testo di stato di una riga: «Disponibile 18–21», «Nessuna risposta», «Di solito libero»…
function pkStatus(a, p, date, m = null) {
  const hh = (x) => x.replace(/:00$/, "");
  const aw = awayOn(p, date); // V39: il motivo al posto dello stato, attenuato come «Di solito non disponibile»
  if (aw && !(a && a.status === "unavailable")) return { cls: "st-habit-no st-away", t: aw.txt };
  // V37b: partita a pranzo e «tutto il giorno» senza pranzo: lo si dice
  const noLunch = (ws) => m && ws.some((w) => !w.from && !w.to) && !winsFit(ws, toMin(m.time)) && pkTouchesLunch(m);
  if (a && a.status === "available" && !a.training && noLunch(availWindows(a))) return { cls: "pk-st-n", t: "Disponibile, non a pranzo" };
  if (!a && m && hasHabit(p) && noLunch(habitWindows(p, date))) return { cls: "st-habit-no", t: "Di solito non a pranzo" };
  // V37b: partita a pranzo e giorno + pranzo: «Di solito libero + pranzo»
  if (!a && m && hasHabit(p) && pkTouchesLunch(m)) { const hw = habitWindows(p, date); if (hw.some((w) => !w.from && !w.to) && hw.some(winCoversLunch)) return { cls: "st-habit-yes", t: "Di solito libero + pranzo" }; }
  if (a && a.status === "available" && !a.training) {
    const pz = a.pranzo ? " + pranzo" : ""; // V37 (V37b: anche con tutto il giorno)
    if (a.from && a.to) return { cls: "st-available", t: `Disponibile ${hh(a.from)}–${hh(a.to)}${pz}` };
    if (a.from) return { cls: "st-available", t: `Disponibile dalle ${a.from}${pz}` };
    if (a.to) return { cls: "st-available", t: `Disponibile fino alle ${a.to}${pz}` };
    return { cls: "st-available", t: `Disponibile${pz}` };
  }
  if (a) return { cls: a.status === "unavailable" ? "st-unavailable" : "pk-st-n", t: availLabel(a, p, date) };
  const t = availLabel(null, p, date);
  if (t === "Di solito disponibile") return { cls: "st-habit-yes", t: "Di solito libero" };
  if (t.startsWith("Di solito ") && t !== "Di solito non disponibile") return { cls: "st-habit-yes", t: t.replace(/:00(?=\D|$)/g, "") };
  return { cls: t === "Di solito non disponibile" ? "st-habit-no" : "pk-st-n", t };
}

let pkHold = false, pkPending = false; // durante l'uscita di una riga l'elenco non si ridisegna
function renderPicker() {
  const c = pickerCtx;
  if (!c) return;
  const { arr, m, date, need, lvr } = pickerCandidates();
  if (c.kind !== "avail" && !m) { picker.close(); return; }
  const dayTxt = capFirst(fmtLong.format(parse(date)));
  if (c.kind === "match") {
    $("picker-title").textContent = `Partita ${m.time} · ${TYPES[m.type].label}`;
    const free = freeSeats(m);
    $("picker-sub").textContent = `${dayTxt} · ${seats(m)}/4` + (free > 0 ? ` · manca ${free}` : "");
  } else if (c.kind === "contacted") {
    $("picker-title").textContent = "Aggiungi ai contattati";
    const free = freeSeats(m);
    $("picker-sub").textContent = `${dayTxt} · partita ${m.time} ${TYPES[m.type].adj} · ${seats(m)}/4` + (free > 0 ? ` · manca ${free}` : "");
  } else {
    $("picker-title").textContent = c.status === "available" ? "Aggiungi ai disponibili" : "Aggiungi agli indisponibili";
    $("picker-sub").textContent = dayTxt;
  }
  // riquadro della partita
  const bx = pkBox(c, m);
  $("picker-box").hidden = !bx;
  $("picker-box").replaceChildren(...(bx ? [bx] : []));
  // pastiglie
  const pills = [];
  const pill = (key, label, title) => {
    const b = el("button", "pl-pill" + (pkFilters[key] ? " on" : ""), label);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-pressed", String(pkFilters[key]));
    b.addEventListener("click", () => { pkFilters[key] = !pkFilters[key]; renderPicker(); $("picker-list").scrollTop = 0; });
    pills.push(b);
  };
  if (lvr) pill("lvl", `Livello ${lvr[0].toFixed(1)}–${lvr[1].toFixed(1)}`, "Solo giocatori con il livello medio della partita più o meno 1");
  if (m && c.kind !== "avail" && pkTouchesLunch(m)) pill("lunch", "A pranzo", "Solo chi è libero a pranzo, 13–15, quel giorno"); // V37b
  pill("day", `Gioca ${pkDayThe(date)}`, `Solo chi di solito gioca ${pkDayThe(date)} o ha detto di esserci`);
  if (need && (c.kind === "match" || c.kind === "contacted") && seats(m) < 4) pill("side", `Lato ${need === "S" ? "SX" : "DX"}`, `Solo chi gioca a ${SIDE_NAME[need]} (o su entrambi i lati, o si adatta)`);
  $("picker-pills").hidden = !pills.length;
  $("picker-pills").replaceChildren(...pills);

  if (pkHold) { pkPending = true; return; }
  // V33: i contattati della partita escono dai gruppi e vanno in fondo in «Già contattati»
  const ctSet = c.kind === "match" && m ? new Set(m.contacted || []) : new Set();
  const ctPk = arr.filter((p) => ctSet.has(p.id)).sort((a, b) => (ctDeclined(m, a.id) ? 1 : 0) - (ctDeclined(m, b.id) ? 1 : 0) || byName(a, b));
  if (ctPk.length) arr.splice(0, arr.length, ...arr.filter((p) => !ctSet.has(p.id)));
  const recs = c.kind === "match" ? topRecs(m, arr) : new Map();
  // gruppi, nell'ordine di prima: consigliati, disponibili quel giorno, di solito liberi, altri
  const groups = [["rec", "Consigliati", []], ["av", `Disponibili ${DOW_FULL[parse(date).getDay()]}`, []], ["habit", "Di solito liberi", []], ["other", "Altri", []], ["ct", "Già contattati", ctPk]];
  const ids = [...recs.keys()];
  const ordered = [...arr].sort((a, b) => (recs.has(b.id) - recs.has(a.id)) || (recs.has(a.id) ? ids.indexOf(a.id) - ids.indexOf(b.id) : 0));
  ordered.forEach((p) => {
    const a = getAvail(date, p.id);
    const k = recs.has(p.id) ? "rec" : a && a.status === "available" && !a.training ? "av"
      : awayOn(p, date) ? "other" // V39
      : !a && (m ? habitFit(m, p) === "yes" : !!habitFor(p, date)) ? "habit" : "other";
    groups.find((g) => g[0] === k)[2].push(p);
  });
  const secs = groups.filter((g) => g[2].length).map(([k, title, ps]) => {
    const sec = el("section", "pk-sec");
    const h = el("div", "pk-grp");
    if (k === "ct") { // V33: «Già contattati · 2 in attesa · 1 no»
      const nN = ps.filter((p) => ctDeclined(m, p.id)).length, nP = ps.length - nN;
      h.append(el("span", "", title + (nP ? ` · ${nP} in attesa` : "") + (nN ? ` · ${nN} no` : "")));
    } else h.append(el("span", "", title), el("span", "pk-n", String(ps.length)));
    const box = el("div", "pl-group");
    ps.forEach((p) => box.append(pkRow(p, { c, m, date, recs, rewrite: k === "ct" })));
    sec.append(h, box);
    return sec;
  });
  const empty = el("div", "empty", state.players.size ? "Nessun giocatore disponibile con questi filtri" : "Nessun giocatore: aggiungine uno dalla sezione Giocatori");
  // V40: nome nuovo nella ricerca = «+ Aggiungi … come ospite» (in cima se non c'è nessun risultato, in fondo se ce ne sono di simili)
  const gn = c.kind === "match" ? guestOffer(m, $("picker-search").value) : null;
  const gRow = gn ? guestAddRow(m, gn, () => {
    $("picker-search").value = "";
    if (seats(m) + 1 >= 4) picker.close(); else { renderPicker(); $("picker-list").scrollTop = 0; $("picker-search").focus(); }
  }) : null;
  const none = !secs.length;
  $("picker-list").replaceChildren(...(gRow && none ? [gRow] : none ? [empty] : gRow ? [...secs, gRow] : secs));
}

// V28: riga uguale a quelle della scheda Giocatori (iniziali, nome, affinità/preferito, lato, livello; sotto lo stato in un solo colore)
function pkRow(p, { c, m, date, recs, rewrite = false }) {
  if (isMobile() && c.kind === "match" && m) return pkRowM(p, { c, m, date, recs, rewrite }); // V41
  const rec = recs.has(p.id);
  const wrap = el("div", `prow pk-item sex-${p.sesso}` + (rec ? " rec" : "") + (waNumber(p.telefono) ? " has-wa" : ""));
  wrap.dataset.pid = p.id;
  const card = el("div", "pcard");
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  const ini = ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase();
  const av = el("span", "pr-av", ini);
  av.setAttribute("aria-hidden", "true");
  const main = el("div", "pr-main");
  const top = el("div", "pr-top");
  top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`));
  const mateId = m && c.team ? teamIds(m, c.team)[0] : null;
  const sc = (m && m.players.length ? affinity(p.id, m.players) : 0) + (mateId ? partnerScore(p.id, mateId) : 0);
  const favWith = c.kind === "match" && m ? (c.team ? teamIds(m, c.team) : m.players).filter((x) => isFav(p.id, x)) : [];
  const badWith = c.kind === "match" && m && c.team ? teamIds(m, c.team).filter((x) => badPair(p.id, x)) : [];
  if (favWith.length) top.append(Object.assign(icon("favorite", "fav"), { title: `Compagno preferito di ${favWith.map((x) => fullName(state.players.get(x))).join(", ")}` }));
  else if (badWith.length) top.append(Object.assign(icon("thumb_down", "aff bad"), { title: `Con ${fullName(state.players.get(badWith[0]))} non si è trovato bene (${badPair(p.id, badWith[0]).dn} volte pollice giù)` }));
  else if (sc >= AFFINITY_SHOW) top.append(Object.assign(icon("thumb_up", "aff good"), { title: "Consigliato" }));
  const side = sideBadge(p);
  if (side) top.append(side);
  top.append(el("span", "chip-level", fmtLevel(p.livello)));
  const a = getAvail(date, p.id);
  const st = pkStatus(a, p, date, m);
  const meta = el("div", "pr-meta");
  meta.append(el("span", st.cls, st.t));
  if (m && c.kind === "match" && m.contacted.includes(p.id)) {
    meta.append(el("span", "pr-sep", "·"));
    const s = ctDeclined(m, p.id) ? el("span", "st-contacted no", "ha detto no") : el("span", "st-contacted", "contattato");
    meta.append(s);
  }
  main.append(top, meta);
  if (rec) {
    const r = el("div", "pcard-rec");
    r.append(icon("star"), document.createTextNode(capFirst(recs.get(p.id).join(" · ") || "adatto a questa partita")));
    main.append(r);
  }
  card.append(av, main);
  const go = async () => {
    if (wrap.classList.contains("pk-done")) return;
    // feedback subito: spunta al posto delle iniziali, poi la riga esce
    wrap.classList.add("pk-done");
    av.replaceChildren(icon("check"));
    pkHold = true; pkPending = false;
    const ok = await pickPlayer(p);
    if (!ok) { pkHold = false; wrap.classList.remove("pk-done"); av.textContent = ini; if (pkPending) renderPicker(); return; }
    wrap.style.height = `${wrap.offsetHeight}px`;
    await new Promise((r) => setTimeout(r, 380));
    if (wrap.isConnected && !fsReduced()) { wrap.classList.add("pk-out"); wrap.style.height = "0px"; await new Promise((r) => setTimeout(r, 200)); }
    pkHold = false;
    if (picker.open) renderPicker();
  };
  card.addEventListener("click", go);
  card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  wrap.append(card);
  // il link WhatsApp sta accanto alla riga (un link dentro un pulsante non è valido)
  if (waNumber(p.telefono)) {
    const w = waButton(p, rewrite ? null : m); // V33e: riscrivi = chat vuota, non l'invito
    if (rewrite) { w.title = "Riscrivi su WhatsApp"; w.setAttribute("aria-label", "Riscrivi su WhatsApp a " + fullName(p)); } // V33
    wrap.append(w);
  }
  return wrap;
}

/* ------------------------------------------------------------------ *
 *  V41 (telefono): righe del foglio «Manca N» con le azioni a destra. Il tocco sulla riga non fa nulla:
 *  «Invita» (WhatsApp, se c'è il telefono) o «Contattato» + «+»; nei «Già contattati» ✓ (ha detto sì), ✗ (ha detto no), «Riscrivi».
 *  Pressione lunga = foglio con le altre azioni. Dopo Invita/Contattato la riga mostra «✓ Contattato · in attesa» ~1,2 s (pkHold: la lista non salta).
 * ------------------------------------------------------------------ */
let pkHoldT = null;
function pkConfirmHold() { // tiene ferma la lista ~1,2 s dall'ultima azione, poi la ridisegna (la riga passa in «Già contattati»)
  pkHold = true; pkPending = false;
  clearTimeout(pkHoldT);
  pkHoldT = setTimeout(() => { pkHold = false; if (picker.open) renderPicker(); }, 1200);
}
function pkAffIcon(p, c, m) {
  const mateId = c.team ? teamIds(m, c.team)[0] : null;
  const sc = (m.players.length ? affinity(p.id, m.players) : 0) + (mateId ? partnerScore(p.id, mateId) : 0);
  const favWith = (c.team ? teamIds(m, c.team) : m.players).filter((x) => isFav(p.id, x));
  const badWith = c.team ? teamIds(m, c.team).filter((x) => badPair(p.id, x)) : [];
  if (favWith.length) return Object.assign(icon("favorite", "fav"), { title: `Compagno preferito di ${favWith.map((x) => fullName(state.players.get(x))).join(", ")}` });
  if (badWith.length) return Object.assign(icon("thumb_down", "aff bad"), { title: `Con ${fullName(state.players.get(badWith[0]))} non si è trovato bene (${badPair(p.id, badWith[0]).dn} volte pollice giù)` });
  if (sc >= AFFINITY_SHOW) return Object.assign(icon("thumb_up", "aff good"), { title: "Consigliato" });
  return null;
}
function pkRowM(p, { c, m, date, recs, rewrite }) {
  const rec = recs.has(p.id), who = fullName(p), hasWa = !!waNumber(p.telefono);
  const wrap = el("div", `prow pk-item pk-m sex-${p.sesso}` + (rec ? " rec" : ""));
  wrap.dataset.pid = p.id;
  const card = el("div", "pcard");
  const main = el("div", "pr-main");
  const top = el("div", "pr-top");
  top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`));
  const ai = pkAffIcon(p, c, m);
  if (ai) top.append(ai);
  const st = pkStatus(getAvail(date, p.id), p, date, m);
  const meta = el("div", "pr-meta pk-m-meta");
  const sd = sideBadge(p, "pk-side");
  const hasLv = p.livello !== null && p.livello !== undefined && p.livello !== ""; // V41: parti mancanti e relativi separatori omessi
  if (sd) meta.append(sd, el("span", "pr-sep", "·"));
  if (hasLv) meta.append(el("span", "pk-lv", fmtLevel(p.livello)), el("span", "pr-sep", "·"));
  meta.append(el("span", "pk-m-st " + st.cls, st.t));
  main.append(top, meta);
  if (rec) {
    const r = el("div", "pcard-rec");
    r.append(icon("star"), document.createTextNode(capFirst(recs.get(p.id).join(" · ") || "adatto a questa partita")));
    main.append(r);
  }
  card.append(main);
  wrap.append(card);
  const acts = el("div", "pk-acts");
  wrap.append(acts);
  const nowPartita = `alla partita delle ${m.time}`;
  const btn = (cls, ic, label, fn, off = "") => { // 44x44 con nome per i lettori di schermo; spento = il tocco dice il motivo
    const b = el("button", `pk-act ${cls}`);
    b.type = "button";
    if (ic === "wa") b.innerHTML = WA_SVG; else b.append(icon(ic));
    b.title = off ? `${label}: ${off}` : label;
    b.setAttribute("aria-label", off ? `${label}: non possibile, ${off}` : label);
    if (off) { b.setAttribute("aria-disabled", "true"); b.classList.add("is-off"); }
    b.addEventListener("click", (e) => { e.stopPropagation(); if (off) { toast(off, 2500); return; } fn(b); });
    acts.append(b);
    return b;
  };
  const done = (txt) => { // conferma al posto dei pulsanti (stessa altezza)
    const okEl = el("span", "oq-done pk-done-msg");
    okEl.setAttribute("role", "status");
    okEl.append(icon("check_circle"), el("span", "", txt));
    acts.replaceChildren(okEl);
  };
  const undoDone = () => { pkHold = false; clearTimeout(pkHoldT); if (picker.open) renderPicker(); };
  const joinChk = checkJoin(p.id, m);
  const join = async () => { // «+»: stessa strada di prima (pickPlayer): spunta, poi la riga esce; il foglio si chiude solo se la partita è completa
    if (wrap.classList.contains("pk-done")) return;
    wrap.classList.add("pk-done");
    pkHold = true; pkPending = false; clearTimeout(pkHoldT);
    const ok = await pickPlayer(p);
    if (!ok) { pkHold = false; wrap.classList.remove("pk-done"); if (pkPending) renderPicker(); return; }
    wrap.style.height = `${wrap.offsetHeight}px`;
    await new Promise((r) => setTimeout(r, 380));
    if (wrap.isConnected && !fsReduced()) { wrap.classList.add("pk-out"); wrap.style.height = "0px"; await new Promise((r) => setTimeout(r, 200)); }
    pkHold = false;
    if (picker.open) renderPicker();
  };
  if (rewrite) { // «Già contattati»
    const declined = ctDeclined(m, p.id);
    if (!declined) {
      btn("pk-yes", "check", `Ha detto sì: aggiungi ${who} ${nowPartita}`, async () => {
        const willFull = new Set([...m.players, p.id]).size + guestsOf(m).length >= 4;
        pkHold = true; pkPending = false;
        const ok = await contactedConfirm(m, p.id);
        pkHold = false;
        if (ok && willFull) picker.close(); else if (picker.open) renderPicker();
      }, joinChk.ok ? "" : joinChk.reason).title = "Ha detto sì: aggiungi alla partita";
      btn("pk-no", "close", `Ha detto no: ${who}`, async () => { pkHold = true; pkPending = false; await contactedNotAvailable(m, p.id); pkHold = false; if (picker.open) renderPicker(); }).title = "Ha detto no";
    }
    if (hasWa) btn("pk-rw", "wa", `Riscrivi su WhatsApp a ${who}`, () => openWhatsApp(waNumber(p.telefono), "")).title = "Riscrivi su WhatsApp";
  } else {
    const cc = checkContact(p.id, m);
    const contact = async () => { // «Contattato» (anche dal foglio della pressione lunga, per chi ha il telefono ma lo si è sentito a voce)
      pkConfirmHold(); done("Contattato · in attesa");
      if (await dropOnContacted({ pid: p.id, from: { kind: "panel" } }, m)) toast(`${who} segnato tra i contattati`, 2500); else undoDone();
    };
    wrap._contact = contact;
    if (hasWa) btn("pk-invite", "wa", `Invita ${who} su WhatsApp`, () => { pkConfirmHold(); done("Contattato · in attesa"); waInvite(p, m); }).append(el("span", "", "Invita"));
    else btn("pk-ctb", "call", `Segna ${who} come contattato per la partita delle ${m.time}`, contact, cc.ok ? "" : cc.reason).append(el("span", "", "Segna contattato"));
    btn("pk-add", "person_add", `Aggiungi ${who} ${nowPartita}`, join, joinChk.ok ? "" : joinChk.reason);
  }
  attachMatchLongPress(wrap, p, (pl) => openPkSheet(pl, m, c, wrap), false);
  return wrap;
}
// V41: pressione lunga su una riga = foglio con le altre azioni (stesso #match-sheet delle partite)
function openPkSheet(p, m, c, wrap) {
  const dlg = $("match-sheet");
  if (dlg.open) return;
  const who = fullName(p), hasWa = !!waNumber(p.telefono);
  $("ms-title").textContent = `${p.cognome} ${p.nome}`;
  const sd = p.lato ? (p.lato === "X" ? "DX/SX" : p.lato === "D" ? "DX" : "SX") + (p.adatta ? "⇄" : "") : "";
  $("ms-sub").textContent = [sd, p.livello === null || p.livello === undefined || p.livello === "" ? "" : fmtLevel(p.livello), `Partita ${m.time}`].filter(Boolean).join(" · ");
  const click = (k) => () => wrap.querySelector(`.${k}`)?.click(); // stessa azione del pulsante della riga (con conferma e blocco della lista)
  const av = getAvail(m.date, p.id), said = m.contacted.includes(p.id), dayTxt = fmtDayOnly.format(parse(m.date));
  const rows = [];
  if (checkJoin(p.id, m).ok) rows.push(["person_add", "Aggiungi alla partita", click("pk-add")]);
  if (hasWa) rows.push(["chat", said ? "Riscrivi su WhatsApp" : "Invita su WhatsApp", said ? () => openWhatsApp(waNumber(p.telefono), "") : click("pk-invite")]);
  if (!said && checkContact(p.id, m).ok && wrap._contact) rows.push(["call", "Segna contattato", () => wrap._contact()]);
  if (!(av && av.status === "unavailable")) rows.push(["event_busy", `Non disponibile ${dayTxt}`, () => quickUnavailable(p, m)]);
  rows.push(["person", "Apri profilo", () => openPlayerStats(p.id)]);
  $("ms-list").replaceChildren(...rows.map(([ic, label, fn]) => {
    const b = el("button", "ms-act");
    b.type = "button";
    b.append(icon(ic), el("span", "", label));
    b.addEventListener("click", () => { dlg.close(); fn(); });
    return b;
  }));
  lpOpenedAt = Date.now();
  dlg.showModal();
}

async function pickPlayer(p) {
  const c = pickerCtx;
  const d = { pid: p.id, from: { kind: "panel" } };
  const m = c.matchId ? matchById(c.matchId) : null;
  let ok;
  if (c.kind === "match") ok = await dropOnMatch(d, m, c.team || null);
  else if (c.kind === "contacted") ok = await dropOnContacted(d, m);
  else ok = await dropOnZone(d, c.date, c.status);
  if (!ok) return false; // il motivo è già stato mostrato
  const where = c.kind === "match" ? (c.team ? `alla coppia ${c.team}` : "alla partita") : c.kind === "contacted" ? "ai contattati" : c.status === "available" ? "ai disponibili" : "agli indisponibili";
  const aw = m && c.kind === "match" ? awayOn(p, m.date) : null; // V39: aggiunto a mano pur essendo fuori sede / assente / infortunato: lo si dice, senza bloccare
  toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} ${where}` + (aw ? `. Attenzione: ${aw.txt.replace(/^./, (x) => x.toLowerCase())}` : ""), aw ? 5000 : 2500);
  // partita (o coppia scelta) completa: il pannello si chiude da solo
  // (conto sui dati di prima più questo giocatore: l'aggiornamento dal database può arrivare dopo)
  if (c.kind === "match" && m) {
    const inTeam = new Set(c.team ? [...teamIds(m, c.team), p.id] : []);
    if (new Set([...m.players, p.id]).size + guestsOf(m).length >= 4 || inTeam.size >= 2) picker.close();
  }
  return true;
}

/* ------------------------------------------------------------------ *
 *  Allenamenti: schede nel planning
 * ------------------------------------------------------------------ */
const shortName = (p) => `${p.cognome} ${p.nome ? p.nome[0] + "." : ""}`;
const trainingPlayers = (t) => t.players.map((id) => state.players.get(id)).filter(Boolean).sort(byName);
const timeRange = (t) => (t.end ? `${t.time}–${t.end}` : t.time);

// PC: allenamento di squadra nel tabellone = la stessa fascia del telefono (trainingBand); le lezioni restano righe compatte
// V37b: prima qui c'era una scheda tl-train con testata, squadra ed elenco a 2 colonne
function tlTrainingCard(t) {
  if (t.lesson) return tlLessonCard(t);
  return trainingBand(t, true);
}

// V36: fascia piatta e bassa (famiglia delle lezioni), non una scheda in rilievo (V37b: telefono e PC)
// V36b: gli allenamenti di squadra sono da 4, 8 o 12: la riga 2 mostra TUTTI i cognomi in griglia a 4 colonne (niente «+N»)
function trainingCap(n) { return n <= 0 ? 0 : n <= 4 ? 4 : n <= 8 ? 8 : n <= 12 ? 12 : n; } // V36b
// V42: sessione con allenatore (partita guidata / allenamento in 4, 90'): training con coachId e senza lesson (le lezioni Playtomic hanno lesson: true)
const isCoachSession = (t) => !!t && t.kind === "training" && !t.lesson && !!t.coachId;
const COACH_KINDS = { guidata: { label: "Partita guidata", icon: "sports_tennis" }, allenamento: { label: "Allenamento", icon: "exercise" } };
const coachKindOf = (t) => (COACH_KINDS[t.coachKind] ? t.coachKind : "guidata");
// capienza: la sessione con allenatore è da 4 (oltre 4 non si blocca: si sale a 8, 12 come gli altri)
const trCapOf = (t, n = t.players.length) => (isCoachSession(t) ? Math.max(4, trainingCap(n)) : trainingCap(n));
// 1 allenatore ogni 4 allievi (con 0 giocatori: 1)
const coachesNeeded = (n) => (n <= 0 ? 1 : Math.max(1, Math.ceil(trainingCap(n) / 4)));
const trCoachIds = (t) => (Array.isArray(t.coachIds) ? t.coachIds.filter((id) => coachById(id)) : []);
// quanti allenatori mancano a un allenamento di squadra. Solo se i coachIds sono stati salvati (gli allenamenti di prima non li hanno: nessun avviso),
// solo oggi e in futuro, mai per le sessioni con allenatore, le lezioni e gli orari fissi vuoti
function coachesMissing(t) {
  if (t.ghost || t.lesson || isCoachSession(t) || !Array.isArray(t.coachIds) || t.date < todayStr || !t.players.length) return 0;
  return Math.max(0, coachesNeeded(t.players.length) - trCoachIds(t).length);
}
const coachNames = (ids) => ids.map((id) => coachById(id)).filter(Boolean).map((c) => c.name);
// V42: colore, titolo e nome dell'allenamento (squadra o sessione con allenatore)
function trLook(t) {
  const sq = squadById(t.squadId);
  if (isCoachSession(t)) {
    const co = coachById(t.coachId), k = COACH_KINDS[coachKindOf(t)];
    return { sq, co, color: co ? co.color : "", ic: k.icon, kind: k.label, name: `${k.label}${co ? " · " + co.name.split(/\s+/).slice(-1)[0] : ""}`,
      full: `${k.label}${co ? " con " + co.name : ""}` };
  }
  return { sq, co: null, color: sq ? sq.color : "", ic: "exercise", kind: "Allenamento", name: sq ? sq.name : "Allenamento", full: `Allenamento${sq ? " " + sq.name : ""}` };
}
// V38: allenamenti di squadra incompleti da mostrare in «Da completare»: solo oggi e il giorno prima (la domenica non c'è: di sabato anche il lunedì).
// today = l'«oggi» della lista che chiama (telefono: fmt(new Date()), PC: todayStr). Un allenamento già finito oggi non compare.
function openTrainings(today = todayStr, now = new Date()) {
  const t0 = parse(today), days = [today];
  let nx = addDays(t0, 1);
  days.push(fmt(nx));
  if (nx.getDay() === 0) days.push(fmt(addDays(t0, 2))); // domani è domenica: si guarda anche il lunedì
  const nowHM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const ghosts = days.flatMap((d) => slotGhostsOn(d));
  const seen = new Set();
  return [...allTrainings().filter((t) => days.includes(t.date)), ...ghosts]
    .filter((t) => !t.lesson && !seen.has(t.id) && seen.add(t.id))
    .filter((t) => !(t.date === today && (t.end || t.time) <= nowHM)) // già finito
    // V42: incompleto = giocatori sotto la capienza (la sessione con allenatore è da 4, anche con 0) oppure allenatori che mancano
    .filter((t) => t.ghost || (isCoachSession(t) ? t.players.length < trCapOf(t) : t.players.length > 0 && t.players.length < trainingCap(t.players.length)) || coachesMissing(t) > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}
const openTrainingOf = (t) => (t.ghost ? openTrainingDialog(t.date, null, t) : openTrainingDialog(t.date, t)); // V38
// V38: dati comuni di un allenamento da completare (nome squadra, cognomi, capienza)
function trainingInfo(t) {
  const lk = trLook(t), sq = lk.sq, ps = trainingPlayers(t).slice().sort((a, b) => a.cognome.localeCompare(b.cognome, "it"));
  const cap = trCapOf(t, ps.length), d = parse(t.date);
  const miss = coachesMissing(t); // V42
  const playersInc = !t.ghost && ps.length < cap && (ps.length > 0 || isCoachSession(t));
  // V42: «6/8»; solo allenatori mancanti: «manca 1 allenatore»; entrambi: «6/8» più l'icona dell'allenatore (la mette chi disegna la riga)
  const count = t.ghost ? "da scegliere" : playersInc ? `${ps.length}/${cap}` : miss ? `manca ${miss} allenator${miss === 1 ? "e" : "i"}` : `${ps.length}/${cap}`;
  const coaches = isCoachSession(t) ? [] : coachNames(trCoachIds(t));
  const label = `${lk.full}, ${fmtLong.format(d)} alle ${timeRange(t)}, ` +
    (t.ghost ? "orario fisso, ancora nessun giocatore: da scegliere" : `${ps.length} giocatori su ${cap}: ${ps.map((p) => `${p.nome} ${p.cognome}`).join(", ")}`) +
    (coaches.length ? `. Allenatori: ${coaches.join(", ")}` : "") + (miss ? `. Manca${miss === 1 ? "" : "no"} ${miss} allenator${miss === 1 ? "e" : "i"}` : "");
  return { sq, lk, ps, cap, d, count, label, miss, playersInc };
}
function trainingCard(t) {
  if (t.lesson) return lessonCard(t);
  return trainingBand(t, !isMobile()); // V37b: anche al PC la stessa fascia
}
// V37b: la fascia (telefono e PC). pc = niente pressione lunga; la griglia dei cognomi la decide il CSS (2 colonne nelle colonne strette del tabellone, 4 dove c'è spazio)
function trainingBand(t, pc = false) {
  const lk = trLook(t), sq = lk.sq, coachSes = isCoachSession(t); // V42
  const ps = trainingPlayers(t).slice().sort((a, b) => a.cognome.localeCompare(b.cognome, "it") || a.nome.localeCompare(b.nome, "it"));
  const cap = trCapOf(t, ps.length); // V36b (V42: la sessione con allenatore è da 4 anche vuota)
  const inc = !t.ghost && ps.length < cap && (ps.length > 0 || coachSes); // V36b: incompleto
  const c = el("div", "tr-band" + (pc ? " pc" : "") + (t.ghost ? " ghost" : "") + (coachSes ? " coach" : ""));
  if (lk.color) c.style.setProperty("--squad", lk.color);
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  const dl = fmtLong.format(parse(t.date));
  const cIds = coachSes ? [] : trCoachIds(t), cMiss = coachesMissing(t);
  c.setAttribute("aria-label", `${lk.full}, ${dl} alle ${timeRange(t)}, ` +
    (t.ghost ? `orario fisso, ancora senza giocatori: ${pc ? "clicca" : "tocca"} per scegliere chi si allena`
      : `${ps.length} giocator${ps.length === 1 ? "e" : "i"}${inc ? " su " + cap : ""}${ps.length ? ": " + ps.map((p) => `${p.nome} ${p.cognome}`).join(", ") : ""}`) +
    (cIds.length ? `. Allenatori: ${coachNames(cIds).join(", ")}` : "") + (cMiss ? `. Manca ${cMiss} allenator${cMiss === 1 ? "e" : "i"}` : ""));
  if (pc) c.title = t.ghost ? "Allenamento fisso della squadra: clic per scegliere chi si allena (o trascina qui un giocatore)" : "Clic per modificare l'allenamento (trascina qui un giocatore per aggiungerlo)";
  const r1 = el("div", "trb-r1");
  const n = el("span", "trb-n" + (inc ? " inc" : "")); // V36b
  if (!t.ghost) {
    n.append(document.createTextNode(inc ? `${ps.length}/${cap}` : String(ps.length)));
    n.setAttribute("aria-hidden", "true"); // V46: senza icona; il «6 su 8 giocatori» è già nell'aria-label della fascia
    n.title = `${ps.length} giocator${ps.length === 1 ? "e" : "i"}${inc ? " su " + cap : ""}`;
  }
  const sqEl = el("span", "trb-sq", lk.name);
  if (coachSes) sqEl.title = lk.full;
  // V46: al PC la riga 1 è solo orario + conteggio (mai tagliati); icona e nome squadra scendono nella riga «chi» (r3) sopra la griglia dei cognomi
  const icEl = icon(lk.ic, "trb-ic");
  if (pc) r1.append(el("span", "trb-time", timeRange(t)));
  else r1.append(icEl, el("span", "trb-time", timeRange(t)), sqEl);
  // V42: allenatori di squadra = cerchietti colorati con le iniziali; se ne mancano, un cerchietto tratteggiato «+1» in --warn-text.
  // Telefono: in riga 1 dopo il nome. PC (colonne da ~150px, dove l'orario e il conteggio riempiono già la riga 1): riga 3 propria, sotto l'orario.
  let cg = null;
  if (!t.ghost && !coachSes && (cIds.length || cMiss)) {
    cg = el("span", "trb-coaches");
    cIds.forEach((id) => {
      const co = coachById(id);
      const dot = el("span", "trb-co", coachInitials(co.name));
      dot.style.setProperty("--co", co.color);
      coachTap(dot, co); // V50
      cg.append(dot);
    });
    if (cMiss) cg.append(el("span", "trb-co miss", `+${cMiss}`));
    cg.title = (cIds.length ? `Allenatori: ${coachNames(cIds).join(", ")}` : "Nessun allenatore") + (cMiss ? ` · manca ${cMiss}` : "");
    cg.setAttribute("role", "group"); // V50: i pallini sono tocchi, non un'immagine
    cg.setAttribute("aria-label", cg.title);
    if (!pc) r1.append(cg);
  }
  // PC: la sessione con allenatore mostra «Partita guidata · Rossi» in riga 3 (nella riga 1 non c'è posto)
  let r3 = null;
  if (pc && coachSes && lk.co) {
    r3 = el("div", "trb-r3");
    const dot = el("span", "trb-co", coachInitials(lk.co.name));
    dot.style.setProperty("--co", lk.co.color);
    coachTap(dot, lk.co); // V50
    r3.append(icEl, dot, el("span", "trb-ct", `${lk.co.name.split(/\s+/).slice(-1)[0]} · ${lk.kind}`)); // cognome prima: se manca posto si taglia il tipo (c'è già l'icona)
    r3.title = lk.full;
  } else if (pc) { // V46: icona + nome squadra + pallini allenatori; se non ci stanno insieme, i pallini vanno a capo
    r3 = el("div", "trb-r3");
    r3.append(icEl, sqEl);
    if (cg) r3.append(cg);
    if (cMiss) r3.append(el("span", "trb-ct miss", `manca ${cMiss} all.`));
  }
  r1.append(n);
  const r2 = el("div", "trb-r2");
  if (t.ghost) r2.textContent = pc ? "Chi si allena?" : "Chi si allena? Tocca per scegliere";
  else if (!ps.length) r2.textContent = "Nessuno";
  else { // V36b: griglia 4 colonne, cognome (con iniziale se omonimi), segnaposto «—» fino alla capienza
    r2.classList.add("trb-grid");
    const cnt = {};
    ps.forEach((p) => { const k = p.cognome.toLowerCase(); cnt[k] = (cnt[k] || 0) + 1; });
    ps.forEach((p) => {
      const dup = cnt[p.cognome.toLowerCase()] > 1 && p.nome;
      const cell = el("span", "trb-nm", dup ? `${p.cognome} ${p.nome.charAt(0).toUpperCase()}.` : p.cognome);
      cell.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}`;
      r2.append(cell);
    });
    for (let i = ps.length; i < cap; i++) { const ph = el("span", "trb-nm trb-ph", "\u2014"); ph.setAttribute("aria-hidden", "true"); r2.append(ph); }
  }
  c.append(r1, ...(r3 ? [r3] : []), r2);
  const open = () => (t.ghost ? openTrainingDialog(t.date, null, t) : openTrainingDialog(t.date, t));
  c.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  c.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === c) { e.preventDefault(); open(); } });
  trainingDropTarget(c, t);
  if (!pc) attachMatchLongPress(c, t, openTrainingSheet);
  return c;
}
// V36: pressione lunga su una fascia di allenamento = foglio dal basso (stesso #match-sheet delle partite)
function openTrainingSheet(t) {
  const dlg = $("match-sheet");
  if (dlg.open) return;
  const lk = trLook(t);
  const ps = trainingPlayers(t);
  const d = fmtLong.format(parse(t.date));
  const cap = trCapOf(t, ps.length), miss = coachesMissing(t);
  $("ms-title").textContent = `${d.charAt(0).toUpperCase()}${d.slice(1)} · ${timeRange(t)}`;
  $("ms-sub").textContent = `${isCoachSession(t) ? lk.full : lk.name} · ${t.ghost ? "nessun giocatore" : (ps.length < cap && (ps.length || isCoachSession(t))) ? `${ps.length} su ${cap}` : `${ps.length} giocator${ps.length === 1 ? "e" : "i"}`}` +
    (miss ? ` · manca ${miss} allenator${miss === 1 ? "e" : "i"}` : ""); // V42
  const rows = [["edit", "Modifica", () => (t.ghost ? openTrainingDialog(t.date, null, t) : openTrainingDialog(t.date, t))]];
  // «Salta questa settimana» ha senso solo per l'orario fisso ancora vuoto (è la stessa azione del pulsante nella finestra)
  if (t.ghost) rows.push(["event_busy", "Salta questa settimana", () => skipTrainingSlot(t)]);
  if (!t.ghost) rows.push(["delete", "Elimina", () => deleteTraining(t), true]);
  $("ms-list").replaceChildren(...rows.map(([ic, label, fn, danger]) => {
    const b = el("button", "ms-act" + (danger ? " danger" : ""));
    b.type = "button";
    b.append(icon(ic), el("span", "", label));
    b.addEventListener("click", () => { dlg.close(); fn(); });
    return b;
  }));
  lpOpenedAt = Date.now();
  dlg.showModal();
}

/* ------------------------------------------------------------------ *
 *  Lezioni da Playtomic
 *  Documenti "matches" con kind: "training" e lesson: true, {coachId, court,
 *  ptNames (chi si allena come scritto su Playtomic), ptUnknown (nomi non trovati)}.
 *  Contano come allenamenti (chi è a lezione risulta occupato), ma si vedono
 *  diverse: colore dell'allenatore, "Lezione doppia", icona della lezione.
 *  Arrivano da Playtomic Manager con importPlaytomic (più sotto).
 * ------------------------------------------------------------------ */
// colori degli allenatori: lontani da quelli che hanno un significato (arancio = da organizzare, verde = disponibile,
// rosa e blu = donna e uomo, rosso = errore), così le lezioni restano sullo sfondo
const COACH_COLORS = ["#8e4ec6", "#00a2c7", "#0b5f73", "#5b2a86", "#60646c", "#8a7d55", "#8f1f4b", "#6e56cf", "#2f7d8c", "#7c6f99", "#4b5563", "#9a8478"];
let ptPaletteFor = null; // allenatore di cui si sta scegliendo il colore
// un colore scelto con la tavolozza vecchia (arancio, verde, rosa, blu, rosso) si confonde con i colori che hanno un significato:
// si mostra al suo posto il primo libero della tavolozza nuova (sempre lo stesso, finché non se ne sceglie un altro)
const coachList = () => {
  const list = Object.entries(state.pt.coaches || {}).map(([id, c]) => ({ id, name: c.name || "Allenatore", color: c.color || COACH_COLORS[0], manual: !!c.manual })) // V42: manual = non è su Playtomic
    .sort((a, b) => a.id.localeCompare(b.id));
  const used = new Set(list.map((c) => c.color).filter((x) => COACH_COLORS.includes(x)));
  list.forEach((c) => {
    if (COACH_COLORS.includes(c.color)) return;
    c.color = COACH_COLORS.find((x) => !used.has(x)) || COACH_COLORS[0];
    used.add(c.color);
  });
  return list.sort((a, b) => a.name.localeCompare(b.name, "it"));
};
const coachById = (id) => coachList().find((c) => c.id === id) || null;
const lessonSize = (t) => Math.max(t.ptSize || 0, (t.ptNames || []).length, t.players.length);
function lessonLabel(t, short = false) {
  const n = lessonSize(t);
  const kind = { 1: "individuale", 2: "doppia", 3: "tripla" }[n];
  if (short) return kind ? { 1: "Ind.", 2: "Dop.", 3: "Tri." }[n] : "Lez.";
  return kind ? `Lezione ${kind}` : "Lezione";
}
const lessonUnknown = (t) => (t.ptUnknown || []).filter(Boolean);

// Nome di Playtomic che non è tra i giocatori: si crea il giocatore (nome e cognome già scritti)
// e lo si mette subito nella lezione al posto del nome non trovato
const capWords = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
// Nome di Playtomic sistemato: il giocatore entra nella lezione e il nome esce dai "non trovati"
async function assignLessonName(t, nm, pid, rowEl) {
  trSel.add(pid);
  renderTrainingList();
  rowEl?.remove();
  const ok = await run(() => updateDoc(matchRef(t.id), { players: arrayUnion(pid), ptUnknown: arrayRemove(nm), updatedAt: serverTimestamp() }));
  if (!ok) return false;
  t.ptUnknown = lessonUnknown(t).filter((x) => x !== nm);
  if (!t.ptUnknown.length) $("tr-lesson").querySelector(".tr-unk-list")?.remove();
  return true;
}
function newPlayerFromLesson(t, nm, rowEl) {
  const w = capWords(nm.trim().replace(/\s+/g, " ")).split(" ");
  const prefill = { nome: w[0] || "", cognome: w.slice(1).join(" ") };
  openPlayerDialog(null, prefill, async (pid) => {
    if (!(await assignLessonName(t, nm, pid, rowEl))) return;
    const p = state.players.get(pid);
    toast(`${p ? `${p.nome} ${p.cognome}` : nm} creato e aggiunto alla lezione`, 2500);
  });
  const f = $("player-form");
  (prefill.cognome ? f.elements.sesso : f.elements.cognome).focus();
}
// Da "Da fare": stesso giocatore nuovo, ma senza aprire la lezione
function newPlayerForLessonName(t, nm) {
  const w = capWords(nm.trim().replace(/\s+/g, " ")).split(" ");
  const prefill = { nome: w[0] || "", cognome: w.slice(1).join(" ") };
  openPlayerDialog(null, prefill, async (pid) => {
    const ok = await run(() => updateDoc(matchRef(t.id), { players: arrayUnion(pid), ptUnknown: arrayRemove(nm), updatedAt: serverTimestamp() }));
    if (!ok) return;
    const p = state.players.get(pid);
    toast(`${p ? `${p.nome} ${p.cognome}` : nm} creato e aggiunto alla lezione delle ${t.time}`, 2500);
  });
  const f = $("player-form");
  (prefill.cognome ? f.elements.sesso : f.elements.cognome).focus();
}
// Giocatori simili a un nome non trovato: stesso nome o cognome, inizio del nome ("giuli" -> Giulia),
// una lettera sbagliata. I più somiglianti per primi, al massimo 4.
const PT_FILLER = new Set(["amico", "amica", "di", "del", "della", "lez", "lezione", "con", "e", "in"]);
function ptSuggest(nm, t) {
  const words = ptNorm(nm).split(" ").filter((w) => w.length >= 2 && !PT_FILLER.has(w));
  if (!words.length) return [];
  const taken = new Set(t.players);
  return [...state.players.values()].filter((p) => !taken.has(p.id)).map((p) => {
    const parts = [ptNorm(p.nome), ptNorm(p.cognome), ptNorm(p.nickname || "")].filter(Boolean).flatMap((x) => [x, ...x.split(" ")]);
    let score = 0;
    words.forEach((w) => {
      let best = 0;
      parts.forEach((x) => {
        if (x === w) best = Math.max(best, 3);
        else if (w.length >= 3 && x.startsWith(w)) best = Math.max(best, 2);
        else if (w.length >= 4 && levenshtein(w, x) <= (w.length >= 7 ? 2 : 1)) best = Math.max(best, 1);
      });
      score += best;
    });
    return { p, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.p.cognome.localeCompare(b.p.cognome, "it")).slice(0, 4).map((x) => x.p);
}

/* ------------------------------------------------------------------ *
 *  V40: ospiti nelle partite. Un nome scritto nella ricerca che non è tra i giocatori si mette subito nella partita
 *  (m.guests: testo come scritto). Occupa un posto (seats), non è un giocatore: niente livello, lato, sesso, statistiche.
 *  Si collega o si crea il giocatore dopo, con lo stesso flusso dei nomi non trovati delle lezioni.
 * ------------------------------------------------------------------ */
const cleanGuest = (s) => capWords(String(s || "").trim().replace(/\s+/g, " "));
const guestKey = (s) => ptNorm(s).split(" ").filter(Boolean).sort().join(" ");
// il testo cercato (≥ 2 lettere) non è esattamente un giocatore e c'è un posto libero: restituisce il nome da proporre come ospite
function guestOffer(m, raw) {
  if (!m || m.kind === "training") return null;
  const nm = cleanGuest(raw);
  if (nm.replace(/\s/g, "").length < 2 || seats(m) >= 4) return null;
  const k = guestKey(nm);
  if ([...state.players.values()].some((p) => guestKey(`${p.nome} ${p.cognome}`) === k)) return null;
  if (guestsOf(m).some((g) => guestKey(g) === k)) return null;
  return nm;
}
async function addGuest(m, raw) {
  const cur = matchById(m.id) || m;
  const nm = cleanGuest(raw);
  if (!nm) return false;
  if (seats(cur) >= 4) { toast("La partita è già completa"); return false; }
  if (!(await run(() => updateDoc(matchRef(m.id), { guests: arrayUnion(nm), updatedAt: serverTimestamp() })))) return false;
  undoToast(`${nm} aggiunto come ospite`, async () => {
    if (!matchById(m.id)) throw new Error("la partita non c'è più");
    await updateDoc(matchRef(m.id), { guests: arrayRemove(nm) });
  });
  return true;
}
async function removeGuest(m, nm) {
  if (!(await run(() => updateDoc(matchRef(m.id), { guests: arrayRemove(nm), guestsOk: arrayRemove(nm), updatedAt: serverTimestamp() })))) return;
  undoToast(`${nm} tolto dalla partita delle ${m.time}`, async () => {
    const cur = matchById(m.id);
    if (!cur) throw new Error("la partita non c'è più");
    if (seats(cur) >= 4) throw new Error("nel frattempo la partita è stata completata");
    await updateDoc(matchRef(m.id), { guests: arrayUnion(nm) });
  });
}
// «Lascia ospite»: la riga nei promemoria non compare più
async function keepGuest(m, nm) {
  if (!(await run(() => updateDoc(matchRef(m.id), { guestsOk: arrayUnion(nm) })))) return;
  undoToast(`${nm} resta ospite`, async () => { await updateDoc(matchRef(m.id), { guestsOk: arrayRemove(nm) }); });
}
// riga «+ Aggiungi «Mario Rossi» come ospite» (foglio Manca N e colonna Giocatori)
function guestAddRow(m, nm, after) {
  const b = el("button", "guest-add");
  b.type = "button";
  const tx = el("span", "ga-txt");
  tx.append(document.createTextNode("Aggiungi "), el("strong", "", `«${nm}»`), document.createTextNode(" come ospite"));
  b.append(icon("person_add"), tx);
  b.title = "Lo metti subito nella partita, senza scheda: lo colleghi a un giocatore più tardi";
  b.addEventListener("click", async () => { b.disabled = true; if (await addGuest(m, nm)) after(); else b.disabled = false; });
  return b;
}
function guestLinkBtn(m, nm, labelled = false) {
  const b = el("button", "guest-link" + (labelled ? " lab" : " icon-btn sm"));
  b.type = "button";
  b.title = `Collega «${nm}» a un giocatore o crealo`;
  b.setAttribute("aria-label", `Collega ${nm} a un giocatore`);
  b.append(icon("link"));
  if (labelled) b.append(el("span", "", "Collega"));
  b.addEventListener("click", (e) => { e.stopPropagation(); openGuestLink(m, nm); });
  return b;
}
const guestRemoveBtn = (m, nm) => iconBtn("close", `Togli ${nm} dalla partita`, () => removeGuest(m, nm), "sm guest-rm");
// riga ospite nell'elenco della partita (telefono e pannello PC)
function guestChip(m, nm) {
  const c = el("div", "chip guest");
  c.title = `${nm} · ospite: non è tra i giocatori`;
  c.append(el("span", "chip-name", nm), el("span", "guest-tag", "ospite"), guestLinkBtn(m, nm, true), guestRemoveBtn(m, nm));
  return c;
}
const guestWhen = (m) => { const d = parse(m.date); return `${relDay(m.date) || `${fmtWeekday.format(d).replace(".", "")} ${d.getDate()}`} · ${m.time}`; };
// ospite collegato a un giocatore (o appena creato): il posto resta lo stesso
async function linkGuest(m, nm, pid) {
  const ok = await run(() => updateDoc(matchRef(m.id), { players: arrayUnion(pid), guests: arrayRemove(nm), guestsOk: arrayRemove(nm), updatedAt: serverTimestamp() }));
  if (ok) { const p = state.players.get(pid); toast(`${p ? fullName(p) : nm} collegato: non è più un ospite`, 3000); }
  return ok;
}
function newPlayerForGuest(m, nm) {
  const w = cleanGuest(nm).split(" ");
  const prefill = { nome: w[0] || "", cognome: w.slice(1).join(" ") };
  openPlayerDialog(null, prefill, async (pid) => {
    if (!(await linkGuest(m, nm, pid))) return;
    const p = state.players.get(pid);
    toast(`${p ? fullName(p) : nm} creato e messo nella partita delle ${m.time}`, 2500);
  });
  const f = $("player-form");
  (prefill.cognome ? f.elements.sesso : f.elements.cognome).focus();
}
// foglio «Collega»: giocatori simili (ptSuggest), ricerca nell'elenco, «Crea giocatore»
function openGuestLink(m, nm) {
  const dlg = $("guest-dialog");
  $("gd-title").textContent = nm;
  $("gd-sub").textContent = `Ospite · Partita ${guestWhen(m)}`;
  const body = $("gd-body");
  const taken = new Set(m.players);
  const pickRow = (p) => {
    const b = el("button", `gd-row sex-${p.sesso}`);
    b.type = "button";
    b.append(el("span", "gd-av", ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase()), el("span", "gd-nm", `${p.cognome} ${p.nome}`),
      el("span", "chip-level", fmtLevel(p.livello)), icon("link", "gd-go"));
    b.title = `«${nm}» è ${fullName(p)}`;
    b.addEventListener("click", async () => { dlg.close(); await linkGuest(m, nm, p.id); });
    return b;
  };
  const sug = ptSuggest(nm, m);
  const sec = el("div", "gd-sec");
  sec.append(el("div", "gd-h", sug.length ? "È uno di questi?" : "Nessun giocatore simile"));
  const list = el("div", "gd-list");
  sug.forEach((p) => list.append(pickRow(p)));
  sec.append(list);
  const sr = el("label", "gd-search");
  const inp = el("input");
  inp.type = "search"; inp.placeholder = "Cerca nell'elenco…"; inp.autocomplete = "off"; inp.setAttribute("aria-label", "Cerca nell'elenco dei giocatori");
  sr.append(icon("search"), inp);
  const res = el("div", "gd-list gd-res");
  inp.addEventListener("input", () => {
    const q = ptNorm(inp.value);
    const hits = q.length < 2 ? [] : [...state.players.values()].filter((p) => !taken.has(p.id) && ptNorm(`${p.nome} ${p.cognome}`).includes(q)).sort(byName).slice(0, 5);
    res.replaceChildren(...hits.map(pickRow));
  });
  const nw = el("button", "gd-row gd-new");
  nw.type = "button";
  nw.append(icon("person_add"), el("span", "gd-nm", `Crea giocatore «${nm}»`), icon("chevron_right", "gd-go"));
  nw.addEventListener("click", () => { dlg.close(); newPlayerForGuest(m, nm); });
  const cl = el("button", "gd-close tonal", "Chiudi");
  cl.type = "button";
  cl.addEventListener("click", () => dlg.close());
  body.replaceChildren(sec, sr, res, nw, cl);
  if (!dlg.open) dlg.showModal();
}
$("guest-dialog").addEventListener("click", (e) => { if (e.target === $("guest-dialog")) $("guest-dialog").close(); });

/* ------------------------------------------------------------------ *
 *  V49: «Da collegare» — allievi (lezioni) e ospiti (partite) che non sono giocatori, in un unico elenco per nome.
 *  Finestra: eventi da 30 giorni fa in poi. Collegare/creare vale per tutti gli eventi di quel nome.
 *  Dati: lezioni ptOk (nomi «non collegare»), notes/playtomic → aliases {ptNorm(nome): pid} e ignored {guestKey: true}.
 * ------------------------------------------------------------------ */
const DL_DAYS = 30;
const dlUi = { skipOpen: false, remember: new Set(), forever: new Set(), search: new Map(), open: new Set(), ask: null, focusKey: null };
let dlWhere = null;   // "pc" | "m" | null
let dlMode = "link";  // V50: cosa mostra il pannello: "link" (Da collegare) | "month" (il mese di un allenatore)
let dlSideWas = false; // la colonna era nascosta prima di aprire l'elenco
const dlDist = (date) => Math.abs(Math.round((parse(date) - parse(todayStr)) / 864e5));
function dlData() {
  const from = fmt(addDays(parse(todayStr), -DL_DAYS));
  const ign = state.pt.ignored || {};
  const seen = new Set(), games = [];
  [...state.past, ...allMatches()].forEach((m) => { if (!m || isTraining(m) || m.date < from || seen.has(m.id)) return; seen.add(m.id); games.push(m); });
  const lessons = allTrainings().filter((t) => t.lesson && t.date >= from);
  const open = new Map(), skip = new Map();
  const add = (map, kind, nm, ev) => {
    const key = guestKey(nm);
    if (!key) return;
    const id = `${kind}:${key}`;
    let g = map.get(id);
    if (!g) { g = { kind, key, id, name: nm, evs: [], forever: !!ign[key] }; map.set(id, g); }
    g.evs.push({ ev, nm });
  };
  lessons.forEach((t) => lessonUnknown(t).forEach((nm) => add(ign[guestKey(nm)] || (t.ptOk || []).includes(nm) ? skip : open, "lesson", nm, t)));
  games.forEach((m) => guestsOf(m).forEach((nm) => add(ign[guestKey(nm)] || (m.guestsOk || []).includes(nm) ? skip : open, "guest", nm, m)));
  const fin = (list) => list.map((g) => {
    g.evs.sort((a, b) => a.ev.date.localeCompare(b.ev.date) || a.ev.time.localeCompare(b.ev.time));
    g.dist = Math.min(...g.evs.map((e) => dlDist(e.ev.date)));
    g.name = g.evs.find((e) => dlDist(e.ev.date) === g.dist).nm;
    return g;
  }).sort((a, b) => a.dist - b.dist || a.name.localeCompare(b.name, "it"));
  const all = [...open.values()];
  const skipped = fin([...skip.values()]);
  Object.keys(ign).forEach((k) => { if (ign[k] && !skipped.some((g) => g.key === k)) skipped.push({ kind: "any", key: k, id: `any:${k}`, name: capWords(k), evs: [], forever: true, dist: 9999 }); });
  const allievi = fin(all.filter((g) => g.kind === "lesson")), ospiti = fin(all.filter((g) => g.kind === "guest"));
  return { allievi, ospiti, skipped, count: allievi.length + ospiti.length };
}
function dlWhen(g) {
  const n = g.evs.length;
  const unit = g.kind === "lesson" ? (n === 1 ? "lezione" : "lezioni") : (n === 1 ? "partita" : "partite");
  const box = el("span", "dl-when");
  box.append(document.createTextNode(`${n} ${unit}`));
  if (n > 4) { box.append(document.createTextNode(` · dal ${fmtDayMonth.format(parse(g.evs[0].ev.date))}`)); return box; }
  g.evs.forEach((e) => {
    const d = parse(e.ev.date);
    const past = e.ev.date < todayStr;
    box.append(document.createTextNode(" · "), el("span", past ? "dl-past" : "", `${fmtWeekday.format(d).replace(".", "")} ${d.getDate()}${past ? " passata" : ""}`));
  });
  return box;
}
const dlWords = (s) => ptNorm(s).split(" ").filter(Boolean).length;
const dlPlural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// collega il nome (tutti i suoi eventi) al giocatore pid
async function dlLink(g0, pid) {
  const cur = dlData();
  const g = [...cur.allievi, ...cur.ospiti].find((x) => x.id === g0.id) || g0;
  for (let i = 0; i < 40 && !state.players.get(pid); i++) await new Promise((r) => setTimeout(r, 50)); // giocatore appena creato: aspetta che arrivi dallo snapshot
  const b = writeBatch(db), undo = [];
  let nL = 0, nM = 0, past = 0;
  const skipped = [];
  g.evs.forEach(({ ev, nm }) => {
    const has = ev.players.includes(pid);
    if (g.kind === "lesson") {
      b.update(matchRef(ev.id), { ...(has ? {} : { players: arrayUnion(pid) }), ptUnknown: arrayRemove(nm), updatedAt: serverTimestamp() });
      undo.push({ id: ev.id, nm, added: !has, lesson: true });
      nL++;
    } else {
      if (!has) {
        const j = checkJoin(pid, { ...ev, guests: guestsOf(ev).filter((x) => x !== nm) }); // il posto dell'ospite si libera: conta come prima
        if (!j.ok) { skipped.push({ ev, reason: j.reason }); return; }
      }
      b.update(matchRef(ev.id), { ...(has ? {} : { players: arrayUnion(pid) }), guests: arrayRemove(nm), guestsOk: arrayRemove(nm), updatedAt: serverTimestamp() });
      undo.push({ id: ev.id, nm, added: !has, lesson: false });
      nM++;
    }
    if (ev.date < todayStr) past++;
  });
  if (!nL && !nM) { toast(`Non posso collegare ${g.name}: ${skipped[0]?.reason || "nessun evento"}`.slice(0, 160), 6000); return false; }
  // memoria Playtomic: nome con almeno 2 parole = automatico; 1 parola solo con «Ricorda per le prossime lezioni»
  const aliasKeys = [];
  if (g.kind === "lesson" && (dlWords(g.name) >= 2 || dlUi.remember.has(g.id))) {
    [...new Set(g.evs.map((e) => ptNorm(e.nm)))].forEach((k) => { if (k && state.pt.aliases?.[k] !== pid) aliasKeys.push({ k, prev: state.pt.aliases?.[k] || null }); });
    aliasKeys.forEach(({ k }) => b.update(ptRef, { [`aliases.${k}`]: pid }));
  }
  if (!(await run(() => b.commit()))) return false;
  dlUi.remember.delete(g.id); dlUi.open.delete(g.id); dlUi.search.delete(g.id);
  dlRefresh(true);
  const parts = [];
  if (nL) parts.push(dlPlural(nL, "lezione", "lezioni"));
  if (nM) parts.push(dlPlural(nM, "partita", "partite"));
  let msg = `${g.name} collegato a ${parts.join(" e ")}`;
  if (past) msg += ` (${past} ${past === 1 ? "passata" : "passate"})`;
  if (skipped.length) msg += ` · ${dlPlural(skipped.length, "partita lasciata", "partite lasciate")} da collegare: ${skipped[0].reason}`;
  undoToast(msg, async () => {
    const u = writeBatch(db);
    undo.forEach((x) => u.update(matchRef(x.id), { ...(x.added ? { players: arrayRemove(pid) } : {}), [x.lesson ? "ptUnknown" : "guests"]: arrayUnion(x.nm) }));
    aliasKeys.forEach(({ k, prev }) => u.update(ptRef, { [`aliases.${k}`]: prev || deleteField() }));
    await u.commit();
  });
  return true;
}
function dlCreate(g) {
  const w = capWords(g.name.trim().replace(/\s+/g, " ")).split(" ");
  const prefill = { nome: w[0] || "", cognome: w.slice(1).join(" ") };
  openPlayerDialog(null, prefill, async (pid) => { await dlLink(g, pid); });
  const f = $("player-form");
  (prefill.cognome ? f.elements.sesso : f.elements.cognome).focus();
}
// «Non collegare»: il nome esce dall'elenco per tutti i suoi eventi (partite: guestsOk, lezioni: ptOk); con «forever» anche per i prossimi (ignored)
async function dlIgnore(g, forever) {
  const b = writeBatch(db);
  g.evs.forEach(({ ev, nm }) => b.update(matchRef(ev.id), { [g.kind === "lesson" ? "ptOk" : "guestsOk"]: arrayUnion(nm) }));
  const had = !!state.pt.ignored?.[g.key];
  if (forever && !had) b.update(ptRef, { [`ignored.${g.key}`]: true });
  if (!(await run(() => b.commit()))) return;
  dlUi.ask = null; dlUi.forever.delete(g.id); dlUi.open.delete(g.id);
  dlRefresh(true);
  undoToast(`${g.name} non da collegare${forever ? ": non te lo chiedo più" : ""}`, async () => {
    const u = writeBatch(db);
    g.evs.forEach(({ ev, nm }) => u.update(matchRef(ev.id), { [g.kind === "lesson" ? "ptOk" : "guestsOk"]: arrayRemove(nm) }));
    if (forever && !had) u.update(ptRef, { [`ignored.${g.key}`]: deleteField() });
    await u.commit();
  });
}
async function dlRestore(g) {
  const b = writeBatch(db);
  g.evs.forEach(({ ev, nm }) => b.update(matchRef(ev.id), { [ev.kind === "training" ? "ptOk" : "guestsOk"]: arrayRemove(nm) }));
  if (state.pt.ignored?.[g.key]) b.update(ptRef, { [`ignored.${g.key}`]: deleteField() });
  if (!(await run(() => b.commit()))) return;
  toast(`${g.name} è di nuovo in elenco`, 3000);
}
function dlPickRow(g, p) {
  const b = el("button", `dl-pill sex-${p.sesso}`);
  b.type = "button";
  b.append(el("span", "dl-pn", fullName(p)), el("span", "chip-level", fmtLevel(p.livello)));
  b.title = `«${g.name}» è ${fullName(p)}`;
  b.addEventListener("click", () => { b.disabled = true; dlLink(g, p.id).then((ok) => { if (!ok) b.disabled = false; }); });
  return b;
}
function dlItem(g) {
  const it = el("div", "dl-item");
  it.dataset.key = g.id;
  const top = el("div", "dl-top");
  top.append(el("div", "dl-name", g.name), dlWhen(g));
  it.append(top);
  if (g.kind === "lesson" && dlWords(g.name) < 2) { // nome di una parola: la memoria Playtomic solo se lo chiedi
    const lb = el("label", "dl-check");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = dlUi.remember.has(g.id);
    cb.addEventListener("change", () => { cb.checked ? dlUi.remember.add(g.id) : dlUi.remember.delete(g.id); });
    lb.append(cb, el("span", "", "Ricorda per le prossime lezioni"));
    it.append(lb);
  }
  const sug = ptSuggest(g.name, { players: [] }).slice(0, 3);
  it.append(el("div", "dl-q", sug.length ? "È uno di questi?" : "Nessun giocatore simile"));
  const pills = el("div", "dl-pills");
  sug.forEach((p) => pills.append(dlPickRow(g, p)));
  const find = el("button", "dl-pill dl-find");
  find.type = "button";
  find.setAttribute("aria-expanded", String(dlUi.open.has(g.id)));
  find.append(icon("search"), el("span", "", "Cerca…"));
  find.addEventListener("click", () => { dlUi.open.has(g.id) ? dlUi.open.delete(g.id) : (dlUi.open.add(g.id), dlUi.focusKey = g.id); dlRefresh(true); });
  pills.append(find);
  it.append(pills);
  if (dlUi.open.has(g.id)) {
    const sr = el("label", "dl-search");
    const inp = el("input");
    inp.type = "search"; inp.placeholder = "Nome o cognome del giocatore"; inp.autocomplete = "off"; inp.setAttribute("aria-label", `Cerca il giocatore per ${g.name}`);
    inp.value = dlUi.search.get(g.id) || "";
    sr.append(icon("search"), inp);
    const res = el("div", "dl-res");
    const fill = () => {
      const q = ptNorm(inp.value);
      const hits = q.length < 2 ? [] : [...state.players.values()].filter((p) => ptNorm(`${p.nome} ${p.cognome}`).includes(q) || ptNorm(`${p.cognome} ${p.nome}`).includes(q)).sort(byName).slice(0, 5);
      res.replaceChildren(...hits.map((p) => dlPickRow(g, p)));
    };
    inp.addEventListener("input", () => { dlUi.search.set(g.id, inp.value); fill(); });
    fill();
    it.append(sr, res);
  }
  if (dlUi.ask === g.id) { // mini conferma sulla riga: la scelta «non chiedermelo più» si fa qui
    const ask = el("div", "dl-ask");
    const lb = el("label", "dl-check");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = dlUi.forever.has(g.id);
    cb.addEventListener("change", () => { cb.checked ? dlUi.forever.add(g.id) : dlUi.forever.delete(g.id); });
    lb.append(cb, el("span", "", "Non chiedermelo più per questo nome"));
    const row = el("div", "dl-acts");
    const ok = el("button", "dl-act tonal", "Non collegare");
    ok.type = "button";
    ok.addEventListener("click", () => { ok.disabled = true; dlIgnore(g, cb.checked); });
    const no = el("button", "dl-act text-btn", "Annulla");
    no.type = "button";
    no.addEventListener("click", () => { dlUi.ask = null; dlRefresh(true); });
    row.append(ok, no);
    ask.append(lb, row);
    it.append(ask);
  } else {
    const acts = el("div", "dl-acts");
    const mk = el("button", "dl-act tonal");
    mk.type = "button";
    mk.append(icon("person_add"), el("span", "", "Crea giocatore"));
    mk.title = `Crea «${g.name}» come nuovo giocatore e mettilo in tutti i suoi eventi`;
    mk.addEventListener("click", () => dlCreate(g));
    const no = el("button", "dl-act text-btn", "Non collegare");
    no.type = "button";
    no.title = `«${g.name}» non è un giocatore: toglilo dall'elenco`;
    no.addEventListener("click", () => { dlUi.ask = g.id; dlRefresh(true); });
    acts.append(mk, no);
    it.append(acts);
  }
  return it;
}
function dlBuild() {
  const d = dlData();
  const out = [];
  if (!d.count) {
    const e = el("div", "dl-empty");
    e.append(icon("task_alt"), el("strong", "", "Tutto collegato"), el("span", "", "Nessun allievo o ospite da sistemare."));
    out.push(e);
  }
  [["Allievi", d.allievi, "lezioni"], ["Ospiti", d.ospiti, "partite"]].forEach(([title, list]) => {
    if (!list.length) return;
    const sec = el("section", "dl-sec");
    const h = el("h3", "dl-h", title);
    h.append(el("span", "muted", ` ${list.length}`));
    const box = el("div", "dl-list");
    list.forEach((g) => box.append(dlItem(g)));
    sec.append(h, box);
    out.push(sec);
  });
  if (d.skipped.length) {
    const sec = el("section", "dl-sec dl-skip");
    const hb = el("button", "dl-skip-h");
    hb.type = "button";
    hb.setAttribute("aria-expanded", String(dlUi.skipOpen));
    hb.append(el("span", "", `Non collegati (${d.skipped.length})`), icon(dlUi.skipOpen ? "expand_less" : "expand_more"));
    hb.addEventListener("click", () => { dlUi.skipOpen = !dlUi.skipOpen; dlRefresh(true); });
    sec.append(hb);
    if (dlUi.skipOpen) {
      const box = el("div", "dl-list");
      d.skipped.forEach((g) => {
        const row = el("div", "dl-srow");
        const tx = el("div", "dl-top");
        tx.append(el("div", "dl-name", g.name));
        const sub = el("span", "dl-when");
        sub.append(document.createTextNode([g.evs.length ? dlWhen(g).textContent : "", g.forever ? "non chiedermelo più" : ""].filter(Boolean).join(" · ") || "nessun evento"));
        tx.append(sub);
        const rb = el("button", "dl-act text-btn", "Ripristina");
        rb.type = "button";
        rb.setAttribute("aria-label", `Ripristina ${g.name}`);
        rb.addEventListener("click", () => { rb.disabled = true; dlRestore(g); });
        row.append(tx, rb);
        box.append(row);
      });
      sec.append(box);
    }
    out.push(sec);
  }
  return out;
}
// V50: la testata (titolo, etichette del ×) segue il contenuto del pannello
function dlSetHead() {
  [$("cl-title"), $("dl-title")].forEach((h) => {
    if (dlMode === "month") {
      const co = coachById(mo.coachId);
      const dot = el("span", "mo-dot");
      dot.style.setProperty("--squad", co ? co.color : "var(--on-surface-var)");
      h.replaceChildren(dot, el("span", "mo-name", co ? co.name : "Allenatore"));
    } else h.replaceChildren(document.createTextNode("Da collegare"), el("span", "muted"));
  });
  const lbl = dlMode === "month" ? "Chiudi il mese dell'allenatore" : "Chiudi l'elenco Da collegare";
  $("cl-close").setAttribute("aria-label", lbl);
  $("dl-close").setAttribute("aria-label", "Chiudi");
}
function dlRefresh(force = false) {
  const box = dlWhere === "pc" ? $("cl-body") : dlWhere === "m" ? $("dl-body-m") : null;
  if (!box) return;
  const ae = document.activeElement;
  if (!force && box.contains(ae) && ae.matches("input")) return; // si sta scrivendo: non ridisegnare sotto le dita
  const sc = box.scrollTop;
  if (dlMode === "month") { box.replaceChildren(...moBuild()); box.scrollTop = sc; return; } // V50
  box.replaceChildren(...dlBuild());
  box.scrollTop = sc;
  const n = dlData().count;
  document.querySelectorAll(".dl-head h2 .muted").forEach((x) => { x.textContent = n ? ` ${n}` : ""; });
  if (dlUi.focusKey) { box.querySelector(`.dl-item[data-key="${dlUi.focusKey}"] input[type=search]`)?.focus(); dlUi.focusKey = null; }
}
function dlOpen(mode = "link", coachId = null) {
  // V50: lo stesso pannello (colonna di destra al PC, foglio al telefono) serve «Da collegare» e il mese dell'allenatore
  if (mode === "month") {
    if (!dlWhere || mo.coachId !== coachId) mo.coachId = coachId;
    if (!dlWhere) mo.ym = todayStr.slice(0, 7);
  }
  if (dlWhere) { // già aperto: si cambia solo il contenuto
    dlMode = mode;
    dlSetHead();
    dlRefresh(true);
    if (mode === "month") moEnsure();
    (dlWhere === "pc" ? $("cl-title") : $("dl-title")).focus({ preventScroll: true });
    return;
  }
  if (isMobile()) {
    dlWhere = "m";
    $("dl-dialog").showModal();
  } else {
    if (colEditing) { toast("Chiudi prima la scheda del giocatore"); return; }
    if (filterSheet.open && filterSheet.classList.contains("incol")) closeFilterSheet();
    if (csOpen()) csClose({ focus: false });
    dlSideWas = document.body.classList.contains("side-hidden");
    if (dlSideWas) setSideHidden(false);
    dlWhere = "pc";
    colSaveScroll(); // V50: si ricorda dov'era la colonna, per ripristinarla alla chiusura
    $("side-col").scrollTop = 0;
    $("col-link").hidden = false;
    $("side-col").classList.add("m-link");
    colFlash($("col-link"));
  }
  dlMode = mode;
  dlSetHead();
  dlRefresh(true);
  if (mode === "month") moEnsure();
  (dlWhere === "pc" ? $("cl-title") : $("dl-title")).focus({ preventScroll: true });
}
function dlClose() {
  if (dlWhere === "m") { dlWhere = null; if ($("dl-dialog").open) $("dl-dialog").close(); }
  else if (dlWhere === "pc") {
    dlWhere = null;
    $("col-link").hidden = true;
    $("side-col").classList.remove("m-link");
    if (dlSideWas) setSideHidden(true);
    colSetMode();
    $("side-col").scrollTop = colScroll;
  }
  dlUi.ask = null;
  dlMode = "link";
}
$("dl-dialog").addEventListener("close", () => { if (dlWhere === "m") { dlWhere = null; dlUi.ask = null; dlMode = "link"; } });
$("dl-dialog").addEventListener("click", (e) => { if (e.target === $("dl-dialog")) dlClose(); });
$("dl-close").addEventListener("click", dlClose);
$("cl-close").addEventListener("click", dlClose);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || dlWhere !== "pc" || colEditing || colBlocked() || e.defaultPrevented) return;
  e.preventDefault(); dlClose();
});
mobileMQ.addEventListener("change", () => { if (dlWhere) dlClose(); });


/* ------------------------------------------------------------------ *
 *  V50: il mese dell'allenatore — lezioni, sessioni e allenamenti di squadra di un mese, con riepilogo, elenco per giorno e CSV.
 *  Stesso pannello di «Da collegare» (dlOpen("month", coachId)). Fonti: gli allenamenti già caricati (state.past/upcoming)
 *  e, solo per i mesi con giorni più vecchi di KEEP_DAYS, l'archivio notes/allen-AAAA-MM letto con getDoc a richiesta (una volta per sessione).
 * ------------------------------------------------------------------ */
const mo = { coachId: null, ym: "" };
const moArch = new Map(); // "AAAA-MM" -> { st: "loading"|"ok"|"err", items: {id: item} }
const fmtMonthYear = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric" });
const fmtMonthOnly = new Intl.DateTimeFormat("it-IT", { month: "long" });
const moYmAdd = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const moMaxYm = () => moYmAdd(todayStr.slice(0, 7), 1);
const moMinutes = (it) => { if (!it.end) return 60; const [a, b] = [it.time, it.end].map((x) => { const [h, m] = x.split(":").map(Number); return h * 60 + m; }); return Math.max(0, b - a); };
// pallino/iniziali dell'allenatore toccabile: apre il suo mese senza far scattare la riga/fascia che lo contiene
function coachTap(node, co) {
  if (!co) return node;
  node.classList.add("co-tap");
  node.setAttribute("role", "button");
  node.tabIndex = 0;
  node.setAttribute("aria-label", `Lezioni del mese di ${co.name}`);
  node.title = `Lezioni del mese di ${co.name}`;
  const go = (e) => { e.stopPropagation(); e.preventDefault(); dlOpen("month", co.id); };
  node.addEventListener("click", go);
  node.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); go(e); } });
  return node;
}
const moNeedsArch = (ym) => `${ym}-01` < fmt(addDays(parse(todayStr), -KEEP_DAYS));
// i giorni più vecchi di KEEP_DAYS stanno solo nell'archivio: un getDoc per mese (e per le eventuali parti -2, -3…), poi si tiene in memoria
async function moEnsure() {
  const ym = mo.ym;
  if (!moNeedsArch(ym)) return;
  const c = moArch.get(ym);
  if (c && (c.st === "ok" || c.st === "loading")) return;
  const slot = { st: "loading", items: {} };
  moArch.set(ym, slot);
  if (dlWhere && dlMode === "month") dlRefresh(true);
  const ok = await run(async () => {
    const main = await getDoc(archRef(ym));
    const items = {};
    if (main.exists()) {
      Object.assign(items, main.data().items || {});
      for (let p = 2; p <= (main.data().parts || 1); p++) { const s = await getDoc(archRef(ym, p)); if (s.exists()) Object.assign(items, s.data().items || {}); }
    }
    slot.items = items;
  });
  if (moArch.get(ym) !== slot) return; // nel frattempo la Pulizia ha svuotato la memoria
  slot.st = ok ? "ok" : "err";
  if (dlWhere && dlMode === "month") dlRefresh(true);
}
// voci del mese (di tutti gli allenatori), senza doppioni: quelle vive hanno la priorità sull'archivio
function moEntries(ym) {
  const out = [], seen = new Set();
  allTrainings().forEach((t) => {
    if (t.date.slice(0, 7) !== ym || t.ghost) return;
    const it = archItem(t);
    if (!it) return;
    seen.add(t.id);
    out.push({ id: t.id, ...it, t });
  });
  Object.entries(moArch.get(ym)?.items || {}).forEach(([id, it]) => { if (!seen.has(id)) out.push({ id, ...it, t: null }); });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}
const moMine = (ym) => moEntries(ym).filter((e) => (e.coachIds || []).includes(mo.coachId));
function moWho(e) { // cognomi degli allievi e nomi non collegati
  const ps = (e.players || []).map((id) => state.players.get(id)).filter(Boolean).sort(byName).map((p) => p.cognome);
  return { ps, un: e.names || [] };
}
function moType(e) {
  if (e.kind === "lezione") return lessonLabel({ ptSize: e.size, players: e.players || [], ptNames: [] }, true);
  if (e.kind === "guidata" || e.kind === "allenamento") return COACH_KINDS[e.kind].label;
  const sq = squadById(e.squadId);
  return sq ? sq.name : "Allenamento di squadra";
}
const moTypeLong = (e) => (e.kind === "lezione" ? lessonLabel({ ptSize: e.size, players: e.players || [], ptNames: [] }) : e.kind === "squadra" ? `Allenamento ${squadById(e.squadId)?.name || "di squadra"}`.trim() : COACH_KINDS[e.kind].label);
const moHours = (min) => { const h = min / 60; return `${Number.isInteger(h) ? h : h.toFixed(1).replace(".", ",")} ${h === 1 ? "ora" : "ore"}`; };
const moN = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function moNav() {
  const nav = el("div", "mo-nav");
  const prev = iconBtn("chevron_left", "Mese prima", () => { mo.ym = moYmAdd(mo.ym, -1); dlRefresh(true); moEnsure(); $("cl-body").scrollTop = 0; $("dl-body-m").scrollTop = 0; });
  const next = iconBtn("chevron_right", "Mese dopo", () => { mo.ym = moYmAdd(mo.ym, 1); dlRefresh(true); moEnsure(); $("cl-body").scrollTop = 0; $("dl-body-m").scrollTop = 0; });
  next.disabled = mo.ym >= moMaxYm();
  const lab = el("div", "mo-month", capFirst(fmtMonthYear.format(parse(`${mo.ym}-01`))));
  lab.setAttribute("aria-live", "polite");
  const now = el("button", "mo-now", "Questo mese");
  now.type = "button";
  now.hidden = mo.ym === todayStr.slice(0, 7);
  now.addEventListener("click", () => { mo.ym = todayStr.slice(0, 7); dlRefresh(true); moEnsure(); });
  nav.append(prev, lab, next, now);
  return nav;
}
function moSummary(list) {
  const box = el("div", "mo-sum");
  const les = list.filter((e) => e.kind === "lezione"), ses = list.filter((e) => e.kind === "guidata" || e.kind === "allenamento"), sq = list.filter((e) => e.kind === "squadra");
  const row = (parts) => { const r = el("p", "mo-line"); parts.forEach((x, i) => { if (i) r.append(el("span", "mo-sep", "·")); r.append(typeof x === "string" ? el("span", "", x) : x); }); return r; };
  const strong = (t) => el("strong", "", t);
  if (les.length) {
    box.append(row([strong(moN(les.length, "lezione", "lezioni")), moHours(les.reduce((a, e) => a + moMinutes(e), 0))]));
    const by = { 1: 0, 2: 0, 3: 0, x: 0 };
    les.forEach((e) => { by[e.size >= 1 && e.size <= 3 ? e.size : "x"]++; });
    const ch = [by[1] && `${by[1]} individual${by[1] === 1 ? "e" : "i"}`, by[2] && `${by[2]} dopp${by[2] === 1 ? "ia" : "ie"}`, by[3] && `${by[3]} tripl${by[3] === 1 ? "a" : "e"}`, by.x && `${by.x} di gruppo`].filter(Boolean);
    if (ch.length) box.append(row(ch));
    const done = les.filter((e) => e.date < todayStr).length;
    if (done && done < les.length) box.append(row([`${done} ${done === 1 ? "fatta" : "fatte"}`, `${les.length - done} in programma`]));
  }
  if (ses.length) {
    const durs = [...new Set(ses.map(moMinutes))];
    const g = ses.filter((e) => e.kind === "guidata").length, a = ses.length - g;
    const parts = [g && moN(g, "partita guidata", "partite guidate"), a && moN(a, "allenamento", "allenamenti")].filter(Boolean).join(", ");
    box.append(row([`${moN(ses.length, "sessione", "sessioni")}${durs.length === 1 ? ` da ${durs[0]}'` : ""} (${parts})`]));
  }
  if (sq.length) box.append(row([moN(sq.length, "allenamento di squadra", "allenamenti di squadra")]));
  return box;
}
function moRow(e) {
  const past = e.date < todayStr;
  const live = !!e.t;
  const r = el(live ? "button" : "div", "mo-row" + (past ? " past" : "") + (live ? "" : " arch"));
  if (live) r.type = "button";
  const { ps, un } = moWho(e);
  const body = el("span", "mo-body");
  const l1 = el("span", "mo-l1");
  l1.append(el("span", "mo-type", moType(e)));
  if (e.court) l1.append(el("span", "mo-court", e.court));
  const l2 = el("span", "mo-l2");
  const showNames = e.kind === "lezione" || ps.length + un.length <= 4;
  if (showNames) {
    ps.forEach((c) => l2.append(el("span", "mo-nm", c)));
    un.forEach((u) => { const s = el("span", "mo-nm mo-un"); s.title = `«${u}» non è tra i giocatori`; s.append(icon("help"), document.createTextNode(u)); l2.append(s); });
    if (!l2.children.length) l2.append(el("span", "mo-nm mo-none", "Nessun allievo"));
  } else l2.append(el("span", "mo-nm", `${ps.length + un.length} giocatori`));
  body.append(l1, l2);
  r.append(el("span", "mo-time", e.time), body);
  const lbl = `${e.time}, ${moTypeLong(e)}${e.court ? ", " + e.court : ""}${showNames ? ": " + [...ps, ...un].join(", ") : ""}`;
  if (live) { r.setAttribute("aria-label", lbl); r.title = "Apri"; r.addEventListener("click", () => openTrainingDialog(e.t.date, e.t)); }
  else { r.title = "Dall'archivio: solo lettura"; r.setAttribute("role", "group"); r.setAttribute("aria-label", `${lbl} (archivio, solo lettura)`); }
  return r;
}
function moBuild() {
  const out = [moNav()];
  const co = coachById(mo.coachId);
  const c = moArch.get(mo.ym);
  const list = moMine(mo.ym);
  if (c && c.st === "loading") { const l = el("p", "mo-state"); l.setAttribute("role", "status"); l.append(icon("progress_activity", "mo-spin"), document.createTextNode(`Leggo l'archivio di ${fmtMonthOnly.format(parse(`${mo.ym}-01`))}…`)); out.push(l); }
  if (c && c.st === "err") {
    const l = el("div", "mo-state err");
    const b = el("button", "dl-act tonal", "Riprova");
    b.type = "button";
    b.addEventListener("click", () => { moArch.delete(mo.ym); moEnsure(); });
    l.append(el("span", "", "Non riesco a leggere l'archivio di questo mese."), b);
    out.push(l);
  }
  if (list.length) {
    out.push(moSummary(list));
    if (list.some((e) => !e.t)) out.push(el("p", "mo-note", `${list.filter((e) => !e.t).length} dall'archivio (solo lettura): più vecchie di ${KEEP_DAYS} giorni.`));
    const days = el("div", "mo-days");
    let last = null, grp = null;
    list.forEach((e) => {
      if (e.date !== last) {
        last = e.date;
        grp = el("section", "mo-day");
        const d = parse(e.date);
        const h = el("h3", "mo-dh", `${capFirst(fmtWeekday.format(d).replace(".", ""))} ${d.getDate()}`);
        if (e.date === todayStr) h.append(el("span", "mo-today", "oggi"));
        grp.append(h);
        days.append(grp);
      }
      grp.append(moRow(e));
    });
    out.push(days);
  } else if (!c || c.st === "ok") out.push(el("p", "mo-empty", (() => { const mn = fmtMonthOnly.format(parse(`${mo.ym}-01`)); return `Nessuna lezione ${/^[aA]/.test(mn) ? "ad" : "a"} ${mn}.`; })()));
  const foot = el("div", "mo-foot");
  const dl = el("button", "dl-act tonal");
  dl.type = "button";
  dl.append(icon("download"), el("span", "", "Scarica le lezioni del mese"));
  dl.disabled = !list.length;
  dl.addEventListener("click", () => moCsv(false));
  const all = el("p", "mo-all");
  const ab = el("button", "mo-link", "Scarica tutte le lezioni del mese");
  ab.type = "button";
  ab.addEventListener("click", () => moCsv(true));
  all.append(document.createTextNode("Per tutti gli allenatori: "), ab);
  foot.append(dl, all);
  out.push(foot);
  return out;
}
function moCsv(everyone) {
  const c = moArch.get(mo.ym);
  if (c && c.st === "loading") { toast("Aspetta: sto ancora leggendo l'archivio", 3000); return; }
  const list = everyone ? moEntries(mo.ym) : moMine(mo.ym);
  if (!list.length) { toast("Nessuna lezione da scaricare in questo mese", 3000); return; }
  const co = coachById(mo.coachId);
  const dmy = (d) => d.split("-").reverse().join("/");
  const head = ["Data", "Ora", "Fine", ...(everyone ? ["Allenatore"] : []), "Tipo", "Allievi", "Campo"];
  const rows = list.map((e) => {
    const { ps, un } = moWho(e);
    const names = e.kind === "lezione" || ps.length + un.length <= 4 ? [...ps, ...un].join(", ") : `${ps.length + un.length} giocatori`;
    return [dmy(e.date), e.time, e.end || "", ...(everyone ? [(e.coachIds || []).map((id) => coachById(id)?.name || id).join(" + ")] : []), moTypeLong(e), names, e.court || ""];
  });
  const text = "﻿" + [head, ...rows].map((r) => r.map(impCell).join(";")).join("\r\n") + "\r\n";
  const slug = (co ? co.name : "allenatore").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  impSave(everyone ? `lezioni-${mo.ym}.csv` : `lezioni-${slug}-${mo.ym}.csv`, text);
  toast(everyone ? "File con le lezioni di tutti gli allenatori scaricato" : `File con le lezioni di ${co ? co.name : "allenatore"} scaricato`, 3000);
}

// scheda giocatore: «Su Playtomic anche: Giuli ×» (gli abbinamenti salvati, si tolgono con ×)
function psAliasRender() {
  const box = $("ps-alias");
  if (!box) return;
  const pid = editingPlayerId;
  const list = pid ? Object.entries(state.pt.aliases || {}).filter(([, v]) => v === pid) : [];
  box.hidden = !list.length;
  const wrap = $("ps-alias-list");
  wrap.replaceChildren(...list.map(([k]) => {
    const b = el("button", "ps-alias-chip");
    b.type = "button";
    b.title = `Togli l'abbinamento: «${capWords(k)}» non sarà più riconosciuto da solo`;
    b.setAttribute("aria-label", `Togli l'abbinamento ${capWords(k)}`);
    b.append(el("span", "", capWords(k)), icon("close"));
    b.addEventListener("click", async () => {
      if (await run(() => updateDoc(ptRef, { [`aliases.${k}`]: deleteField() }))) undoToast(`«${capWords(k)}» non è più abbinato`, async () => { await updateDoc(ptRef, { [`aliases.${k}`]: pid }); });
    });
    return b;
  }));
}

// Lezione nella vista del giorno: una riga (orario, allenatore, tipo, allievi).
// Serve a sapere chi si allena e non va chiamato: niente colori forti, le partite restano in primo piano
function lessonCard(t) {
  const co = coachById(t.coachId);
  const ps = trainingPlayers(t);
  const c = el("div", "les-row");
  if (co) c.style.setProperty("--squad", co.color);
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  c.setAttribute("aria-label", `${timeRange(t)}, ${lessonLabel(t).toLowerCase()}${co ? " con " + co.name : ""}`);
  c.title = `${timeRange(t)} · ${lessonLabel(t)}${co ? " · " + co.name : ""}${t.court ? " · " + t.court : ""}\nTocca per vedere o sistemare chi si allena`;
  const av = el("span", "tl-coach", co ? coachInitials(co.name) : "?");
  coachTap(av, co); // V50
  const n = lessonSize(t);
  const names = el("span", "les-names");
  ps.forEach((p) => {
    const nm = el("span", `les-nm sex-${p.sesso}`, shortName(p).trim());
    nm.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}`;
    names.append(nm);
  });
  lessonUnknown(t).forEach((u) => {
    const nm = el("span", "les-nm unknown");
    nm.title = `"${u}" non è tra i giocatori: tocca per sistemarlo`;
    nm.append(icon("help", "tl-unk"), document.createTextNode(u));
    names.append(nm);
  });
  if (!names.children.length) names.append(el("span", "les-nm muted", "Nessun allievo"));
  c.append(el("span", "les-time", t.time), av, el("span", "les-kind", n === 1 ? "Ind." : capFirst(lessonLabel(t).replace(/^Lezione ?/, "") || "Lez.")), names);
  const open = () => openTrainingDialog(t.date, t);
  c.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  c.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === c) { e.preventDefault(); open(); } });
  trainingDropTarget(c, t);
  return c;
}
// Blocco di lezioni consecutive: con due o più si può chiudere (la scelta vale per tutti i giorni)
// e da chiuso resta una riga con chi si allena
function lessonGroup(date, ls) {
  const g = el("div", "les-grp");
  const body = el("div", "les-body");
  ls.forEach((t) => body.append(lessonCard(t)));
  if (ls.length > 1) {
    const key = "lessons";
    const open = isOpen(key, true);
    g.classList.toggle("collapsed", !open);
    const who = ls.flatMap((t) => [...trainingPlayers(t).map((p) => p.cognome), ...lessonUnknown(t)]);
    const head = el("button", "les-head");
    head.type = "button";
    head.setAttribute("aria-expanded", String(open));
    head.title = open ? "Chiudi le lezioni" : "Apri le lezioni";
    head.append(el("span", "chev"), icon("school", "les-ic"), el("span", "les-n", `${ls.length} lezioni`),
      el("span", "les-sum", `${ls[0].time}–${ls[ls.length - 1].time}${who.length ? " · " + who.join(", ") : ""}`));
    head.addEventListener("click", (e) => { e.stopPropagation(); setOpen(g, key, !open); render(); });
    g.append(head);
  }
  g.append(body);
  return g;
}

// Iniziali dell'allenatore (Marco Marinetti -> MM): sono pochi, il colore e le iniziali bastano
const coachInitials = (name) => (name || "").trim().split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "?";

// Lezione nel tabellone: riga compatta (orario, allenatore, tipo) e sotto chi si allena.
// Niente bordo colorato: le partite, che sono da organizzare, restano le più visibili
function tlLessonCard(t) {
  const co = coachById(t.coachId);
  const ps = trainingPlayers(t);
  const c = el("div", "tl-match tl-train tl-lesson");
  if (co) c.style.setProperty("--squad", co.color);
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  c.setAttribute("aria-label", `${timeRange(t)}, ${lessonLabel(t).toLowerCase()}${co ? " con " + co.name : ""}`);
  c.title = `${timeRange(t)} · ${lessonLabel(t)}${co ? " · " + co.name : ""}${t.court ? " · " + t.court : ""}\nDa Playtomic: clic per vedere o sistemare chi si allena`;
  const head = el("div", "tl-mh");
  const av = el("span", "tl-coach", co ? coachInitials(co.name) : "?");
  av.title = co ? co.name : "Allenatore non indicato";
  coachTap(av, co); // V50
  // tipo per esteso; solo "Individuale" nelle colonne strette diventa "Indiv." (Doppia e Tripla ci stanno sempre)
  const kindName = capFirst(lessonLabel(t).replace(/^Lezione ?/, "") || "Lezione");
  const kind = el("span", "tl-type tl-les-kind");
  kind.append(el("span", "tl-type-l", kindName), el("span", "tl-type-s", kindName === "Individuale" ? "Indiv." : kindName));
  head.append(el("span", "tl-time", t.time), av, kind); // dura sempre un'ora: basta l'inizio
  c.append(head);
  const names = el("div", "tl-les-names");
  ps.forEach((p) => {
    const r = el("div", `tl-slot sex-${p.sesso}`);
    r.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}`;
    r.append(el("span", "tl-dot"), el("span", "tl-nm", `${p.cognome} ${p.nome ? p.nome[0] + "." : ""}`), el("span", "tl-lv", fmtLevel(p.livello)));
    names.append(r);
  });
  lessonUnknown(t).forEach((nm) => {
    const r = el("div", "tl-slot unknown");
    r.title = `"${nm}" non è tra i giocatori: clic sulla lezione per sistemarlo`;
    r.append(icon("help", "tl-unk"), el("span", "tl-nm", nm));
    names.append(r);
  });
  if (!names.children.length) names.append(el("div", "tl-slot muted", "Nessuno"));
  c.append(names);
  const open = () => openTrainingDialog(t.date, t);
  c.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  c.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === c) { e.preventDefault(); open(); } });
  trainingDropTarget(c, t);
  return c;
}

// Finestra "Allenatori Playtomic": nome come su Playtomic e colore delle sue lezioni
function openPtDialog() {
  ptPaletteFor = null;
  $("pt-name").value = "";
  $("pt-man").hidden = true; // V42
  $("pt-man-open").hidden = false;
  renderPtDialog();
  $("pt-dialog").showModal();
}
function renderPtDialog() {
  const rows = coachList().flatMap((co) => {
    const r = el("div", "pt-coach");
    r.style.setProperty("--squad", co.color);
    const sw = el("button", "pt-color");
    sw.type = "button";
    sw.title = "Cambia colore";
    sw.setAttribute("aria-label", `Colore di ${co.name}: tocca per sceglierne un altro`);
    sw.setAttribute("aria-expanded", String(ptPaletteFor === co.id));
    sw.addEventListener("click", () => { ptPaletteFor = ptPaletteFor === co.id ? null : co.id; renderPtDialog(); });
    const n = el("span", "pt-coach-name", co.name);
    const nLessons = allTrainings().filter((t) => t.lesson && t.coachId === co.id && t.date >= todayStr).length;
    const meta = el("span", "pt-coach-n", co.manual ? "non su Playtomic" : nLessons ? `${nLessons} lezion${nLessons === 1 ? "e" : "i"} in programma` : ""); // V42
    const del = iconBtn("close", `Togli ${co.name}`, async () => {
      const sure = await confirmDialog({
        title: `Togliere ${co.name}?`,
        text: co.manual ? "Le sessioni e gli allenamenti in cui compare restano nel planning." : "Le sue prenotazioni non saranno più lette come lezioni. Quelle già nel planning restano.",
        okLabel: "Togli", icon: "person_remove", danger: true,
      });
      if (sure) run(() => updateDoc(ptRef, { [`coaches.${co.id}`]: deleteField() }));
    }, "sm");
    const mb = iconBtn("calendar_month", `Vedi il mese di ${co.name}`, () => { $("pt-dialog").close(); dlOpen("month", co.id); }, "sm"); // V50
    mb.title = `Lezioni del mese di ${co.name}`;
    r.append(sw, n, meta, mb, del);
    if (ptPaletteFor !== co.id) return [r];
    const pal = el("div", "pt-palette");
    pal.setAttribute("role", "radiogroup");
    pal.setAttribute("aria-label", `Colore di ${co.name}`);
    const usedBy = takenColors(co.id);
    COACH_COLORS.forEach((c, i) => {
      const b = el("button", "pt-swatch" + (c === co.color ? " on" : ""));
      b.type = "button";
      b.style.setProperty("--squad", c);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(c === co.color));
      const who = c !== co.color && usedBy.get(c);
      b.setAttribute("aria-label", `Colore ${i + 1}` + (who ? ` (già di ${who})` : ""));
      b.title = who ? `Già usato da ${who}` : "";
      if (usedBy.has(c) && c !== co.color) { b.classList.add("used"); b.disabled = true; }
      b.addEventListener("click", () => {
        ptPaletteFor = null;
        if (c !== co.color) run(() => setDoc(ptRef, { coaches: { [co.id]: { color: c } } }, { merge: true }));
        renderPtDialog();
      });
      pal.append(b);
    });
    return [r, pal];
  });
  if (!rows.length) rows.push(el("p", "muted", "Nessun allenatore: aggiungi il primo qui sotto."));
  $("pt-coaches").replaceChildren(...rows);
  // ultima importazione da Playtomic
  const s = state.pt.sync;
  const st = $("pt-status");
  st.className = "pt-status" + (s && !s.ok ? " err" : "");
  st.hidden = !s;
  if (s) {
    const at = new Date(s.at);
    const when = `${dayLabel(fmt(at)).toLowerCase()} alle ${pad(at.getHours())}:${pad(at.getMinutes())}`;
    st.textContent = s.ok
      ? `Ultima importazione ${when}: ${s.lessons || 0} lezion${s.lessons === 1 ? "e" : "i"}` + (s.unknown ? ` · ${s.unknown} nom${s.unknown === 1 ? "e" : "i"} da sistemare` : "")
      : `Ultima importazione ${when} non riuscita: ${s.msg || "errore sconosciuto"}`;
  }
}
$("pt-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("pt-name").value.trim().replace(/\s+/g, " ");
  if (!name) { $("pt-name").focus(); return; }
  if (coachList().some((c) => c.name.toLowerCase() === name.toLowerCase())) { toast(`${name} è già nella lista`); return; }
  const used = takenColors();
  const color = COACH_COLORS.find((c) => !used.has(c)) || COACH_COLORS[coachList().length % COACH_COLORS.length];
  const id = `c${Date.now().toString(36)}`;
  if (await run(() => setDoc(ptRef, { coaches: { [id]: { name, color } } }, { merge: true }))) {
    $("pt-name").value = "";
    toast(`${name} aggiunto agli allenatori`, 2500);
  }
});

// V42: allenatore che non è su Playtomic (nome e colore): salvato in notes/playtomic.coaches con id «man-…» e manual: true.
// L'importazione lo ignora (ptCoachOf e il controllo «nessun allenatore» guardano solo i non manuali) e non cancella nulla di suo.
let ptManColor = "";
function renderPtManPalette() {
  const used = takenColors();
  coachList().forEach((c) => used.set(c.color, c.name)); // anche i colori mostrati (quelli vecchi sono rimappati)
  if (!ptManColor || used.has(ptManColor)) ptManColor = COACH_COLORS.find((c) => !used.has(c)) || COACH_COLORS[0];
  $("pt-man-pal").replaceChildren(...COACH_COLORS.map((c, i) => {
    const b = el("button", "pt-swatch" + (c === ptManColor ? " on" : ""));
    b.type = "button";
    b.style.setProperty("--squad", c);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(c === ptManColor));
    const who = used.get(c);
    b.setAttribute("aria-label", `Colore ${i + 1}` + (who ? ` (già di ${who})` : ""));
    b.title = who ? `Già usato da ${who}` : "";
    if (who) { b.classList.add("used"); b.disabled = true; }
    b.addEventListener("click", () => { ptManColor = c; renderPtManPalette(); });
    return b;
  }));
}
$("pt-man-open").addEventListener("click", () => {
  $("pt-man").hidden = false;
  $("pt-man-open").hidden = true;
  $("pt-man-name").value = "";
  ptManColor = "";
  renderPtManPalette();
  $("pt-man-name").focus();
});
$("pt-man-cancel").addEventListener("click", () => { $("pt-man").hidden = true; $("pt-man-open").hidden = false; });
$("pt-man-save").addEventListener("click", async () => {
  const name = $("pt-man-name").value.trim().replace(/\s+/g, " ");
  if (!name) { $("pt-man-name").focus(); return; }
  if (coachList().some((c) => c.name.toLowerCase() === name.toLowerCase())) { toast(`${name} è già nella lista`); return; }
  const id = `man-${Date.now()}`;
  if (await run(() => setDoc(ptRef, { coaches: { [id]: { name, color: ptManColor, manual: true } } }, { merge: true }))) {
    $("pt-man").hidden = true;
    $("pt-man-open").hidden = false;
    toast(`${name} aggiunto agli allenatori`, 2500);
  }
});

/* Importazione delle prenotazioni lette da Playtomic Manager.
 * payload: {from, to, bookings: [{id, start, end, duration, court, sport, owner, players: [nomi in ordine], notes, canceled}]}
 * (start/end in UTC). Sono lezioni le prenotazioni di padel da 60 minuti a nome di un allenatore della lista
 * (proprietario, altrimenti primo partecipante): chi si allena sono gli altri partecipanti più i nomi nelle note.
 * Nel periodo importato si creano, aggiornano e tolgono le lezioni; i giocatori sistemati a mano restano
 * finché su Playtomic non cambiano i nomi. */
const ptNorm = (s) => normText(s).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
function ptLocal(iso) {
  const d = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// l'allenatore di un nome di Playtomic: stesso nome, oppure solo il cognome / nome e cognome contenuti
function ptCoachOf(name) {
  const w = ptNorm(name).split(" ").filter(Boolean);
  if (!w.length) return null;
  return coachList().filter((co) => !co.manual).find((co) => { // V42: gli allenatori manuali non esistono per Playtomic
    const cw = ptNorm(co.name).split(" ").filter(Boolean);
    return cw.length && (w.every((x) => cw.includes(x)) || cw.every((x) => w.includes(x)));
  }) || null;
}
// nomi nelle note: "Giulia in 2", "Lez giuli", "Rossi, Bianchi" -> nomi e (se c'è) quanti sono
function ptNoteNames(notes) {
  let size = 0;
  let s = String(notes || "").replace(/(?<!\p{L})(?:in|x)\s*([1-4])(?!\d)/giu, (_, n) => { size = Number(n); return " , "; });
  s = s.replace(/(?<!\p{L})(lez|lezione|lezioni|lesson|individuale|doppia|tripla|allenamento)(?!\p{L})\.?/giu, " ");
  const names = s.split(/[,;\/+\n]|\s+e\s+|\s+con\s+/i)
    .map((x) => x.replace(/[^\p{L}' ]/gu, " ").replace(/\s+/g, " ").trim())
    .filter((x) => /\p{L}{2}/u.test(x));
  return { names, size };
}
function ptTrainees(bk, coach) {
  const parts = (bk.players || []).filter((n) => n && ptCoachOf(n)?.id !== coach.id);
  const notes = ptNoteNames(bk.notes);
  // un nome nelle note già tra i partecipanti ("Giulia" con "Giulia Brunelli") non si conta due volte
  const partWords = parts.map((n) => ptNorm(n).split(" "));
  const extra = notes.names.filter((n) => {
    const w = ptNorm(n).split(" ");
    return !partWords.some((pw) => w.every((x) => pw.some((y) => y.startsWith(x))));
  });
  const names = [], seen = new Set();
  [...parts, ...extra].forEach((n) => { const k = ptNorm(n); if (k && !seen.has(k)) { seen.add(k); names.push(n); } });
  const ids = [], unknown = [];
  names.forEach((n) => {
    const al = state.pt.aliases?.[ptNorm(n)]; // V49: abbinamento ricordato («Giuli» = Giulia Brunelli): prima di ogni altra ricerca, se il giocatore c'è ancora
    if (al && state.players.has(al)) { if (!ids.includes(al)) ids.push(al); return; }
    const r = parseTrainingMessage(n);
    if (r.matched.length === 1 && !r.ambiguous.length && !r.unknown.length) { if (!ids.includes(r.matched[0])) ids.push(r.matched[0]); }
    else unknown.push(n);
  });
  return { names, ids, unknown, size: Math.min(4, Math.max(notes.size, names.length)) };
}
async function importPlaytomic(payload) {
  const from = String(payload?.from || ""), to = String(payload?.to || "");
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || !Array.isArray(payload.bookings)) throw new Error("dati di Playtomic non validi");
  if (!coachList().some((c) => !c.manual)) throw new Error("nessun allenatore Playtomic nella lista"); // V42
  const existing = new Map(allTrainings().filter((t) => t.lesson && t.ptBookingId).map((t) => [t.ptBookingId, t]));
  const found = new Set();
  const stats = { lessons: 0, created: 0, updated: 0, removed: 0, unknown: 0 };
  const b = writeBatch(db);
  payload.bookings.forEach((bk) => {
    if (!bk?.id || bk.canceled || !bk.start) return;
    if (bk.sport && String(bk.sport).toUpperCase() !== "PADEL") return;
    if (/calcio|calcetto|tennis/i.test(bk.court || "")) return;
    const dur = bk.duration || (bk.end ? (new Date(bk.end + (/[zZ]$/.test(bk.end) ? "" : "Z")) - new Date(bk.start + (/[zZ]$/.test(bk.start) ? "" : "Z"))) / 60000 : 0);
    if (Number(dur) !== 60) return;
    const coach = ptCoachOf(bk.owner) || ptCoachOf((bk.players || [])[0]);
    if (!coach) return;
    const { date, time } = ptLocal(bk.start);
    const end = hhmm(Math.floor((toMin(time) + 60) / 60) % 24, (toMin(time) + 60) % 60);
    const tr = ptTrainees(bk, coach);
    const id = String(bk.id);
    found.add(id);
    stats.lessons++;
    stats.unknown += tr.unknown.length;
    const ptKey = `${tr.names.map(ptNorm).sort().join("|")}#${tr.size}`;
    const base = { kind: "training", lesson: true, coachId: coach.id, ptBookingId: id, court: String(bk.court || "").replace(/^\d+\.\s*/, ""),
      date, time, end, ptNames: tr.names, ptSize: tr.size, ptKey, squadId: "", slotId: "" };
    const old = existing.get(id);
    if (!old) {
      b.set(matchRef(`pt_${id}`), { ...base, players: tr.ids, ptUnknown: tr.unknown, contacted: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: "Playtomic" });
      stats.created++;
      return;
    }
    const same = old.ptKey === ptKey;
    if (same && ["coachId", "court", "date", "time", "end"].every((k) => old[k] === base[k])) return; // niente di nuovo
    b.update(matchRef(old.id), { ...base, ...(same ? {} : { players: tr.ids, ptUnknown: tr.unknown }), updatedAt: serverTimestamp() });
    stats.updated++;
  });
  // tolte da Playtomic (o non più lezioni): via dal planning, ma solo nel periodo letto e per gli allenatori in lista
  const lo = from > todayStr ? from : todayStr;
  existing.forEach((t, id) => {
    if (found.has(id) || t.date < lo || t.date > to || !coachById(t.coachId)) return;
    b.delete(matchRef(t.id));
    stats.removed++;
  });
  b.set(ptRef, { sync: { at: Date.now(), ok: true, from, to, ...stats, msg: "" } }, { merge: true });
  await b.commit();
  return stats;
}
$("pt-import-go").addEventListener("click", async () => {
  const box = $("pt-import");
  let payload;
  try { payload = JSON.parse(box.value); } catch { toast("Il testo da importare non è valido"); return; }
  try {
    const s = await importPlaytomic(payload);
    box.value = "";
    toast(`Playtomic: ${s.lessons} lezion${s.lessons === 1 ? "e" : "i"} · ${s.created} nuove, ${s.updated} cambiate, ${s.removed} tolte`, 4000);
  } catch (err) {
    console.error(err);
    await setDoc(ptRef, { sync: { at: Date.now(), ok: false, msg: String(err.message || err) } }, { merge: true }).catch(() => {});
    toast(`Importazione non riuscita: ${err.message || err}`);
  }
});

// Trascinare un giocatore su un allenamento lo aggiunge (da partite, contattati o disponibilità resta dov'è)
function trainingDropTarget(card, t) {
  card.addEventListener("dragover", (e) => {
    if (!state.dragging) return;
    e.preventDefault();
    e.stopPropagation();
    const same = t.players.includes(state.dragging.pid);
    card.classList.toggle("drop-ok", !same);
  });
  card.addEventListener("dragleave", (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove("drop-ok", "drop-no"); });
  card.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const d = state.dragging;
    clearDropClasses();
    if (!d || t.players.includes(d.pid)) return;
    const p = state.players.get(d.pid);
    const ok = await run(() => t.ghost
      ? addDoc(collection(db, "matches"), { kind: "training", date: t.date, time: t.time, end: t.end || "", squadId: t.squadId, slotId: t.slotId,
        players: [d.pid], contacted: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: auth.currentUser.email })
      : updateDoc(matchRef(t.id), { players: arrayUnion(d.pid) }));
    if (ok && p) toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} all'allenamento delle ${t.time}`, 2500);
  });
}

// Statistiche del profilo: riga degli allenamenti
function trainingStatRow(pid) {
  const h = trainHistory(pid);
  const next = state.upTr.filter((t) => t.players.includes(pid)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
  if (!h && !next) return null;
  const parts = [];
  if (h) {
    parts.push(`${h.n} in totale · ultimo ${daysAgo(daysFrom(h.last, todayStr))}`);
    const by = Object.entries(h.teams || {}).filter(([id]) => squadById(id)).sort((a, b) => b[1] - a[1]);
    if (by.length) parts.push(by.map(([id, v]) => `${squadById(id).name} ${v}`).join(" · "));
  }
  if (next) parts.push(`prossimo ${dayLabel(next.date).toLowerCase()} alle ${next.time}`);
  const r = el("div", "stat-row");
  r.append(icon("exercise"), el("span", "stat-label", "Allenamenti"), el("span", "stat-val", parts.join(" · ")));
  r.title = "Gli allenamenti si contano a parte: non cambiano le statistiche delle partite";
  return r;
}

/* ------------------------------------------------------------------ *
 *  Allenamenti: finestra (dalla squadra o da un messaggio incollato)
 * ------------------------------------------------------------------ */
let editingTraining = null;
let trSel = new Set();      // giocatori spuntati
let trParse = null;         // risultato dell'ultimo messaggio letto (nomi non riconosciuti o dubbi)
let trGhost = null;         // slot fisso vuoto da cui si è aperta la finestra (per "Salta questa settimana")
// V42: tipo (squadra / con allenatore), allenatore della sessione, tipo di sessione, allenatori dell'allenamento di squadra
let trKind = "squad", trCoach1 = "", trCKind = "guidata", trCoachSel = new Set(), trCoachTouched = false, trEndTouched = false;
const trForm = $("training-form");

// preset: slot fisso vuoto (squadra e orario già scelti, nessuno spuntato)
function openTrainingDialog(date, t = null, preset = null) {
  editingTraining = t;
  trGhost = !t && preset && preset.ghost ? preset : null;
  trForm.reset();
  $("tr-last").hidden = true;
  trSel = new Set(t ? t.players : []);
  trParse = null;
  // V42: aprendo un allenamento esistente vale il suo tipo
  const coachSes = isCoachSession(t);
  trCoach1 = coachSes ? t.coachId : "";
  trCKind = coachSes ? coachKindOf(t) : "guidata";
  trCoachSel = new Set(t && !t.lesson && !coachSes && Array.isArray(t.coachIds) ? t.coachIds : []);
  trCoachTouched = !!(t && !t.lesson && !coachSes && Array.isArray(t.coachIds));
  trEndTouched = !!((t || preset) && (t || preset).end);
  $("training-title").textContent = t ? "Modifica allenamento" : "Nuovo allenamento";
  $("training-delete").hidden = !t;
  $("training-skip").hidden = !trGhost;
  // lezione da Playtomic: giorno e ora vengono da lì, qui si sistema solo chi si allena
  const lesson = !!(t && t.lesson);
  trForm.classList.toggle("is-lesson", lesson);
  $("tr-mode").hidden = lesson;
  $("tr-kind").hidden = lesson || !!t; // V42: il tipo si sceglie solo per un allenamento nuovo
  $("tr-squad-field").hidden = lesson;
  ["date", "time", "end"].forEach((k) => { trForm.elements[k].disabled = lesson; });
  if (lesson) {
    const co = coachById(t.coachId);
    $("training-title").textContent = `${lessonLabel(t)}${co ? " · " + co.name : ""}`;
    const box = $("tr-lesson");
    const p1 = el("p", "tr-parse-sum");
    p1.append(icon("sports_tennis"), document.createTextNode(`Da Playtomic${t.court ? ", " + t.court : ""}. Giorno e ora si cambiano lì.`));
    const parts = [p1];
    const unk = lessonUnknown(t);
    // "Su Playtomic" solo se c'è anche qualcuno già trovato: altrimenti ripete i nomi qui sotto
    if ((t.ptNames || []).length > unk.length) parts.push(el("p", "tr-lesson-names", `Su Playtomic: ${t.ptNames.join(", ")}`));
    if (unk.length) {
      const wrap = el("div", "tr-unk-list");
      wrap.append(el("p", "tr-unk-head", unk.length === 1 ? "Non è in archivio:" : "Non sono in archivio:"));
      unk.forEach((nm) => {
        const row = el("div", "tr-unk-row");
        const b = el("button", "tr-unk-name");
        b.type = "button";
        b.title = "Cercalo nell'elenco qui sotto";
        b.append(document.createTextNode(nm), icon("search"));
        b.addEventListener("click", () => { $("tr-search").value = nm.split(" ").pop(); renderTrainingList(); $("tr-search").focus(); });
        const acts = el("div", "tr-unk-acts");
        // giocatori già nel database che potrebbero essere lui/lei (nome incompleto o scritto diverso)
        ptSuggest(nm, t).forEach((p) => {
          const c = el("button", `tr-sug sex-${p.sesso}`);
          c.type = "button";
          c.title = `Mettilo nella lezione al posto di "${nm}"`;
          c.append(icon("link"), document.createTextNode(`È ${p.cognome} ${p.nome}`));
          c.addEventListener("click", () => assignLessonName(t, nm, p.id, row));
          acts.append(c);
        });
        const add = el("button", "tr-unk-new");
        add.type = "button";
        add.append(icon("person_add"), document.createTextNode("Nuovo giocatore"));
        add.addEventListener("click", () => newPlayerFromLesson(t, nm, row));
        acts.append(add);
        row.append(b, acts);
        wrap.append(row);
      });
      parts.push(wrap);
    }
    box.replaceChildren(...parts);
  }
  $("tr-lesson").hidden = !lesson;
  fillSquadSelect();
  const src = t || preset;
  trForm.elements.date.value = src ? src.date : date || state.mobileDay || todayStr;
  trForm.elements.time.value = src ? src.time : "";
  trForm.elements.end.value = src ? src.end || "" : "";
  trForm.elements.squad.value = src && squadById(src.squadId) ? src.squadId : (!t && state.filterSquad ? state.filterSquad : "");
  $("tr-search").value = "";
  let mode = "squad";
  try { mode = localStorage.getItem("padel-tr-mode") || "squad"; } catch { /* ignora */ }
  setTrainingMode(src ? "squad" : mode);
  let kind = "squad";
  try { kind = localStorage.getItem("padel-tr-kind") || "squad"; } catch { /* ignora */ }
  if (coachSes) kind = "coach"; else if (t || preset || lesson) kind = "squad";
  trKind = kind === "coach" ? "coach" : "squad";
  if (trKind === "squad" && !t) applyCoachProposal();
  syncTrainingKind();
  renderTrainingParse();
  renderTrainingList();
  updateTrainingSummary();
  $("training-dialog").showModal();
}

// V31: riassunto vivo sotto il titolo: «Martedì 8 dicembre · 19:30–21:00 · Squadra A» (le parti che mancano si omettono)
function updateTrainingSummary() {
  const f = trForm.elements;
  const t = editingTraining;
  const parts = [];
  if (f.date.value) parts.push(capFirst(fmtLong.format(parse(f.date.value))));
  const st = normTime(f.time.value), en = f.end.value.trim() ? normTime(f.end.value) : "";
  if (st) parts.push(en ? `${st}–${en}` : st);
  if (t && t.lesson) { if (t.court) parts.push(t.court); }
  else if (trKind === "coach") { const co = coachById(trCoach1); parts.push(COACH_KINDS[trCKind].label + (co ? ` · ${co.name}` : "")); } // V42
  else { const sq = squadById(f.squad.value); if (sq) parts.push(sq.name); }
  $("training-sum").textContent = parts.join(" · ");
}

function setTrainingMode(mode) {
  try { localStorage.setItem("padel-tr-mode", mode); } catch { /* ignora */ }
  document.querySelectorAll("#tr-mode [data-mode]").forEach((b) => {
    b.classList.toggle("on", b.dataset.mode === mode);
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  });
  $("tr-msg").hidden = mode !== "msg" || trKind === "coach"; // V42
}
document.querySelectorAll("#tr-mode [data-mode]").forEach((b) => b.addEventListener("click", () => {
  setTrainingMode(b.dataset.mode);
  if (b.dataset.mode === "msg") $("tr-text").focus();
}));

/* V42: tipo di allenamento (squadra / con allenatore), allenatori, fine automatica a +90' */
function syncTrainingKind() {
  const coach = trKind === "coach";
  const lesson = !!(editingTraining && editingTraining.lesson);
  document.querySelectorAll("#tr-kind [data-kind]").forEach((b) => {
    b.classList.toggle("on", b.dataset.kind === trKind);
    b.setAttribute("aria-pressed", String(b.dataset.kind === trKind));
  });
  trForm.classList.toggle("is-coach", coach);
  if (!coach && !trEndTouched && !editingTraining) trForm.elements.end.value = ""; // la fine automatica vale solo con l'allenatore
  $("tr-mode").hidden = lesson || coach;
  const mode = document.querySelector("#tr-mode [data-mode].on")?.dataset.mode || "squad";
  $("tr-msg").hidden = coach || mode !== "msg";
  $("tr-squad-field").hidden = lesson || coach;
  $("tr-date-row").classList.toggle("single", coach);
  $("tr-coach1").hidden = lesson || !coach;
  $("tr-coachN").hidden = lesson || coach;
  $("tr-last").closest(".fd-pills").hidden = coach;
  autoEnd();
  renderTrCoaches();
  updateTrainingSummary();
}
document.querySelectorAll("#tr-kind [data-kind]").forEach((b) => b.addEventListener("click", () => {
  trKind = b.dataset.kind;
  try { localStorage.setItem("padel-tr-kind", trKind); } catch { /* ignora */ }
  if (trKind === "squad" && !trCoachTouched && !editingTraining) applyCoachProposal();
  syncTrainingKind();
  renderTrainingList();
}));
document.querySelectorAll("#tr-ckind [data-ck]").forEach((b) => b.addEventListener("click", () => { trCKind = b.dataset.ck; renderTrCoaches(); updateTrainingSummary(); }));
// pastiglia di un allenatore: pallino del suo colore e nome
function coachPill(co, on, role) {
  const b = el("button", "pl-pill tr-copill" + (on ? " on" : ""));
  b.type = "button";
  b.style.setProperty("--co", co.color);
  b.setAttribute("role", role);
  b.setAttribute(role === "radio" ? "aria-checked" : "aria-pressed", String(on));
  b.append(el("span", "tr-codot"), el("span", "tr-coname", co.name));
  return b;
}
function renderTrCoaches() {
  const coaches = coachList();
  // sessione con allenatore: una sola scelta
  const b1 = $("tr-co1");
  const adds = () => { const a = el("button", "pl-pill tr-coadd"); a.type = "button"; a.append(icon("add"), document.createTextNode("Allenatore")); a.title = "Aggiungi un allenatore alla lista"; a.addEventListener("click", () => openPtDialog()); return a; };
  b1.replaceChildren(...coaches.map((co) => {
    const b = coachPill(co, co.id === trCoach1, "radio");
    b.addEventListener("click", () => { trCoach1 = co.id; renderTrCoaches(); updateTrainingSummary(); });
    return b;
  }), adds());
  document.querySelectorAll("#tr-ckind [data-ck]").forEach((b) => {
    b.classList.toggle("on", b.dataset.ck === trCKind);
    b.setAttribute("aria-checked", String(b.dataset.ck === trCKind));
  });
  // allenamento di squadra: più allenatori
  const bn = $("tr-coN");
  bn.replaceChildren(...coaches.map((co) => {
    const b = coachPill(co, trCoachSel.has(co.id), "checkbox");
    b.removeAttribute("role");
    b.addEventListener("click", () => {
      if (trCoachSel.has(co.id)) trCoachSel.delete(co.id); else trCoachSel.add(co.id);
      trCoachTouched = true;
      renderTrCoaches();
    });
    return b;
  }), adds());
  renderCoachCounter();
}
// «1 ogni 4 allievi: 2 servono, 1 scelto»: in --warn-text se ne mancano
function renderCoachCounter() {
  const c = $("tr-coN-cnt");
  if (!c) return;
  const need = coachesNeeded(trSel.size), have = [...trCoachSel].filter((id) => coachById(id)).length;
  c.textContent = `1 ogni 4 allievi: ${need} ${need === 1 ? "serve" : "servono"}, ${have} ${have === 1 ? "scelto" : "scelti"}`;
  c.classList.toggle("short", have < need);
}
// proposta: gli allenatori dell'ultimo allenamento salvato della squadra (mai sopra a una scelta già fatta a mano)
function applyCoachProposal() {
  const sqId = trForm.elements.squad.value;
  if (!sqId || trCoachTouched) { if (!sqId && !trCoachTouched) trCoachSel = new Set(); return; }
  const prev = allTrainings().filter((x) => x.squadId === sqId && !x.lesson && Array.isArray(x.coachIds) && x.coachIds.some((id) => coachById(id)) && x.id !== editingTraining?.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  const dt = trForm.elements.date.value;
  const last = prev.find((x) => !dt || x.date <= dt) || prev[0]; // l'ultimo prima del giorno scelto, altrimenti il più recente
  trCoachSel = new Set(last ? last.coachIds.filter((id) => coachById(id)) : []);
}
// Fine = inizio + 90' finché non la si tocca
function autoEnd() {
  if (trKind !== "coach" || trEndTouched) return;
  const st = normTime(trForm.elements.time.value);
  if (!st) { trForm.elements.end.value = ""; return; }
  const m = Math.min(toMin(st) + 90, 23 * 60 + 59);
  trForm.elements.end.value = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}
trForm.elements.time.addEventListener("input", () => { autoEnd(); updateTrainingSummary(); });
trForm.elements.end.addEventListener("input", () => { trEndTouched = true; });
// avvisi morbidi: lo stesso allenatore in un altro allenamento, sessione o lezione che si sovrappone
function coachConflicts(date, time, end, ids, selfId) {
  const a0 = toMin(time), a1 = end ? toMin(end) : a0 + 90;
  const out = [];
  const sur = (id) => (coachById(id)?.name || "").split(/\s+/).slice(-1)[0];
  allTrainings().forEach((x) => {
    if (x.date !== date || x.id === selfId) return;
    const b0 = toMin(x.time), b1 = x.end ? toMin(x.end) : b0 + 90;
    if (!(a0 < b1 && b0 < a1)) return;
    const xs = new Set([...(x.coachId ? [x.coachId] : []), ...(Array.isArray(x.coachIds) ? x.coachIds : [])]);
    ids.filter((id) => xs.has(id)).forEach((id) => {
      out.push(x.lesson ? `${sur(id)} ha già una lezione alle ${x.time}`
        : isCoachSession(x) ? `${sur(id)} è già ${coachKindOf(x) === "guidata" ? "in una partita guidata" : "in un allenamento"} alle ${x.time}`
          : `${sur(id)} ha già l'allenamento ${squadById(x.squadId)?.name || ""} alle ${x.time}`.replace("  ", " "));
    });
  });
  return [...new Set(out)];
}

function fillSquadSelect() {
  const sel = trForm.elements.squad;
  const cur = sel.value;
  sel.replaceChildren(new Option("Nessuna squadra", ""), ...squadList().map((sq) => new Option(sq.name, sq.id)));
  sel.value = squadById(cur) ? cur : "";
}
trForm.elements.squad.addEventListener("change", () => { if (!trCoachTouched && !editingTraining) applyCoachProposal(); renderTrCoaches(); renderTrainingList(); }); // V42
$("tr-search").addEventListener("input", () => renderTrainingList());

// quante volte un giocatore si è allenato con una squadra (per mettere in alto i più presenti)
function trainCountWith(pid, squadId) {
  const h = trainHistory(pid);
  let n = (h && h.teams && h.teams[squadId]) || 0;
  // anche quelli in programma (non quello che si sta modificando)
  n += state.upTr.filter((t) => t.squadId === squadId && t.players.includes(pid) && t.id !== editingTraining?.id).length;
  return n;
}

function renderTrainingList() {
  const list = $("tr-list");
  const sq = trKind === "coach" ? null : squadById(trForm.elements.squad.value); // V42: con l'allenatore i giocatori non si filtrano per squadra
  const q = normText($("tr-search").value.trim());
  let arr;
  if (q) {
    arr = [...state.players.values()].filter((p) => normText(`${p.nome} ${p.cognome} ${p.nickname || ""} ${p.cognome} ${p.nome}`).includes(q));
    arr.sort((a, b) => (sq && sq.members.includes(a.id) ? 0 : 1) - (sq && sq.members.includes(b.id) ? 0 : 1) || byName(a, b));
  } else {
    const members = sq ? sq.members.map((id) => state.players.get(id)).filter(Boolean) : [];
    // in alto i più presenti agli allenamenti di questa squadra
    members.sort((a, b) => trainCountWith(b.id, sq.id) - trainCountWith(a.id, sq.id) || byName(a, b));
    const extra = [...trSel].filter((id) => !members.some((p) => p.id === id)).map((id) => state.players.get(id)).filter(Boolean).sort(byName);
    arr = [...extra, ...members];
  }
  const rows = arr.map((p) => {
    const on = trSel.has(p.id);
    const r = el("div", `prow tr-item sex-${p.sesso}` + (on ? " on" : ""));
    const card = el("div", "pcard");
    card.tabIndex = 0;
    card.setAttribute("role", "checkbox");
    card.setAttribute("aria-checked", String(on));
    const ini = ((p.nome || "").charAt(0) + (p.cognome || "").charAt(0)).toUpperCase();
    const av = el("span", "pr-av", ini);
    av.setAttribute("aria-hidden", "true");
    if (on) av.replaceChildren(icon("check"));
    const main = el("div", "pr-main");
    const top = el("div", "pr-top");
    top.append(el("span", "pcard-name", `${p.cognome} ${p.nome}`));
    const side = sideBadge(p);
    if (side) top.append(side);
    top.append(el("span", "chip-level", fmtLevel(p.livello)));
    const bits = [];
    if (sq && !sq.members.includes(p.id)) bits.push(el("span", "tr-ext", "esterno"));
    const other = trainingOf(trForm.elements.date.value, p.id);
    if (other && other.id !== editingTraining?.id) bits.push(el("span", "tr-ext warn", `già all. ${other.time}`));
    if (sq && sq.members.includes(p.id)) {
      const n = trainCountWith(p.id, sq.id);
      if (n) { const c = el("span", "tr-freq", `${n} ${n === 1 ? "volta" : "volte"}`); c.title = `${n} allenament${n === 1 ? "o" : "i"} con ${sq.name}`; bits.push(c); }
    }
    main.append(top);
    if (bits.length) {
      const meta = el("div", "pr-meta");
      bits.forEach((b, i) => { if (i) meta.append(el("span", "pr-sep", "·")); meta.append(b); });
      main.append(meta);
    }
    card.append(av, main);
    const flip = () => {
      const now = !trSel.has(p.id);
      if (now) trSel.add(p.id); else trSel.delete(p.id);
      r.classList.toggle("on", now);
      card.setAttribute("aria-checked", String(now));
      if (now) av.replaceChildren(icon("check")); else av.textContent = ini;
      updateTrainingCount();
      renderLastButton();
    };
    card.addEventListener("click", flip);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
    r.append(card);
    return r;
  });
  if (!rows.length) {
    rows.push(el("p", "hint", q ? "Nessun giocatore trovato." : trKind === "coach" ? "Cerca un giocatore per nome: puoi scegliere chiunque." : sq ? `${sq.name} non ha ancora componenti: aggiungili dalla scheda Giocatori › Squadre, o cerca qui sopra.`
      : "Scegli una squadra per vedere i suoi giocatori, oppure cerca qui sopra (anche chi non è in una squadra)."));
  }
  if (trKind === "coach" && !q && rows.length && !rows[rows.length - 1].classList.contains("hint")) rows.push(el("p", "hint", "Cerca un giocatore per nome per aggiungerne altri.")); // V42
  list.classList.toggle("pl-group", arr.length > 0);
  list.replaceChildren(...rows);
  updateTrainingCount();
  renderLastButton();
}

// "Come l'ultima volta": l'allenamento precedente della stessa squadra (meglio se dello stesso orario fisso)
function lastTrainingFor() {
  const f = trForm.elements;
  const squadId = f.squad.value, date = f.date.value, time = normTime(f.time.value);
  if (!squadId || !date) return null;
  const prev = allTrainings().filter((t) => t.squadId === squadId && t.date < date && t.id !== editingTraining?.id && t.players.length)
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  const dow = dowOf(date);
  return prev.find((t) => dowOf(t.date) === dow && (!time || t.time === time)) || prev[0] || null;
}
function renderLastButton() {
  const b = $("tr-last");
  const t = lastTrainingFor();
  const add = t ? t.players.filter((id) => state.players.has(id) && !trSel.has(id)) : [];
  b.hidden = !add.length;
  if (!t) return;
  b.querySelector("span:last-child").textContent = `Come l'ultima volta · ${dayLabel(t.date).toLowerCase()} (${t.players.length})`; // V31: pastiglia
  b.title = `Spunta chi si è allenato ${dayLabel(t.date).toLowerCase()} alle ${t.time}`;
}
$("tr-last").addEventListener("click", () => {
  const t = lastTrainingFor();
  if (!t) return;
  t.players.forEach((id) => { if (state.players.has(id)) trSel.add(id); });
  renderTrainingList();
});

// V36: estratta dal pulsante della finestra, la usa anche il foglio della pressione lunga
async function skipTrainingSlot(g) {
  const sq = squadById(g.squadId);
  const ok = await editSquads((teams) => {
    const x = { ...teams };
    if (!x[g.squadId]) return x;
    const skip = (x[g.squadId].skip || []).filter((k) => k.slice(0, 10) >= todayStr);
    x[g.squadId] = { ...x[g.squadId], skip: [...new Set([...skip, `${g.date}|${g.slotId}`])] };
    return x;
  });
  if (ok) toast(`Niente allenamento ${sq ? sq.name + " " : ""}${dayLabel(g.date).toLowerCase()} alle ${g.time}`, 3000);
  return ok;
}
$("training-skip").addEventListener("click", async () => {
  const g = trGhost;
  if (!g) return;
  if (await skipTrainingSlot(g)) $("training-dialog").close();
});
function updateTrainingCount() {
  const n = trSel.size;
  $("tr-count").textContent = n ? `${n} ${n === 1 ? "scelto" : "scelti"}${trKind === "coach" && n < 4 ? " su 4" : ""}` : (trKind === "coach" ? "0 su 4" : "");
  renderCoachCounter();
}

// Messaggio letto: nomi non riconosciuti o con più giocatori possibili
function renderTrainingParse() {
  const box = $("tr-unknown");
  const r = trParse;
  if (!r) { box.hidden = true; box.replaceChildren(); return; }
  const parts = [];
  const okN = r.matched.length;
  const head = el("p", "tr-parse-sum");
  head.append(icon(r.unknown.length || r.ambiguous.length ? "help" : "check_circle"),
    el("span", "", `Letto: ${[r.date ? capFirst(fmtLong.format(parse(r.date))) : "giorno non trovato", r.time ? `ore ${timeRange(r)}` : "orario non trovato"].join(", ")} · ${okN} giocator${okN === 1 ? "e" : "i"} riconosciut${okN === 1 ? "o" : "i"}`));
  parts.push(head);
  r.ambiguous.forEach((a) => {
    const row = el("div", "tr-parse-row");
    row.append(el("span", "tr-parse-tok", `«${a.token}»: chi?`));
    a.cands.forEach((id) => {
      const p = state.players.get(id);
      if (!p) return;
      const b = el("button", "tr-pick", `${p.cognome} ${p.nome}`);
      b.type = "button";
      b.addEventListener("click", () => {
        trSel.add(id);
        r.ambiguous = r.ambiguous.filter((x) => x !== a);
        r.matched.push(id);
        renderTrainingParse();
        renderTrainingList();
      });
      row.append(b);
    });
    parts.push(row);
  });
  if (r.unknown.length) {
    const row = el("div", "tr-parse-row");
    row.append(el("span", "tr-parse-tok", "Non trovati:"));
    r.unknown.forEach((tok) => {
      const b = el("button", "tr-pick unknown", tok);
      b.type = "button";
      b.title = "Cercalo nell'elenco";
      b.addEventListener("click", () => { $("tr-search").value = tok; renderTrainingList(); $("tr-search").focus(); });
      row.append(b);
    });
    parts.push(row);
  }
  box.replaceChildren(...parts);
  box.hidden = false;
}

$("tr-paste").addEventListener("click", async () => {
  try {
    const txt = await navigator.clipboard.readText();
    if (txt) { $("tr-text").value = txt; readTrainingMessage(); }
  } catch { toast("Non riesco a leggere gli appunti: incolla il messaggio nel riquadro (tieni premuto › Incolla)"); }
});
$("tr-read").addEventListener("click", () => readTrainingMessage());

function readTrainingMessage() {
  const text = $("tr-text").value;
  if (!text.trim()) { toast("Incolla prima il messaggio dell'allenamento"); return; }
  const r = parseTrainingMessage(text, trForm.elements.squad.value);
  if (r.date) trForm.elements.date.value = r.date;
  if (r.time) trForm.elements.time.value = r.time;
  if (r.end) trForm.elements.end.value = r.end;
  if (r.squadId) trForm.elements.squad.value = r.squadId;
  trSel = new Set(r.matched);
  // giorno e ora di un orario fisso: squadra e fine da lì; se l'allenamento esiste già si aggiunge a quello
  const date = trForm.elements.date.value, time = normTime(trForm.elements.time.value);
  const hit = slotFor(date, time, trForm.elements.squad.value);
  if (hit) {
    trForm.elements.squad.value = hit.sq.id;
    if (!r.end && hit.slot.end) trForm.elements.end.value = hit.slot.end;
  }
  const squadId = trForm.elements.squad.value;
  const same = time && allTrainings().find((t) => t.date === date && t.time === time && t.id !== editingTraining?.id && !t.coachId && // V42
    (squadId ? t.squadId === squadId : true));
  if (same && !editingTraining) {
    editingTraining = same;
    same.players.forEach((id) => trSel.add(id));
    $("training-title").textContent = "Modifica allenamento";
    $("training-delete").hidden = false;
    $("training-skip").hidden = true;
    trGhost = null;
    toast("C'era già questo allenamento: i giocatori del messaggio si aggiungono a quelli già presenti", 4000);
  }
  trParse = r;
  if (!trCoachTouched && !editingTraining) applyCoachProposal(); // V42
  renderTrCoaches();
  $("tr-search").value = "";
  renderTrainingParse();
  renderTrainingList();
  updateTrainingSummary();
}

trForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = trForm.elements;
  if (editingTraining?.lesson) {
    // i nomi non trovati, una volta spuntati tutti gli allievi, non si segnalano più
    const lt = editingTraining;
    const ok = await run(() => updateDoc(matchRef(lt.id), { players: [...trSel], ptUnknown: trSel.size >= lessonSize(lt) ? [] : lessonUnknown(lt), updatedAt: serverTimestamp() }));
    if (ok) $("training-dialog").close();
    return;
  }
  const date = f.date.value;
  const time = normTime(f.time.value);
  const end = f.end.value.trim() ? normTime(f.end.value) : "";
  if (!date) { toast("Scegli il giorno dell'allenamento"); return; }
  if (!time) { f.time.classList.add("invalid"); toast("Orario non valido: scrivilo come 19:30"); return; }
  if (end === null || (end && toMin(end) <= toMin(time))) { f.end.classList.add("invalid"); toast("Orario di fine non valido: deve essere dopo l'inizio"); return; }
  const coachKind = trKind === "coach"; // V42
  if (coachKind && !coachById(trCoach1)) { toast("Scegli l'allenatore"); return; }
  const hit = !coachKind && f.squad.value ? slotFor(date, time, f.squad.value) : null;
  // V35: nessun giocatore = nessun avviso. Nuovo (o orario fisso tratteggiato): non c'è niente da salvare.
  // Allenamento di un orario fisso della squadra: si toglie e torna tratteggiato come gli altri (con «Annulla»).
  // Allenamento senza orario fisso: resta, vuoto.
  if (!trSel.size && !coachKind) {
    const t0 = editingTraining;
    if (!t0) { $("training-dialog").close(); return; }
    if (t0.slotId || hit) {
      const { id, ...old } = t0;
      if (!(await run(() => deleteDoc(matchRef(id))))) return;
      $("training-dialog").close();
      undoToast(`Allenamento delle ${t0.time} svuotato: torna da completare`, () => setDoc(matchRef(id), old));
      return;
    }
  }
  const data = {
    kind: "training", date, time, end: end || "", squadId: coachKind ? "" : f.squad.value || "", slotId: hit ? hit.slot.id : "",
    players: [...trSel], updatedAt: serverTimestamp(),
  };
  // V42: sessione con allenatore (90' se la fine è vuota) oppure allenatori dell'allenamento di squadra (anche nessuno)
  if (coachKind) {
    if (!data.end) { const m = Math.min(toMin(time) + 90, 23 * 60 + 59); data.end = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; }
    data.coachId = trCoach1; data.coachKind = trCKind;
  } else data.coachIds = [...trCoachSel].filter((id) => coachById(id));
  let t = editingTraining;
  // nuovo ma uguale a uno già esistente (stessa squadra, giorno e ora): si aggiungono i giocatori a quello (V42: mai con sessioni o lezioni con allenatore)
  const dup = !t && !coachKind && allTrainings().find((x) => x.date === date && x.time === time && x.squadId === data.squadId && !x.coachId);
  if (dup) {
    data.players = [...new Set([...dup.players, ...trSel])];
    t = dup;
  }
  const ok = await run(() => t ? updateDoc(matchRef(t.id), data)
    : addDoc(collection(db, "matches"), { ...data, contacted: [], createdAt: serverTimestamp(), createdBy: auth.currentUser.email }));
  if (!ok) return;
  $("training-dialog").close();
  // V42: avviso morbido (non blocca): stesso allenatore già impegnato in quell'ora
  const warns = coachConflicts(date, time, data.end, coachKind ? [trCoach1] : data.coachIds, t ? t.id : "");
  if (warns.length) toast(warns.join(" · "), 6000);
  else if (!t && !weekDates().includes(date)) toast(`Allenamento creato per ${dayLabel(date).toLowerCase()} alle ${time}`, 4000);
});
["time", "end"].forEach((k) => trForm.elements[k].addEventListener("input", () => trForm.elements[k].classList.remove("invalid")));
trForm.elements.date.addEventListener("change", () => renderTrainingList());
["date", "time", "end", "squad"].forEach((k) => ["input", "change"].forEach((ev) => trForm.elements[k].addEventListener(ev, updateTrainingSummary))); // V31
trForm.elements.time.addEventListener("input", () => renderLastButton());

// V36: estratta dal pulsante della finestra, la usa anche il foglio della pressione lunga
async function deleteTraining(t) {
  const sure = await confirmDialog({
    title: "Eliminare l'allenamento?",
    text: `${capFirst(fmtLong.format(parse(t.date)))} alle ${t.time}, ${t.players.length} giocator${t.players.length === 1 ? "e" : "i"}.`,
    okLabel: "Elimina", icon: "delete", danger: true,
  });
  if (!sure) return false;
  const ok = await run(() => deleteDoc(matchRef(t.id)));
  if (ok) toast("Allenamento eliminato", 3000);
  return ok;
}
$("training-delete").addEventListener("click", async () => {
  const t = editingTraining;
  if (!t) return;
  if (await deleteTraining(t)) $("training-dialog").close();
});

/* ------------------------------------------------------------------ *
 *  Lettura del messaggio dell'allenamento
 *  Esempio:  "Allenamento Martedì 1 dicembre 19:30 Emporio Carta
 *             • Ercolanetti
 *             • Aquino"
 *  Giorno: oggi/domani, giorno della settimana, "1 dicembre", "1/12".
 *  Orario: 19:30, 19.30, "ore 19", "19-20:30". Il testo che resta sulla riga
 *  del titolo è la squadra, se ne esiste una con quel nome (il resto si ignora).
 *  Giocatori: uno per riga (anche separati da virgola), per cognome, nome,
 *  nome e cognome o nickname; si tollera una lettera sbagliata.
 * ------------------------------------------------------------------ */
const normText = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const WD_RE = { lunedi: 0, martedi: 1, mercoledi: 2, giovedi: 3, venerdi: 4, sabato: 5, domenica: 6, lun: 0, mar: 1, mer: 2, gio: 3, ven: 4, sab: 5, dom: 6 };
const MONTHS_RE = { gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
  gen: 1, feb: 2, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, sett: 9, ott: 10, nov: 11, dic: 12 };
const hhmm = (h, m) => `${pad(Number(h))}:${pad(Number(m || 0))}`;

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

function parseTrainingMessage(text, squadId = "") {
  const clean = String(text).replace(/[​-‏⁠-⁤﻿­]/g, "").replace(/\r/g, "");
  const lines = clean.split("\n").map((l) => l.replace(/^[\s•·*\-–—>]+/, "").trim()).filter(Boolean);
  const out = { date: null, time: null, end: "", squadId: "", matched: [], ambiguous: [], unknown: [] };
  const today = parse(todayStr);
  const isHeader = (l) => {
    const n = normText(l);
    return /allenament/.test(n) || /\b(oggi|domani|dopodomani)\b/.test(n) ||
      /\b(stasera|stamattina|stamani|stanotte|domattina|prossim[oa])\b|\b(questa\s+(sera|mattina)|questo\s+pomeriggio)\b|\b(tra|fra)\s+(\d{1,2}|un|uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci)\s+giorn[oi]\b/.test(n) || // V47
      /\b([01]?\d|2[0-3])[:.][0-5]\d\b/.test(n) ||
      Object.keys(WD_RE).some((w) => w.length > 3 && new RegExp(`\\b${w}\\b`).test(n)) || /\b\d{1,2}\/\d{1,2}\b/.test(n);
  };
  const headLines = [], nameLines = [];
  lines.forEach((l, i) => ((i === 0 || (!nameLines.length && isHeader(l))) && isHeader(l) ? headLines : nameLines).push(l));
  let head = normText(headLines.join(" "));
  let rest = headLines.join(" ");
  const cut = (re) => { rest = rest.replace(re, " "); };

  // orario: intervallo "19:30-21", "19-20:30", "dalle 19 alle 21", oppure "19:30" / "ore 19"
  let m = head.match(/\b(?:dalle\s+)?([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\s*(?:-|–|alle)\s*([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\b/);
  if (m && Number(m[1]) >= 6 && Number(m[3]) > Number(m[1]) && (m[2] || m[4] || /dalle|ore/.test(head))) {
    out.time = hhmm(m[1], m[2]); out.end = hhmm(m[3], m[4]);
    cut(/\b(?:dalle\s+)?([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\s*(?:-|–|alle)\s*([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\b/i);
  } else if ((m = head.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/))) {
    out.time = hhmm(m[1], m[2]);
    cut(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  } else if ((m = head.match(/\b(?:ore|alle|h)\s*([01]?\d|2[0-3])\b/))) {
    out.time = hhmm(m[1], 0);
    cut(/\b(?:ore|alle|h)\s*([01]?\d|2[0-3])\b/i);
  }
  head = normText(rest);

  // giorno
  let date = null;
  const wdM = head.match(/\b(lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica)\b/) || head.match(/\b(lun|mar|mer|gio|ven|sab|dom)\b/);
  const wd = wdM ? WD_RE[wdM[1]] : null;
  const monthNames = Object.keys(MONTHS_RE).sort((a, b) => b.length - a.length).join("|");
  const dm = head.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\b`));
  const num = head.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  const pickYear = (d, mo) => {
    let y = today.getFullYear();
    let x = new Date(y, mo - 1, d);
    if (daysFrom(fmt(x), todayStr) > 60) x = new Date(y + 1, mo - 1, d); // "3 gennaio" scritto a dicembre
    return x;
  };
  // V47: «tra 2 giorni», «fra tre giorni» (numeri in lettere da uno a dieci)
  const NUMW = { un: 1, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10 };
  const traM = head.match(/\b(?:tra|fra)\s+(\d{1,2}|un|uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci)\s+giorn[oi]\b/);
  const prossimo = /\bprossim[oa]\b/.test(head);
  if (/\bdopodomani\b/.test(head)) date = addDays(today, 2);
  else if (/\b(domani|domattina)\b/.test(head)) date = addDays(today, 1);
  else if (/\b(oggi|stasera|stamattina|stamani|stanotte)\b|\bquest[ao]\s+(sera|mattina|pomeriggio)\b/.test(head)) date = today;
  else if (traM) date = addDays(today, NUMW[traM[1]] || Number(traM[1]));
  else if (dm) date = pickYear(Number(dm[1]), MONTHS_RE[dm[2]]);
  else if (num) date = num[3] ? new Date(Number(num[3].length === 2 ? "20" + num[3] : num[3]), Number(num[2]) - 1, Number(num[1])) : pickYear(Number(num[1]), Number(num[2]));
  else if (wd !== null) {
    const dn = head.match(/\b(\d{1,2})\b/);
    if (prossimo && !dn) { // V47: «sabato prossimo» = quel giorno della settimana (lun–dom) successiva a quella di oggi
      const nx = addDays(weekStartOf(today), 7);
      for (let k = 0; k < 7 && !date; k++) { const x = addDays(nx, k); if ((x.getDay() + 6) % 7 === wd) date = x; }
    } else
    for (let k = -7; k <= 60 && !date; k++) {
      const x = addDays(today, k);
      if ((x.getDay() + 6) % 7 === wd && (dn ? x.getDate() === Number(dn[1]) : k >= 0)) date = x;
    }
  }
  if (date && !isNaN(date)) out.date = fmt(date);
  // (con le lettere accentate \b non funziona: si controlla a mano che prima e dopo non ci siano lettere)
  cut(new RegExp(`(?<!\\p{L})(allenamento|allenamenti|allen|all|ore|alle|dalle|del|di|il|oggi|domani|dopodomani|stasera|stamattina|stamani|stanotte|domattina|questa|questo|sera|mattina|pomeriggio|prossimo|prossima|settimana|della|tra|fra|giorni|giorno|uno|un|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|lunedì|lunedi|martedì|martedi|mercoledì|mercoledi|giovedì|giovedi|venerdì|venerdi|sabato|domenica|lun|mar|mer|gio|ven|sab|dom|${monthNames})(?!\\p{L})`, "giu"));
  cut(/\b\d{1,2}(\/\d{1,2}(\/\d{2,4})?)?\b/g);
  const label = rest.replace(/[,;:.!·•|–—-]+/g, " ").replace(/\s+/g, " ").trim();

  // squadra
  if (label) {
    const nl = normText(label);
    const sq = squadList().find((s) => { const ns = normText(s.name); return ns && (nl === ns || nl.includes(ns) || ns.includes(nl)); });
    if (sq) out.squadId = sq.id; // altro testo sulla riga del titolo (es. il luogo) si ignora
  }
  const squad = squadById(out.squadId || squadId);

  // giocatori
  const players = [...state.players.values()];
  const inSquad = (id) => !!squad && squad.members.includes(id);
  const tokens = nameLines.flatMap((l) => l.split(/,|;|\s+e\s+|\s+\+\s+/)).map((x) => x.replace(/[^\p{L}\p{N}' .]/gu, "").replace(/\s+/g, " ").trim()).filter((x) => /\p{L}/u.test(x));
  const seen = new Set();
  tokens.forEach((tok) => {
    const t = normText(tok).replace(/\./g, "");
    if (!t || seen.has(t)) return;
    seen.add(t);
    const words = t.split(" ");
    const score = (p) => {
      const n = normText(p.nome), c = normText(p.cognome), nick = normText(p.nickname || "");
      if (t === c || t === `${n} ${c}` || t === `${c} ${n}` || (nick && t === nick)) return 4;
      if (words.length === 2) {
        const [a, b] = words;
        if ((a === c && (b === n || (b.length === 1 && n.startsWith(b)))) || (b === c && (a === n || (a.length === 1 && n.startsWith(a))))) return 4;
      }
      if (t === n) return 2;
      if (c.length >= 4 && levenshtein(t, c) <= (c.length >= 7 ? 2 : 1)) return 1;
      return 0;
    };
    let best = 0, cands = [];
    players.forEach((p) => {
      const sc = score(p);
      if (sc > best) { best = sc; cands = [p.id]; } else if (sc && sc === best) cands.push(p.id);
    });
    if (!best) { out.unknown.push(tok); return; }
    if (cands.length > 1) { const sqC = cands.filter(inSquad); if (sqC.length) cands = sqC; }
    if (cands.length === 1) { if (!out.matched.includes(cands[0])) out.matched.push(cands[0]); }
    else out.ambiguous.push({ token: tok, cands });
  });
  return out;
}

/* ------------------------------------------------------------------ *
 *  Squadre: barra nella scheda Giocatori, finestra e profilo del giocatore
 * ------------------------------------------------------------------ */
function renderSquadBar() {
  const bar = $("squad-bar");
  const items = squadList().map((sq) => {
    const on = state.filterSquad === sq.id;
    const b = el("button", "squad-chip" + (on ? " on" : ""));
    b.type = "button";
    b.style.setProperty("--squad", sq.color);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Mostra tutti i giocatori" : `Mostra solo i componenti di ${sq.name}`;
    b.append(el("span", "squad-dot"), el("span", "", sq.name), el("span", "squad-n", String(sq.members.length)));
    b.addEventListener("click", () => { state.filterSquad = on ? "" : sq.id; renderPlayers(); });
    if (!on) return b;
    // FILTRI v9: pastiglia e matita restano insieme (non vanno a capo separate)
    const unit = el("span", "squad-unit");
    unit.append(b, iconBtn("edit", `Modifica ${sq.name}`, () => openSquadDialog(sq.id), "sm squad-edit"));
    return unit;
  });
  const add = el("button", "squad-chip add");
  add.type = "button";
  add.append(icon("add"), el("span", "", "Squadra"));
  add.title = "Crea una squadra (per gli allenamenti)";
  add.addEventListener("click", () => openSquadDialog());
  bar.replaceChildren(el("span", "squad-label", "Squadre"), ...items, add);
}

let editingSquadId = null;
let sqSel = new Set();
function openSquadDialog(id = null) {
  const sq = squadById(id);
  editingSquadId = sq ? id : null;
  const f = $("squad-form");
  f.reset();
  $("squad-title").textContent = sq ? "Modifica squadra" : "Nuova squadra";
  $("squad-delete").hidden = !sq;
  f.elements.name.value = sq ? sq.name : "";
  const taken = takenColors(sq ? sq.id : "");
  const color = sq ? sq.color : SQUAD_COLORS.find((c) => !taken.has(c)) || SQUAD_COLORS[0];
  $("squad-colors").replaceChildren(...SQUAD_COLORS.map((c, i) => {
    const l = el("label", "swatch");
    l.style.setProperty("--squad", c);
    const r = el("input");
    r.type = "radio"; r.name = "color"; r.value = c; r.checked = c === color;
    const who = c !== color && taken.get(c); // già di un'altra squadra o di un allenatore: non si può scegliere
    r.disabled = !!who;
    if (who) { l.classList.add("used"); l.title = `Già usato da ${who}`; }
    r.setAttribute("aria-label", `Colore ${i + 1}` + (who ? ` (già di ${who})` : ""));
    l.append(r);
    return l;
  }));
  sqSel = new Set(sq ? sq.members : []);
  $("squad-slots").replaceChildren(...(sq ? sq.slots : []).slice().sort((a, b) => a.dow - b.dow || a.time.localeCompare(b.time)).map(slotRow));
  $("squad-search").value = "";
  renderSquadMembers();
  $("squad-dialog").showModal();
  if (!sq) f.elements.name.focus();
}
$("squad-search").addEventListener("input", () => renderSquadMembers());

// una riga degli allenamenti fissi: giorno, inizio, fine (facoltativa)
function slotRow(slot = null) {
  const r = el("div", "slot-row");
  r.dataset.id = slot ? slot.id : `sl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const day = el("select");
  day.setAttribute("aria-label", "Giorno");
  DOW_NAMES.forEach((n, i) => day.append(new Option(isMobile() ? n.slice(0, 3) : n, String(i)))); // al telefono "Mar", "Mer"…
  day.value = String(slot ? slot.dow : 0);
  const mk = (val, label) => {
    const i = el("input");
    i.inputMode = "numeric"; i.autocomplete = "off"; i.maxLength = 5; i.placeholder = "hh:mm";
    i.value = val || "";
    i.setAttribute("aria-label", label);
    i.addEventListener("input", () => i.classList.remove("invalid"));
    return i;
  };
  const from = mk(slot && slot.time, "Inizio"), to = mk(slot && slot.end, "Fine (facoltativa)");
  r.append(day, from, el("span", "muted", "–"), to, iconBtn("close", "Togli questo orario", () => r.remove(), "sm"));
  return r;
}
$("squad-slot-add").addEventListener("click", () => {
  const rows = $("squad-slots");
  const last = rows.lastElementChild;
  const r = slotRow();
  if (last) r.querySelector("select").value = last.querySelector("select").value; // di solito si aggiunge un altro giorno vicino
  rows.append(r);
  r.querySelectorAll("input")[0].focus();
});
// legge gli orari fissi dalla finestra; null se un orario non è valido
function readSquadSlots() {
  const out = [];
  for (const r of $("squad-slots").children) {
    const [from, to] = r.querySelectorAll("input");
    if (!from.value.trim() && !to.value.trim()) continue;
    const time = normTime(from.value);
    const end = to.value.trim() ? normTime(to.value) : "";
    if (!time) { from.classList.add("invalid"); from.focus(); toast("Orario non valido: scrivilo come 19:30"); return null; }
    if (end === null || (end && toMin(end) <= toMin(time))) { to.classList.add("invalid"); to.focus(); toast("Orario di fine non valido: deve essere dopo l'inizio"); return null; }
    out.push({ id: r.dataset.id, dow: Number(r.querySelector("select").value), time, end });
  }
  return out;
}
function renderSquadMembers() {
  const q = normText($("squad-search").value.trim());
  let arr = [...state.players.values()];
  if (q) arr = arr.filter((p) => normText(`${p.nome} ${p.cognome} ${p.nickname || ""} ${p.cognome} ${p.nome}`).includes(q));
  // già nella squadra in cima (quando si apre), poi tutti in ordine alfabetico
  arr.sort((a, b) => (sqSel.has(a.id) ? 0 : 1) - (sqSel.has(b.id) ? 0 : 1) || byName(a, b));
  $("squad-members").replaceChildren(...arr.map((p) => {
    const r = el("label", "tr-row" + (sqSel.has(p.id) ? " on" : ""));
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = sqSel.has(p.id);
    cb.addEventListener("change", () => {
      if (cb.checked) sqSel.add(p.id); else sqSel.delete(p.id);
      r.classList.toggle("on", cb.checked);
      $("squad-count").textContent = `· ${sqSel.size}`;
    });
    const meta = el("span", "tr-row-meta");
    meta.append(el("span", "chip-level", fmtLevel(p.livello)));
    r.append(cb, el("span", "tr-row-name", `${p.cognome} ${p.nome}`), meta);
    return r;
  }), ...(arr.length ? [] : [el("p", "hint", "Nessun giocatore trovato.")]));
  $("squad-count").textContent = `· ${sqSel.size}`;
}
$("squad-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const name = f.name.value.trim();
  if (!name) return;
  if (squadList().some((s) => s.id !== editingSquadId && normText(s.name) === normText(name))) { toast("Esiste già una squadra con questo nome"); return; }
  const id = editingSquadId || `sq${Date.now().toString(36)}`;
  const color = f.color.value || SQUAD_COLORS[0];
  const members = [...sqSel];
  const slots = readSquadSlots();
  if (!slots) return;
  const ok = await editSquads((teams) => ({ ...teams, [id]: { ...(teams[id] || {}), name, color, members, slots } }));
  if (ok) $("squad-dialog").close();
});
$("squad-delete").addEventListener("click", async () => {
  const sq = squadById(editingSquadId);
  if (!sq) return;
  const sure = await confirmDialog({
    title: `Eliminare la squadra ${sq.name}?`,
    text: "I giocatori e gli allenamenti già fatti restano: gli allenamenti di questa squadra resteranno senza squadra.",
    okLabel: "Elimina", icon: "delete", danger: true,
  });
  if (!sure) return;
  const ok = await editSquads((teams) => { const x = { ...teams }; delete x[sq.id]; return x; });
  if (ok) { if (state.filterSquad === sq.id) state.filterSquad = ""; $("squad-dialog").close(); }
});

// Profilo del giocatore: squadre di cui fa parte (si spuntano qui o nella finestra della squadra)
function renderPlayerSquads() {
  const box = $("player-squads");
  const pid = editingPlayerId;
  const list = squadList();
  $("ps-squads-sec").hidden = !list.length; // GIOCATORE v10: senza squadre la sezione sparisce
  if (!list.length) { box.replaceChildren(); return; }
  // tiene le spunte già cambiate per questo giocatore (la finestra resta aperta mentre arrivano aggiornamenti)
  const same = box.dataset.pid === String(pid || "");
  box.dataset.pid = String(pid || "");
  const prev = same ? new Map([...box.querySelectorAll("input[data-squad]")].map((i) => [i.dataset.squad, i.checked])) : new Map();
  box.replaceChildren(...list.map((sq) => {
    const l = el("label", "ps-chip");
    l.style.setProperty("--squad", sq.color);
    const cb = el("input");
    cb.type = "checkbox";
    cb.dataset.squad = sq.id;
    cb.checked = prev.has(sq.id) ? prev.get(sq.id) : !!pid && sq.members.includes(pid);
    l.append(cb, el("span", "squad-dot"), el("span", "ps-chip-nm", sq.name), icon("check"));
    return l;
  }));
}
function readPlayerSquads() {
  return new Map([...$("player-squads").querySelectorAll("input[data-squad]")].map((i) => [i.dataset.squad, i.checked]));
}
async function syncPlayerSquads(pid, want) {
  const changes = [...want].filter(([id, on]) => { const sq = squadById(id); return sq && sq.members.includes(pid) !== on; });
  if (!changes.length) return true;
  return editSquads((teams) => {
    const x = { ...teams };
    changes.forEach(([id, on]) => {
      if (!x[id]) return;
      const mem = new Set(x[id].members || []);
      if (on) mem.add(pid); else mem.delete(pid);
      x[id] = { ...x[id], members: [...mem] };
    });
    return x;
  });
}

/* ------------------------------------------------------------------ *
 *  V25: «Agenda del giorno» (PC)
 *  Al PC aprire un giorno non apre più la finestra: l'agenda prende il posto delle colonne della settimana
 *  dentro lo stesso riquadro che scorre (.main-col). state.focusDay resta il giorno aperto; il pannello
 *  giocatori non si sposta. Al telefono openDay/la finestra restano come prima.
 * ------------------------------------------------------------------ */
// V25: partite del giorno da tutte le sorgenti (settimana mostrata, da oggi in poi, passate), senza doppioni
function agMatches(date) {
  const seen = new Set(), out = [];
  [...state.matches, ...state.upcoming, ...state.past].forEach((m) => {
    if (m.date === date && !seen.has(m.id)) { seen.add(m.id); out.push({ ...m, players: m.players || [], contacted: m.contacted || [] }); }
  });
  return out.sort((a, b) => a.time.localeCompare(b.time));
}
const agIsOpen = (m) => m.date >= todayStr && seats(m) < 4;
const agOpenList = (date) => agMatches(date).filter(agIsOpen);
// intervallo [inizio, fine) in minuti: partita 90', lezione 60', allenamento fino all'ora di fine (90' se manca)
function agSpan(x) {
  const s = toMin(x.time);
  return [s, isTraining(x) ? (x.end ? toMin(x.end) : s + (x.lesson ? 60 : MATCH_MIN)) : s + MATCH_MIN];
}
const agOverlap = (a, b) => { if (a === b || a.id === b.id) return false; const [s1, e1] = agSpan(a), [s2, e2] = agSpan(b); return s1 < e2 && s2 < e1; };
const fmtWdLong = new Intl.DateTimeFormat("it-IT", { weekday: "long" });
const agDayWord = (date) => `${fmtWdLong.format(parse(date))} ${parse(date).getDate()}`;
// giorno precedente / successivo (la domenica non c'è)
const agNeighbour = (date, dir) => { let d = addDays(parse(date), dir); if (d.getDay() === 0) d = addDays(d, dir); return fmt(d); };

let agScrollBack = 0;   // scorrimento della settimana prima di aprire l'agenda (si ripristina all'uscita)
let agWeekBack = "";    // settimana mostrata quando si è aperta l'agenda: lo scroll si ripristina solo se è la stessa
let agBackFocus = "";   // data del giorno da cui si è entrati: ci si rimette il fuoco all'uscita
let agAutoNext = null;  // partita appena completata dal «+»: la selezione passa alla prossima aperta
const agOpenRest = new Set(); // partite complete aperte (scheda espansa) nella zona destra

function agFirstOpen(date) { return agOpenList(date)[0] || null; }
function agSelectDefault(date) {
  const cur = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (cur && cur.date === date) return; // selezione già di questo giorno: resta
  const f = agFirstOpen(date);
  state.selectedMatchId = f ? f.id : null;
}
function agOpen(date) {
  tlPopClose(false);
  if (!state.focusDay) { agScrollBack = tlScroller().scrollTop; agBackFocus = date; agWeekBack = fmt(state.weekStart); }
  agGo(date, true);
}
// vai a un giorno (anche di un'altra settimana: stessa sottoscrizione delle frecce in alto)
function agGo(date, first = false) {
  const wk = weekStartOf(parse(date));
  state.focusDay = date;
  agAutoNext = null;
  if (fmt(wk) !== fmt(state.weekStart)) {
    state.weekStart = wk; state.panelDay = null; state.pendingSelectId = null; state.mobileDay = null;
    state.selectedMatchId = null;
    subscribeWeek();
  }
  if (!first) state.selectedMatchId = null;
  agSelectDefault(date);
  render();
  tlScroller().scrollTop = 0;
}
// esce dall'agenda: la settimana torna con lo scroll di prima
function agClose(restore = true) {
  if (!state.focusDay) return;
  const back = state.focusDay;
  state.focusDay = null;
  state.selectedMatchId = null;
  state.panelDay = null;
  agAutoNext = null;
  render();
  if (restore) {
    const sc = tlScroller(), at = agWeekBack === fmt(state.weekStart) ? agScrollBack : 0;
    sc.scrollTop = at;
    requestAnimationFrame(() => { sc.scrollTop = at; });
    const idx = weekDates().indexOf(back);
    const nm = idx >= 0 ? $("days").querySelectorAll(".tl-head .tl-dayname")[idx] : null;
    if (nm) nm.focus({ preventScroll: true });
  }
}
// V25: posti liberi per sesso di una partita («♂», «♀» o «» se qualsiasi)
function agFreeSexes(m) {
  const t = TYPES[m.type] || TYPES.X, need = t.need || { M: 4, F: 0 };
  const cnt = sexCount(m.players);
  const free = [...Array(Math.max(0, need.M - cnt.M)).fill("M"), ...Array(Math.max(0, need.F - cnt.F)).fill("F")];
  const out = [];
  for (let k = 0; k < freeSeats(m); k++) out.push(free[k] || ""); // V40: gli ospiti occupano posti
  return out;
}
// V25: i giocatori che possono entrare in una partita, in ordine di adattamento:
// disponibilità esplicita per la data, poi abituale, poi livello vicino alla media, poi affinità con chi c'è già.
const agWhyTime = (a) => winsText(availWindows(a), ""); // V37: anche il pranzo («13–15 + 18–22»)
function agRanked(m, withContacted = false) {
  const skip = new Set([...m.players, ...(withContacted ? [] : m.contacted || [])]);
  const lv = matchLevel(m);
  return [...state.players.values()].filter((p) => !skip.has(p.id) && eligibleFor(m, p) && !awayOn(p, m.date)).map((p) => { // V39
    const a = getAvail(m.date, p.id);
    const explicit = !!a && a.status === "available";
    const hf = explicit ? "yes" : habitFit(m, p);
    const tier = explicit ? 0 : hf === "yes" ? 1 : hf === "unknown" ? 2 : 3;
    const dist = lv !== null && hasLevel(p) ? Math.abs(Number(p.livello) - lv) : (lv === null ? 0 : 9);
    const aff = m.players.length ? affinity(p.id, m.players) : 0;
    let why;
    if (explicit) { const w = agWhyTime(a); why = w ? `disponibile ${w}` : "disponibile"; }
    else if (hf === "yes") why = "di solito";
    else if (hf === "no") why = "di solito non c'è";
    else why = hasLevel(p) ? `livello ${fmtLevel(p.livello)}` : "nessuna risposta";
    if (tier === 2 && hasLevel(p)) why = `livello ${fmtLevel(p.livello)}`;
    return { p, tier, dist, aff, why };
  }).sort((x, y) => x.tier - y.tier || x.dist - y.dist || y.aff - x.aff || byName(x.p, y.p));
}
const agLiberiTitle = (m) => `Liberi alle ${m.time}`;
const agTypeFor = (m) => `la ${(TYPES[m.type] || TYPES.X).label}`;

// V40: ospite nell'agenda del giorno: posto pieno e neutro, Collega e ×
function agGuestRow(m, nm) {
  const r = el("div", "ag-p guest present");
  r.setAttribute("role", "listitem");
  r.title = `${nm} · ospite: non è tra i giocatori`;
  r.append(el("span", "ag-d"), el("span", "ag-nm", nm), el("span", "guest-tag", "ospite"), guestLinkBtn(m, nm), guestRemoveBtn(m, nm));
  return r;
}
// V25: riga di un giocatore (presente, contattato o suggerito); drag e clic come nelle schede della settimana
function agPlayerRow(p, m, kind, extra = {}) {
  const r = el("div", `ag-p sex-${p.sesso} ${kind}`);
  r.title = `${p.nome} ${p.cognome} · livello ${fmtLevel(p.livello)}\nDoppio clic: profilo · trascinalo per spostarlo`;
  r.append(el("span", "ag-d"));
  const sd = sideBadge(p, "side ag-side");
  if (kind === "sugg") {
    // suggerito: nome, lato e livello su una riga, il perché sotto
    const tx = el("span", "ag-sg-tx"), l1 = el("span", "ag-sg-l1");
    l1.append(el("span", "ag-nm", shortName(p).trim()));
    if (sd) l1.append(sd);
    l1.append(el("span", "chip-level ag-lv", fmtLevel(p.livello)));
    tx.append(l1);
    r.append(tx);
  } else {
    r.append(el("span", "ag-nm", shortName(p).trim()));
    if (kind !== "contacted") { // i contattati hanno già posto per lo stato e i pulsanti: lato e livello restano nel suggerimento
      if (sd) r.append(sd);
      r.append(el("span", "chip-level ag-lv", fmtLevel(p.livello)));
    }
  }
  r.draggable = true;
  const from = kind === "present" ? { kind: "match", matchId: m.id } : kind === "contacted" ? { kind: "contacted", matchId: m.id } : { kind: "panel" };
  r.addEventListener("dragstart", (ev) => { ev.stopPropagation(); startDrag(ev, r, p.id, from); });
  r.addEventListener("dragend", endDrag);
  r.addEventListener("click", (e) => {
    if (e.target.closest("button, a")) return;
    e.stopPropagation();
    if (e.detail > 1) openPlayerDialog(p.id);
    else if (csOpen()) csShow(p.id);
    else if (state.selectedMatchId !== m.id && agIsOpen(m)) selectMatch(m.id);
  });
  return r;
}
// pulsante WhatsApp a icona (si espande in «Invita» al passaggio del mouse, come nel riquadro statistiche) + «+» rotondo
function agInviteActs(p, m) {
  const when = `${agDayWord(m.date)} alle ${m.time}`;
  const slot = el("span", "skd-invs");
  const inv = el("button", "skd-inv");
  inv.type = "button"; inv.dataset.fk = `inv:${m.id}:${p.id}`;
  inv.insertAdjacentHTML("beforeend", WA_SVG);
  inv.append(el("span", "skd-invt", "Invita"));
  if (!waNumber(p.telefono)) { inv.disabled = true; inv.title = "Nessun numero di telefono"; }
  else inv.title = `Invita su WhatsApp: ${inviteText(p, m)}`;
  inv.setAttribute("aria-label", `Invita ${fullName(p)} su WhatsApp per la partita di ${when}`);
  inv.addEventListener("click", (e) => { e.stopPropagation(); waInvite(p, m); });
  slot.append(inv);
  const add = el("button", "skd-add");
  add.type = "button"; add.dataset.fk = `add:${m.id}:${p.id}`; add.title = "Aggiungi alla partita (ha detto sì)";
  add.setAttribute("aria-label", `Aggiungi ${fullName(p)} alla partita di ${when}`);
  add.append(icon("add"));
  add.addEventListener("click", async (e) => {
    e.stopPropagation();
    add.disabled = true;
    agAutoNext = m.id;
    const ok = await dropOnMatch({ pid: p.id, from: { kind: "panel" } }, m, null); // stessa scrittura del trascinamento
    if (!ok) { add.disabled = false; agAutoNext = null; return; }
    toast(`${p.nome} ${p.cognome} ${p.sesso === "F" ? "aggiunta" : "aggiunto"} alla partita`, 2500);
  });
  const acts = el("span", "skd-acts ag-acts-pl");
  acts.append(slot, add);
  return acts;
}
// azioni della partita: nota e modifica sempre a portata, il resto (copia, elimina) nel menu
function agMatchActs(m) {
  const acts = el("div", "ag-acts");
  acts.append(noteBtn(m), iconBtn("edit", "Modifica orario e tipo", () => openMatchDialog(m.date, m), "act-edit"));
  const more = iconBtn("more_vert", "Altre azioni della partita", () => openMenu(more, [
    { icon: "content_copy", label: "Copia il messaggio per WhatsApp", onClick: () => copyMatch(m) },
    { icon: "delete", label: `Elimina la partita delle ${m.time}`, danger: true, sep: true, onClick: () => deleteMatch(m) },
  ], { title: "Partita" }));
  more.setAttribute("aria-haspopup", "menu");
  acts.append(more);
  return acts;
}
const agMissBadge = (m) => {
  const miss = freeSeats(m), soon = m.date === todayStr || m.date === fmt(addDays(parse(todayStr), 1));
  const b = el("span", "ag-miss" + (soon ? " urg" : ""), `−${miss}`);
  b.title = `Mancano ${miss} giocator${miss === 1 ? "e" : "i"}`;
  return b;
};
function agTypePill(m) {
  const t = TYPES[m.type] || TYPES.X;
  return el("span", `badge type-${m.type} ag-type`, t.label);
}

// V25: scheda grande di una partita aperta
function agCard(m) {
  const t = TYPES[m.type] || TYPES.X;
  const sel = m.id === state.selectedMatchId;
  const card = el("li", "ag-card" + (sel ? " sel" : "") + (m.date === todayStr || m.date === fmt(addDays(parse(todayStr), 1)) ? " urg" : ""));
  card.dataset.id = m.id;
  card.setAttribute("aria-label", `${m.time}, partita ${t.adj}, mancano ${freeSeats(m)}${sel ? ", selezionata" : ""}`);
  if (sel) card.setAttribute("aria-current", "true");
  // riga 1: ora, tipo, livello medio, mancanti, azioni
  const h = el("div", "ag-h");
  h.append(el("span", "ag-time", m.time), agTypePill(m));
  const lv = matchLevel(m);
  if (lv !== null) { const a = el("span", "ag-avg", `Ø ${lv.toFixed(1)}`); a.title = "Livello medio dei presenti"; h.append(a); }
  h.append(agMissBadge(m), el("span", "ag-sp"), agMatchActs(m));
  card.append(h);
  const cols = el("div", "ag-cols");
  const left = el("div", "ag-left");
  // riga 2: presenti e posti mancanti
  const seatBox = el("div", "ag-seats"); // V40: non «seats», c'è la funzione
  seatBox.setAttribute("role", "list");
  seatBox.setAttribute("aria-label", "Giocatori presenti e posti liberi");
  m.players.forEach((id) => {
    const p = state.players.get(id);
    if (!p) return;
    const r = agPlayerRow(p, m, "present");
    r.setAttribute("role", "listitem");
    if (wasContacted(m, id)) { const y = icon("check", "ag-yes"); y.title = "Ha risposto sì al messaggio"; y.setAttribute("aria-label", "ha risposto sì"); r.insertBefore(y, r.querySelector(".ag-lv").nextSibling); }
    const tm = m.teams && m.teams[id];
    if (tm) r.querySelector(".ag-nm").append(el("span", "ag-team", tm));
    r.append(iconBtn("close", `Togli ${fullName(p)} dalla partita`, () => removeFromMatch(m, id), "sm rm-btn ag-rm"));
    seatBox.append(r);
  });
  guestsOf(m).forEach((nm) => seatBox.append(agGuestRow(m, nm))); // V40
  agFreeSexes(m).forEach((sx) => {
    const b = el("button", `ag-seat${sx ? " sex-" + sx : ""}`);
    b.type = "button";
    b.setAttribute("role", "listitem");
    const lab = sx === "F" ? "Manca una donna" : sx === "M" ? "Manca un uomo" : "Posto libero";
    b.title = `${lab}: scegli chi metterci (o trascina un giocatore qui)`;
    if (sx) b.append(el("span", "ag-sx", sx === "F" ? "♀" : "♂"));
    b.append(el("span", "", lab));
    b.addEventListener("click", (e) => { e.stopPropagation(); openPicker({ kind: "match", matchId: m.id }); });
    seatBox.append(b);
  });
  left.append(seatBox);
  // riga 3: contattati con lo stato
  left.append(agContacted(m));
  if (m.nota) {
    const nt = el("button", "ag-note" + (noteUnread(m) ? " unread" : ""));
    nt.type = "button";
    nt.title = "Modifica la nota";
    nt.append(icon("sticky_note_2"), el("span", "ag-note-t", m.nota.replace(/\s+/g, " ")), el("span", "ag-note-by", noteAuthor(m)));
    nt.addEventListener("click", (e) => { e.stopPropagation(); openNoteDialog(m); });
    left.append(nt);
  }
  cols.append(left, agSugg(m));
  card.append(cols);
  card.addEventListener("click", () => { if (state.selectedMatchId !== m.id) selectMatch(m.id); });
  matchDropTarget(card, m);
  return card;
}
function agContacted(m) {
  const zone = el("div", "ag-ct");
  const ids = ctPending(m).filter((id) => state.players.has(id)); // V27: i «no» in una riga in fondo
  const noLine = ctNoLine(m);
  const hd = el("div", "ag-ct-h");
  hd.append(icon("call"), el("span", "", ids.length || noLine ? ctLabel(m).replace(/^0 contattati$/, "Nessun contattato") : "Nessun contattato"));
  zone.append(hd);
  if (ids.length || noLine) {
    const list = el("div", "ag-ct-list");
    list.setAttribute("role", "list");
    ids.map((id) => state.players.get(id)).sort(byName).forEach((p) => {
      const r = agPlayerRow(p, m, "contacted");
      r.setAttribute("role", "listitem");
      const st = el("span", "ag-st wait");
      st.append(icon("schedule"), el("span", "ag-st-t", "in attesa"));
      st.title = "Contattato, in attesa di risposta";
      r.append(st);
      const bx = el("span", "ag-ct-btns");
      bx.append(...contactBtns(m, p.id));
      r.append(bx);
      list.append(r);
    });
    if (noLine) list.append(noLine);
    zone.append(list);
  } else if (!isMobile()) hd.title = "Trascina qui un giocatore per segnarlo come contattato";
  // tutta la zona accetta il trascinamento: un giocatore della partita torna tra i contattati
  zone.addEventListener("dragover", (e) => {
    const d = state.dragging;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const chk = checkContact(d.pid, m, d.from.kind === "match" ? d.from.matchId : null);
    zone.classList.toggle("drop-ok", chk.ok);
    zone.classList.toggle("drop-no", !chk.ok && !chk.same);
  });
  zone.addEventListener("dragleave", (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove("drop-ok", "drop-no"); });
  zone.addEventListener("drop", (e) => {
    e.preventDefault(); e.stopPropagation();
    const d = state.dragging;
    clearDropClasses();
    if (d) dropOnContacted(d, m);
  });
  return zone;
}
// riga 4: «Liberi alle 18:00», i 3 più adatti con Invita e «+»
function agSugg(m) {
  const box = el("section", "ag-sugg");
  const ranked = agRanked(m);
  const hid = `ag-s-${m.id}`;
  box.setAttribute("aria-labelledby", hid);
  const hd = el("div", "ag-sugg-h");
  const h = el("h4", "", agLiberiTitle(m)); h.id = hid;
  hd.append(h, el("span", "ag-sugg-n", ranked.length ? `${ranked.length} compatibil${ranked.length === 1 ? "e" : "i"}` : ""));
  box.append(hd);
  if (!ranked.length) { box.append(el("p", "ag-none", `Nessun giocatore libero e compatibile alle ${m.time}.`)); return box; }
  const list = el("div", "ag-sugg-list");
  list.setAttribute("role", "list");
  ranked.slice(0, 3).forEach(({ p, why }) => {
    const r = agPlayerRow(p, m, "sugg");
    r.setAttribute("role", "listitem");
    r.classList.add("ag-sg");
    { const w = el("span", "ag-why", why); w.title = `${p.nome} ${p.cognome}: ${why}`; r.querySelector(".ag-sg-tx").append(w); }
    r.append(agInviteActs(p, m));
    list.append(r);
  });
  box.append(list);
  if (ranked.length > 3) {
    const more = el("button", "text-btn ag-more", `+${ranked.length - 3} altri`);
    more.type = "button"; more.dataset.fk = `more:${m.id}`;
    more.title = "Mostra l'elenco completo in cima al pannello a destra";
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      if (state.selectedMatchId !== m.id) selectMatch(m.id);
      if (document.body.classList.contains("side-hidden")) setSideHidden(false);
      requestAnimationFrame(() => { $("players-list").scrollTop = 0; $("players-list").querySelector(".pcard")?.focus({ preventScroll: true }); });
    });
    box.append(more);
  }
  return box;
}

// V25: zona destra «Il resto della giornata»
function agRest(date, matches, past) {
  const sel = state.selectedMatchId ? matches.find((m) => m.id === state.selectedMatchId) : null;
  const wrap = el("aside", "ag-rest");
  const hid = "ag-rest-h";
  wrap.setAttribute("aria-labelledby", hid);
  const h = el("h3", "ag-zh", past ? "Partite e lezioni" : "Il resto della giornata"); h.id = hid;
  wrap.append(h);
  const items = [...matches.map((m) => ({ k: "m", x: m })), ...trainingsOn(date).map((t) => ({ k: "t", x: t })),
    ...(date >= todayStr ? slotGhostsOn(date).map((t) => ({ k: "t", x: t })) : [])]
    .sort((a, b) => a.x.time.localeCompare(b.x.time) || (a.k === "m" ? -1 : 1));
  const list = el("ul", "ag-tl");
  list.setAttribute("aria-labelledby", hid);
  const names = (ids) => ids.map((id) => state.players.get(id)).filter(Boolean);
  const ovl = (x) => (sel && x.k === "m" ? x.x.id !== sel.id && agOverlap(sel, x.x) : sel ? agOverlap(sel, x.x) : false);
  const ovlMark = (li, x) => {
    if (!ovl(x)) return;
    const o = el("span", "ag-ovl");
    o.append(icon("schedule"), "si sovrappone");
    o.title = `Si sovrappone alla partita delle ${sel.time} (${(isTraining(x.x) ? (x.x.lesson ? "lezione" : "allenamento") : "partita")} dalle ${x.x.time})`;
    li.classList.add("ovl");
    return o;
  };
  const dotsLine = (ps, gs = []) => {
    const line = el("span", "ag-rr-names");
    ps.forEach((p, i) => { const s = el("span", "ag-rr-n"); s.append(el("i", `ag-d sex-${p.sesso}`), shortName(p).trim()); line.append(s); });
    gs.forEach((g) => { const s = el("span", "ag-rr-n guest"); s.append(el("i", "ag-d"), el("i", "ag-rr-gn", g)); line.append(s); }); // V40: ospite, cerchio vuoto e corsivo
    return line;
  };
  items.forEach((x) => {
    if (x.k === "m") {
      const m = x.x, t = TYPES[m.type] || TYPES.X;
      const full = seats(m) >= 4, isOpenM = agIsOpen(m);
      const li = el("li", "ag-rr " + (full ? "full" : isOpenM ? "open" : "gone") + (sel && sel.id === m.id ? " sel" : ""));
      li.dataset.rid = m.id;
      const b = el("button", "ag-rr-main"); b.type = "button";
      const l1 = el("span", "ag-rr-l1");
      l1.append(el("b", "ag-rr-t", m.time), el("span", "ag-rr-ty", t.short));
      if (full) { const ok = icon("check", "ag-ok"); ok.setAttribute("aria-label", "completa"); l1.append(ok); }
      else if (isOpenM) { l1.append(el("span", "ag-rr-miss", `−${freeSeats(m)}`)); const w = el("span", "ag-where"); w.append(el("span", "ag-where-l", " (a sinistra)"), el("span", "ag-where-s", " (sopra)")); l1.append(w); }
      else l1.append(el("span", "ag-rr-gone", `incompleta ${seats(m)}/4`));
      const o = ovlMark(li, x); if (o) l1.append(o);
      b.append(l1);
      const ps = names(m.players);
      if ((ps.length || guestsOf(m).length) && (full || past)) b.append(dotsLine(ps, guestsOf(m)));
      if (past) {
        const res = [];
        if ((m.sets || []).length) res.push(m.sets.map((s) => `${s.a}-${s.b}`).join(" "));
        if (m.rating) res.push(`★ ${m.rating}`);
        if (res.length) { const rs = el("span", "ag-rr-res", res.join(" · ")); rs.title = "Risultato e voto di equilibrio"; b.append(rs); }
      }
      if (full && !past) {
        const open = agOpenRest.has(m.id);
        b.setAttribute("aria-expanded", String(open));
        b.title = open ? "Chiudi la scheda" : "Apri la scheda della partita";
        b.addEventListener("click", () => { if (agOpenRest.has(m.id)) agOpenRest.delete(m.id); else agOpenRest.add(m.id); render(); });
        li.append(b);
        if (open) {
          const det = el("div", "ag-rr-det");
          const top = el("div", "ag-rr-acts"); top.append(agMatchActs(m));
          det.append(top);
          const grid = el("div", "ag-det-list"); grid.setAttribute("role", "list");
          ps.forEach((p) => { const r = agPlayerRow(p, m, "present"); r.setAttribute("role", "listitem"); r.append(iconBtn("close", `Togli ${fullName(p)} dalla partita`, () => removeFromMatch(m, p.id), "sm rm-btn ag-rm")); grid.append(r); });
          guestsOf(m).forEach((nm) => grid.append(agGuestRow(m, nm))); // V40
          det.append(grid);
          li.append(det);
        }
        matchDropTarget(li, m);
      } else if (isOpenM) {
        b.title = "Vai alla scheda a sinistra";
        b.addEventListener("click", () => {
          if (state.selectedMatchId !== m.id) selectMatch(m.id);
          requestAnimationFrame(() => document.querySelector(`.ag-card[data-id="${m.id}"]`)?.scrollIntoView({ block: "nearest", behavior: tlReduced() ? "auto" : "smooth" }));
        });
        li.append(b);
      } else {
        b.addEventListener("click", () => { if (state.selectedMatchId !== m.id) selectMatch(m.id); });
        li.append(b);
      }
      list.append(li);
      return;
    }
    // lezione o allenamento
    const t = x.x, ps = trainingPlayers(t);
    const li = el("li", "ag-rr tr" + (t.lesson ? " lesson" : "") + (t.ghost ? " ghost" : ""));
    const b = el("button", "ag-rr-main"); b.type = "button";
    const l1 = el("span", "ag-rr-l1");
    l1.append(el("b", "ag-rr-t", t.time));
    if (t.lesson) {
      const co = coachById(t.coachId);
      l1.append(el("span", "ag-rr-ty", lessonLabel(t)), el("span", "ag-rr-sub", [...ps.map(shortName), ...lessonUnknown(t)].join(", ") || (co ? co.name : "Playtomic")));
      b.title = `${timeRange(t)} · ${lessonLabel(t)}${co ? " · " + co.name : ""}\nClic per vedere o sistemare chi si allena`;
    } else {
      const lk = trLook(t), sq = lk.sq; // V42
      l1.append(el("span", "ag-rr-ty", isCoachSession(t) ? lk.kind : "Allenamento"));
      const sub = [isCoachSession(t) ? (lk.co ? lk.co.name : "") : sq ? sq.name : "", t.ghost ? "scegli chi si allena" : (ps.map(shortName).join(", ") || "nessuno")].filter(Boolean).join(" · ");
      l1.append(el("span", "ag-rr-sub", sub));
      b.title = t.ghost ? "Allenamento fisso: clic per scegliere chi si allena" : "Clic per modificare l'allenamento";
    }
    const o = ovlMark(li, x); if (o) l1.append(o);
    b.append(l1);
    b.addEventListener("click", () => (t.ghost ? openTrainingDialog(t.date, null, t) : openTrainingDialog(t.date, t)));
    li.append(b);
    trainingDropTarget(li, t);
    list.append(li);
  });
  if (!items.length) list.append(el("li", "ag-empty-li", "Niente in programma."));
  wrap.append(list);
  // già impegnati: chi è in partita, lezione o allenamento quel giorno, con gli orari
  const busy = new Map();
  const note = (pid, time) => { if (!busy.has(pid)) busy.set(pid, []); busy.get(pid).push(time); };
  matches.forEach((m) => m.players.forEach((id) => note(id, m.time)));
  trainingsOn(date).forEach((t) => t.players.forEach((id) => note(id, t.time)));
  const rows = [...busy.entries()].map(([id, times]) => ({ p: state.players.get(id), times: times.sort() })).filter((r) => r.p)
    .sort((a, b) => a.times[0].localeCompare(b.times[0]) || byName(a.p, b.p));
  if (rows.length) {
    // giornata passata: l'elenco sta in un riquadro a parte, accanto
    const host = past ? el("aside", "ag-rest ag-rest2") : wrap;
    if (past) host.setAttribute("aria-labelledby", "ag-busy-h");
    const bh = el("h3", "ag-zh" + (past ? "" : " ag-zh2"), date === todayStr ? "Già impegnati oggi" : past ? `Impegnati ${fmtWdLong.format(parse(date))}` : `Già impegnati ${fmtWdLong.format(parse(date))}`); bh.id = "ag-busy-h";
    host.append(bh);
    const bl = el("ul", "ag-busy"); bl.setAttribute("aria-labelledby", "ag-busy-h");
    rows.forEach(({ p, times }) => {
      const li = el("li", "ag-by");
      li.append(el("i", `ag-d sex-${p.sesso}`), el("span", "ag-by-n", shortName(p).trim()), el("span", "ag-by-ar", "→"), el("span", "ag-by-t", times.join(", ")));
      li.title = `${fullName(p)} · ${times.join(", ")}`;
      bl.append(li);
    });
    host.append(bl);
    if (past) return [wrap, host];
  }
  return wrap;
}

function agSummary(date, matches) {
  const s = el("p", "ag-sum");
  const past = date < todayStr;
  const open = matches.filter(agIsOpen);
  const free = open.reduce((n, m) => n + freeSeats(m), 0);
  if (past) { s.append("Giornata passata"); if (matches.length) s.append(` · ${matches.length} partit${matches.length === 1 ? "a" : "e"}`); return s; }
  if (!matches.length) { s.append("Nessuna partita"); return s; }
  s.append(`${matches.length} partit${matches.length === 1 ? "a" : "e"} · `);
  if (open.length) { s.append(el("span", "ag-todo", `${open.length} da completare`), ` · ${free} post${free === 1 ? "o libero" : "i liberi"}`); }
  else { const ok = el("span", "ag-done"); ok.append(icon("check"), matches.length === 1 ? "completa" : "tutte complete"); s.append(ok); }
  return s;
}

// V25: l'agenda intera (testata appiccicata + due zone)
function agView(date) {
  const d = parse(date);
  const matches = agMatches(date);
  const past = date < todayStr;
  const sec = el("section", "agenda");
  sec.id = "agenda";
  sec.setAttribute("aria-labelledby", "ag-title");
  // testata
  const head = el("header", "ag-head");
  const lft = el("div", "ag-hl");
  const row = el("div", "ag-tr");
  const arrow = (dir, ic, label) => { const b = iconBtn(ic, label, () => agGo(agNeighbour(date, dir)), "ag-arrow"); b.dataset.fk = `nav:${dir}`; return b; };
  const title = el("h2", "ag-title", capFirst(fmtLong.format(d))); title.id = "ag-title"; title.tabIndex = -1;
  row.append(arrow(-1, "chevron_left", `Giorno precedente: ${capFirst(fmtLong.format(parse(agNeighbour(date, -1))))} (←)`), title,
    arrow(1, "chevron_right", `Giorno successivo: ${capFirst(fmtLong.format(parse(agNeighbour(date, 1))))} (→)`));
  lft.append(row, agSummary(date, matches));
  const nav = el("nav", "ag-days");
  nav.setAttribute("aria-label", "Giorni della settimana");
  const wk = Array.from({ length: WEEK_DAYS }, (_, i) => fmt(addDays(weekStartOf(d), i)));
  wk.forEach((dt, i) => {
    const n = agOpenList(dt).length, p = parse(dt);
    const b = el("button", "ag-day" + (dt === date ? " on" : "") + (dt === todayStr ? " today" : "") + (dt < todayStr ? " past" : ""));
    b.type = "button"; b.dataset.fk = `day:${dt}`;
    const lab = `${capFirst(fmtLong.format(p))}${dt === todayStr ? ", oggi" : ""}${n ? `, ${n} da completare` : ""}`;
    b.title = lab; b.setAttribute("aria-label", lab);
    if (dt === date) b.setAttribute("aria-current", "date");
    b.append(el("span", "ag-dl", `${DAY_NAMES[i].charAt(0)} ${p.getDate()}`));
    if (n > 0) b.append(el("span", "ag-dn", String(n)));
    b.addEventListener("click", () => { if (dt !== date) agGo(dt); });
    nav.append(b);
  });
  const btns = el("div", "ag-btns");
  const add = el("button", "tonal"); add.type = "button"; add.append(icon("add"), el("span", "", "Partita"));
  add.addEventListener("click", () => openMatchDialog(date));
  const addTr = el("button", "tonal"); addTr.type = "button"; addTr.append(icon("exercise"), el("span", "", "Allenamento"));
  addTr.addEventListener("click", () => openTrainingDialog(date));
  const back = el("button", "outlined ag-week"); back.type = "button"; back.append(icon("view_week"), el("span", "", "Settimana"));
  back.title = "Torna alla settimana (Esc)";
  back.addEventListener("click", () => agClose());
  btns.append(add, addTr, back);
  head.append(lft, nav, btns);
  sec.append(head);

  // corpo
  const body = el("div", "ag-body" + (past ? " past" : ""));
  const open = past ? [] : agOpenList(date);
  const main = el("section", "ag-main");
  if (!past) {
    main.setAttribute("aria-labelledby", "ag-main-h");
    const h = el("h3", "ag-zh", "Da completare"); h.id = "ag-main-h";
    if (open.length) h.append(el("span", "ag-zh-n", String(open.length)));
    main.append(h);
    if (open.length) {
      const list = el("ul", "ag-list"); list.setAttribute("aria-labelledby", "ag-main-h");
      open.forEach((m) => list.append(agCard(m)));
      main.append(list);
    } else {
      const e = el("div", "ag-empty");
      e.append(icon(matches.length ? "task_alt" : "event_available", "ag-empty-ic"),
        el("p", "ag-empty-t", matches.length ? `Tutte le partite di ${agDayWord(date)} sono complete` : `Nessuna partita ${agDayWord(date)}`));
      const b = el("button", "tonal"); b.type = "button"; b.append(icon("add"), el("span", "", "Partita"));
      b.addEventListener("click", () => openMatchDialog(date));
      e.append(b);
      main.append(e);
    }
    body.append(main, agRest(date, matches, false));
  } else {
    body.append(...[].concat(agRest(date, matches, true)));
  }
  sec.append(body);
  // clic sul vuoto della zona di sinistra = deseleziona (il resto lo fa il gestore dei clic generale)
  main.addEventListener("click", (e) => { if (e.target === main || e.target.classList.contains("ag-list")) { if (state.selectedMatchId) { state.selectedMatchId = null; render(); } } });
  return sec;
}
// disegna l'agenda dentro #days, senza perdere scorrimento e fuoco
function agRender() {
  const date = state.focusDay;
  // la partita appena completata dal «+»: la selezione passa alla prossima aperta
  if (agAutoNext) {
    const m = agMatches(date).find((x) => x.id === agAutoNext);
    if (!m) agAutoNext = null;
    else if (seats(m) >= 4) {
      const open = agOpenList(date);
      const nxt = open.find((x) => x.time > m.time) || open[0] || null;
      if (state.selectedMatchId === m.id) state.selectedMatchId = nxt ? nxt.id : null;
      agAutoNext = null;
    }
  }
  const sel0 = state.selectedMatchId ? matchById(state.selectedMatchId) : null;
  if (sel0 && sel0.date !== date) state.selectedMatchId = null;
  const sc = tlScroller(), top = sc.scrollTop;
  const ae = document.activeElement, fk = ae && $("days").contains(ae) ? ae.dataset.fk || (ae.id === "ag-title" ? "title" : "") : "";
  $("days").replaceChildren(agView(date));
  sc.scrollTop = top;
  if (fk) {
    const t = fk === "title" ? $("ag-title") : [...$("days").querySelectorAll("[data-fk]")].find((n) => n.dataset.fk === fk);
    if (t) t.focus({ preventScroll: true });
  }
  agLayout();
}
// misure: altezza della testata (per lo scorrimento sotto di lei) e altezza utile della zona destra
function agLayout() {
  const ag = $("agenda");
  if (!ag) return;
  const head = ag.querySelector(".ag-head"), sc = tlScroller();
  const hh = Math.round(head.getBoundingClientRect().height);
  ag.style.setProperty("--ag-head-h", hh + "px");
  const rest = ag.querySelector(".ag-rest");
  if (rest) rest.style.setProperty("--ag-rest-max", Math.max(260, sc.clientHeight - hh - 28) + "px");
}
addEventListener("resize", () => { if (state.focusDay) agLayout(); });

// V25: tastiera (←/→ giorno, J/K o ↑/↓ partita aperta, Esc settimana)
document.addEventListener("keydown", (e) => {
  if (!state.focusDay || isMobile() || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
  if (document.querySelector("dialog[open]") || $("menu").matches(":popover-open") || csOpen() || colEditing || tlPop) return;
  const t = e.target;
  if (t instanceof Element && t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
  const key = e.key;
  const step = (dir) => {
    const open = agOpenList(state.focusDay);
    if (!open.length) return;
    const i = open.findIndex((m) => m.id === state.selectedMatchId);
    const n = i < 0 ? (dir > 0 ? 0 : open.length - 1) : Math.max(0, Math.min(open.length - 1, i + dir));
    agAutoNext = null;
    state.selectedMatchId = open[n].id;
    render();
    requestAnimationFrame(() => document.querySelector(`.ag-card[data-id="${open[n].id}"]`)?.scrollIntoView({ block: "nearest", behavior: tlReduced() ? "auto" : "smooth" }));
  };
  if (key === "Escape") { e.preventDefault(); agClose(); }
  else if (key === "ArrowLeft") { e.preventDefault(); agGo(agNeighbour(state.focusDay, -1)); }
  else if (key === "ArrowRight") { e.preventDefault(); agGo(agNeighbour(state.focusDay, 1)); }
  else if (key === "j" || key === "J" || key === "ArrowDown") { e.preventDefault(); step(1); }
  else if (key === "k" || key === "K" || key === "ArrowUp") { e.preventDefault(); step(-1); }
});
// passando da PC a telefono con l'agenda aperta: si chiude (il telefono ha la sua vista del giorno)
mobileMQ.addEventListener("change", () => { if (state.focusDay) { state.focusDay = null; if (dayDialog.open) dayDialog.close(); render(); } });

/* ------------------------------------------------------------------ *
 *  V48: «Importa giocatori» da un foglio di calcolo (e «Scarica giocatori»)
 *  Passo 1: si incolla il testo (o si sceglie un .csv). Passo 2: anteprima con nuovi / da aggiornare / uguali / errori / da decidere.
 *  Aggiornare non cancella: le celle vuote non toccano nulla. Il sesso di chi è già in partite non cambia (come nella scheda).
 * ------------------------------------------------------------------ */
const IMP_TITLES = ["Nome", "Cognome", "Sesso", "Livello", "Lato", "Telefono", "Soprannome", "Squadra", "Note"];
const IMP_FIELDS = ["nome", "cognome", "sesso", "livello", "lato", "telefono", "soprannome", "squadra", "note"];
const IMP_HEAD = {
  nome: ["nome"], cognome: ["cognome"], full: ["nome e cognome", "nome cognome", "giocatore", "nominativo"],
  sesso: ["sesso", "m/f", "mf", "genere"], livello: ["livello", "level", "lv", "liv"], lato: ["lato", "posizione", "mano"],
  telefono: ["telefono", "cellulare", "tel", "cell"], soprannome: ["soprannome", "nickname"], squadra: ["squadra", "squadre"], note: ["note"],
};
let impRows = [], impNewSq = new Map(), impFilter = null, impOpenSame = false, impBusy = false;

// separatore: tab (copia da foglio), altrimenti «;» o «,» (CSV)
function impSep(text) {
  if (text.includes("\t")) return "\t";
  const first = text.split(/\r?\n/).find((l) => l.trim()) || "";
  let sc = 0, cc = 0, q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q) { if (ch === ";") sc++; else if (ch === ",") cc++; } }
  return sc > 0 && sc >= cc ? ";" : cc > 0 ? "," : ";";
}
// → [{line, cells}] con virgolette CSV (anche su più righe), righe vuote saltate; line = numero di riga del foglio
function impParse(text, sep) {
  const rows = [], s = text.replace(/^﻿/, "");
  let row = [], cell = "", q = false, line = 1, start = 1;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push({ line: start, cells: row.map((c) => c.trim()) }); row = []; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else { if (ch === "\n") line++; cell += ch; }
    } else if (ch === '"' && !cell.trim()) q = true;
    else if (ch === sep) endCell();
    else if (ch === "\r") { /* niente */ }
    else if (ch === "\n") { endRow(); line++; start = line; }
    else cell += ch;
  }
  endRow();
  return rows;
}
function impHeaders(cells) {
  const map = {}, ignored = [];
  cells.forEach((c, i) => {
    const n = normText(c);
    const f = Object.keys(IMP_HEAD).find((k) => IMP_HEAD[k].includes(n));
    if (f && !(f in map)) map[f] = i; else if (c) ignored.push(c);
  });
  return { map, ignored, ok: "nome" in map || "cognome" in map || "full" in map };
}
// «ROSSI» / «de luca» → «Rossi» / «De Luca»; se è già misto resta com'è
function impName(s) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (!s || !/\p{L}/u.test(s)) return s;
  return s === s.toLowerCase() || s === s.toUpperCase() ? capWords(s) : s;
}
const impNum = (x) => String(x).replace(".", ",");
const impKey = (n, c) => ptNorm(`${n} ${c}`).split(" ").filter(Boolean).sort().join(" ");
const impSide = (l, ad) => (l === "D" ? "DX" : l === "S" ? "SX" : l === "X" ? "DX/SX" : "") + (ad && (l === "D" || l === "S") ? " adattabile" : "");
const IMP_LATO = { D: ["d", "dx", "destra"], S: ["s", "sx", "sinistra"], X: ["x", "entrambi", "entrambe", "indifferente", "dx/sx", "tutti e due"],
  D2: ["destra adattabile", "dx adattabile", "destra si adatta", "dx si adatta", "d+", "dx+"], S2: ["sinistra adattabile", "sx adattabile", "sinistra si adatta", "sx si adatta", "s+", "sx+"] };
const impLatoTxt = (l, ad) => (l === "D" ? (ad ? "Destra adattabile" : "Destra") : l === "S" ? (ad ? "Sinistra adattabile" : "Sinistra") : l === "X" ? "Entrambi" : ""); // V48: come nel CSV
const impSex = (s) => (s === "M" ? "Uomo" : s === "F" ? "Donna" : "");

// una riga del foglio → valori normalizzati; undefined = cella vuota (non tocca nulla)
function impRow(line, g) {
  const it = { line, nome: "", cognome: "", sesso: "", livello: undefined, lato: undefined, adatta: undefined, telefono: "", nickname: "", note: "", squads: [], cellErr: [], warns: [], on: true };
  if (g.full) { const w = impName(g.full).split(" "); it.nome = w[0] || ""; it.cognome = w.slice(1).join(" "); }
  else { it.nome = impName(g.nome); it.cognome = impName(g.cognome); }
  const sx = normText(g.sesso);
  if (sx) {
    if (["m", "u", "uomo", "maschio", "maschile", "male"].includes(sx)) it.sesso = "M";
    else if (["f", "d", "donna", "femmina", "femminile", "female"].includes(sx)) it.sesso = "F";
    else it.cellErr.push(`Sesso «${g.sesso}» non riconosciuto (M o F)`);
  }
  const lv = String(g.livello || "").trim();
  if (lv) {
    const v = Number(lv.replace(",", "."));
    if (!isFinite(v)) it.cellErr.push(`Livello «${lv}» non è un numero: livello non importato`);
    else if (v < 0 || v > 7) it.cellErr.push(`Livello «${lv}» fuori scala (0–7): livello non importato`);
    else {
      const r = Math.round(v * 2) / 2;
      it.livello = r;
      if (r !== v) it.warns.push(`Livello ${impNum(v)} → ${impNum(r)} (a mezzi punti)`);
    }
  }
  const lt = normText(g.lato).replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
  if (lt) {
    const k = Object.keys(IMP_LATO).find((x) => IMP_LATO[x].includes(lt));
    if (k) { it.lato = k[0]; it.adatta = k.length > 1; } // D / S / X, e «adattabile» con D2 / S2
    else it.warns.push(`Lato «${g.lato}» non riconosciuto: lato non importato`);
  }
  const tel = String(g.telefono || "").trim();
  if (tel) { if (tel.replace(/\D/g, "").length < 9 || !waNumber(tel)) it.warns.push(`Telefono «${tel}» non valido: non importato`); else it.telefono = tel; it.telRaw = tel; }
  it.nickname = String(g.soprannome || "").replace(/\s+/g, " ").trim();
  it.note = String(g.note || "").trim();
  const seen = new Set();
  String(g.squadra || "").split(/[,/]/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean).forEach((n) => { const k = normText(n); if (!seen.has(k)) { seen.add(k); it.squads.push(n); } });
  return it;
}

// testo → {rows, ignored, noHeader}; abbina ogni riga a chi c'è già
function impBuild(text) {
  const raw = impParse(text, impSep(text));
  if (!raw.length) return { rows: [], ignored: [], noHeader: false };
  const h = impHeaders(raw[0].cells);
  let map = h.map, data = raw.slice(1), noHeader = false, ignored = h.ignored;
  if (!h.ok) { map = Object.fromEntries(IMP_FIELDS.map((f, i) => [f, i])); data = raw; noHeader = true; ignored = []; }
  const players = [...state.players.values()];
  const byKey = new Map(), byTel = new Map();
  players.forEach((p) => {
    const k = impKey(p.nome, p.cognome);
    if (!byKey.has(k)) byKey.set(k, p);
    const w = waNumber(p.telefono);
    if (w && !byTel.has(w)) byTel.set(w, p);
  });
  const sqByName = new Map(squadList().map((s) => [normText(s.name), s]));
  impNewSq = new Map();
  const seenKey = new Map(), seenTarget = new Map();
  const rows = data.map((r) => {
    const g = {};
    Object.entries(map).forEach(([f, i]) => { g[f] = r.cells[i] || ""; });
    const it = impRow(r.line, g);
    // abbinamento: nome+cognome (anche scambiati) → telefono → nome simile
    if (!it.nome || !it.cognome) { it.err = it.nome || it.cognome ? `Manca il ${it.nome ? "cognome" : "nome"}` : "Manca il nome"; }
    else {
      const key = impKey(it.nome, it.cognome);
      it.key = key;
      if (seenKey.has(key)) it.err = `Ripetuto: già alla riga ${seenKey.get(key)}`; else seenKey.set(key, it.line);
      let p = byKey.get(key), how = "name";
      if (!p && it.telefono) { p = byTel.get(waNumber(it.telefono)); how = "phone"; }
      if (p && !it.err) {
        if (seenTarget.has(p.id)) it.err = `Stesso giocatore della riga ${seenTarget.get(p.id)}`; else seenTarget.set(p.id, it.line);
      }
      if (!p && key.length >= 8) {
        let best = null, bd = 9;
        players.forEach((q) => { const d = levenshtein(key, impKey(q.nome, q.cognome)); if (d <= 1 && d < bd) { best = q; bd = d; } });
        if (best) { p = best; how = "similar"; }
      }
      if (p) it.target = { p, how };
    }
    // squadre: esistenti o da creare
    it.sq = it.squads.map((n) => {
      const k = normText(n), ex = sqByName.get(k);
      if (ex) return { id: ex.id, name: ex.name };
      if (!impNewSq.has(k)) impNewSq.set(k, { key: k, name: n, on: true });
      return { key: k, name: impNewSq.get(k).name };
    });
    return it;
  });
  return { rows, ignored, noHeader };
}

// risultato di una riga con le scelte attuali: {kind: new|update|same|error|decide, ...}
function impEval(it) {
  if (it.err) return { kind: "error", msg: it.err };
  const sim = it.target && it.target.how === "similar";
  if (sim && it.choice === undefined) return { kind: "decide", cand: it.target.p };
  const p = it.target && (!sim || it.choice === "same") ? it.target.p : null;
  const sqOk = it.sq.filter((s) => s.id || (impNewSq.get(s.key) || {}).on);
  const warns = [...it.warns], errs = [...it.cellErr];
  if (!p) {
    if (!it.sesso) return { kind: "error", msg: errs.find((e) => e.startsWith("Sesso")) || "Manca il sesso: serve per creare il giocatore" };
    return { kind: "new", sesso: it.sesso, livello: it.livello ?? null, lato: it.lato || "", adatta: !!it.adatta, telefono: it.telefono, nickname: it.nickname, note: it.note, sq: sqOk, warns, errs };
  }
  const patch = {}, prev = {}, ch = [];
  const set = (f, v, txt) => { patch[f] = v; prev[f] = p[f]; ch.push(txt); };
  if (typeof it.livello === "number") {
    const old = p.livello === null || p.livello === undefined || p.livello === "" ? null : Number(p.livello);
    if (old !== it.livello) set("livello", it.livello, old === null ? `livello ${impNum(it.livello)}` : `livello ${impNum(old)} → ${impNum(it.livello)}`);
  }
  if (it.lato !== undefined) { // la cella dice com'è: lato e «si adatta» (solo con DX o SX)
    const old = p.lato || "", oldAd = !!p.adatta && (old === "D" || old === "S");
    if (it.lato !== old || it.adatta !== oldAd) {
      patch.lato = it.lato; prev.lato = p.lato; patch.adatta = it.adatta; prev.adatta = p.adatta;
      ch.push(`lato ${old ? impSide(old, oldAd) + " → " : ""}${impSide(it.lato, it.adatta)}`);
    }
  }
  if (it.telefono && waNumber(p.telefono) !== waNumber(it.telefono)) set("telefono", it.telefono, p.telefono ? "tel. cambiato" : "tel. aggiunto");
  if (it.nickname && normText(it.nickname) !== normText(p.nickname)) set("nickname", it.nickname, p.nickname ? "soprannome cambiato" : "soprannome aggiunto");
  if (it.note) {
    const old = String(p.note || "").trim();
    if (!old) set("note", it.note, "nota aggiunta");
    else if (!normText(old).includes(normText(it.note))) set("note", `${old} · ${it.note}`, "nota aggiunta in coda");
  }
  if (it.sesso && it.sesso !== p.sesso) {
    if (state.matches.some((m) => (m.players || []).includes(p.id))) warns.push("Il sesso non cambia: è già in partite");
    else set("sesso", it.sesso, "sesso");
  }
  const sqAdd = sqOk.filter((s) => !s.id || !(state.squads[s.id].members || []).includes(p.id));
  sqAdd.forEach((s) => ch.push(`squadra ${s.name}`));
  return { kind: ch.length ? "update" : "same", p, patch, prev, changes: ch, sq: sqAdd, warns, errs, sesso: "sesso" in patch ? patch.sesso : p.sesso, livello: "livello" in patch ? patch.livello : p.livello, lato: "lato" in patch ? patch.lato : p.lato, adatta: "lato" in patch ? patch.adatta : p.adatta, how: it.target.how };
}

function impAvatar(nome, cognome, sesso) {
  const a = el("span", `pr-av imp-av sex-${sesso || "x"}`, ((nome || "").charAt(0) + (cognome || "").charAt(0)).toUpperCase() || "?");
  a.setAttribute("aria-hidden", "true");
  return a;
}
function impRowEl(it, ev) {
  const wrap = el("div", `imp-row prow k-${ev.kind}` + (it.on === false && (ev.kind === "new" || ev.kind === "update") ? " off" : ""));
  const inc = ev.kind === "new" || ev.kind === "update";
  const sexAv = ev.kind === "new" ? ev.sesso : ev.kind === "update" || ev.kind === "same" ? ev.sesso : it.sesso;
  const nm = ev.p ? `${ev.p.nome} ${ev.p.cognome}` : `${it.nome} ${it.cognome}`.trim() || "Riga senza nome";
  let head;
  if (inc) {
    head = el("label", "imp-chk");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = it.on !== false;
    cb.setAttribute("aria-label", `Importa ${nm}`);
    cb.addEventListener("change", () => { it.on = cb.checked; impRender(); });
    head.append(cb);
  } else head = el("span", "imp-chk imp-chk-none");
  const main = el("div", "pr-main");
  const top = el("div", "pr-top");
  top.append(el("span", "pcard-name", nm));
  const lat = ev.kind === "new" || ev.kind === "update" || ev.kind === "same" ? ev.lato : it.lato;
  const ad = ev.kind === "new" || ev.kind === "update" || ev.kind === "same" ? ev.adatta : it.adatta;
  const sb = lat ? sideBadge({ lato: lat, adatta: ad }) : null; // lo stesso badge dell'app (⇄ se si adatta)
  if (sb) top.append(sb);
  const lev = ev.kind === "new" ? ev.livello : ev.kind === "update" || ev.kind === "same" ? ev.livello : it.livello;
  if (ev.kind !== "error" && ev.kind !== "decide") top.append(el("span", "chip-level", fmtLevel(lev)));
  else if (typeof it.livello === "number") top.append(el("span", "chip-level", fmtLevel(it.livello)));
  if (ev.kind === "error" || ev.kind === "decide" || ev.warns && ev.warns.length || ev.errs && ev.errs.length) top.append(el("span", "imp-line", `riga ${it.line}`));
  main.append(top);
  const meta = [];
  const sx = ev.kind === "new" ? ev.sesso : ev.p ? ev.p.sesso : it.sesso;
  if (sx) meta.push(impSex(sx));
  const sqs = (ev.sq || it.sq || []).map((s) => s.name);
  if (sqs.length) meta.push(sqs.join(", "));
  if (meta.length) main.append(el("div", "pr-meta imp-meta", meta.join(" · ")));
  const note = (txt, cls, ic) => { const n = el("div", `imp-note ${cls}`); n.append(icon(ic), el("span", "", txt)); main.append(n); };
  if (ev.kind === "update") main.append(el("div", "imp-diff", ev.changes.join(" · ")));
  if (ev.kind === "new") main.append(el("div", "imp-diff imp-new", "Nuovo giocatore"));
  if (ev.kind === "same" && it.choice === undefined) main.append(el("div", "imp-diff imp-same", "Già come nel foglio"));
  if (ev.kind === "error") note(ev.msg, "err", "error");
  (ev.errs || []).forEach((m) => note(m, "err", "error"));
  (ev.warns || []).forEach((m) => note(m, "warn", "warning"));
  if (ev.kind === "update" && ev.how === "phone") note(`Stesso telefono di ${ev.p.nome} ${ev.p.cognome}`, "warn", "call");
  if (!it.err && it.target && it.target.how === "similar") {
    const c = it.target.p;
    const q = el("div", "imp-maybe", "");
    q.append(icon("help"), el("span", "", `Forse è ${c.nome} ${c.cognome}?`));
    main.append(q);
    const seg = el("div", "fd-seg imp-seg", "");
    seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", `Chi è ${it.nome} ${it.cognome}`);
    [["same", `È lui`], ["other", "È un altro"]].forEach(([v, lab]) => {
      const l = el("label", "fd-opt");
      const r = el("input"); r.type = "radio"; r.name = `imp-c${it.line}`; r.value = v; r.checked = it.choice === v;
      r.addEventListener("change", () => { it.choice = v; it.on = true; impRender(); });
      l.append(r, el("span", "", lab));
      seg.append(l);
    });
    main.append(seg);
    if (it.choice === "same") main.append(el("div", "imp-diff", ev.kind === "same" ? "Nessuna differenza da aggiornare" : `Aggiorna ${c.nome} ${c.cognome}`));
    else if (it.choice === "other") main.append(el("div", "imp-diff imp-new", ev.kind === "error" ? "Non importabile" : "Crea un nuovo giocatore"));
  }
  const av = impAvatar(ev.p ? ev.p.nome : it.nome, ev.p ? ev.p.cognome : it.cognome, sexAv || it.sesso);
  if (ev.kind === "error") { av.textContent = ""; av.append(icon("error")); av.classList.add("imp-av-err"); }
  wrap.append(head, av, main);
  return wrap;
}

const IMP_GROUPS = [["error", "Errori"], ["decide", "Da decidere"], ["new", "Nuovi"], ["update", "Da aggiornare"], ["same", "Uguali"]];
function impEvals() { return impRows.map((it) => ({ it, ev: impEval(it) })); }
function impRender() {
  const all = impEvals();
  // le righe da decidere già risolte contano come nuove/da aggiornare nei numeri, ma restano nel loro gruppo
  const unresolved = all.filter((x) => x.ev.kind === "decide");
  const kindOf = (x) => (x.it.target && x.it.target.how === "similar" && !x.it.err ? "decide" : x.ev.kind);
  const cnt = { new: 0, update: 0, same: 0, error: 0, decide: unresolved.length };
  all.forEach((x) => { if (x.ev.kind in cnt && x.ev.kind !== "decide") cnt[x.ev.kind]++; });
  const sum = $("imp-sum");
  const lab = { new: (n) => `${n} nuov${n === 1 ? "o" : "i"}`, update: (n) => `${n} da aggiornare`, same: (n) => `${n} ugual${n === 1 ? "e" : "i"}`, error: (n) => `${n} error${n === 1 ? "e" : "i"}`, decide: (n) => `${n} da decidere` };
  sum.replaceChildren(...["new", "update", "same", "error", "decide"].filter((k) => cnt[k]).map((k) => {
    const b = el("button", `pl-pill imp-p-${k}` + (impFilter === k ? " on" : ""), lab[k](cnt[k]));
    b.type = "button"; b.setAttribute("role", "switch"); b.setAttribute("aria-checked", String(impFilter === k));
    b.addEventListener("click", () => { impFilter = impFilter === k ? null : k; impRender(); });
    return b;
  }));
  const list = $("imp-list"), parts = [];
  IMP_GROUPS.forEach(([k, title]) => {
    if (impFilter && impFilter !== k) return;
    const xs = all.filter((x) => kindOf(x) === k);
    if (!xs.length) return;
    const sec = el("section", `imp-grp g-${k}`);
    const folded = k === "same" && !impOpenSame && impFilter !== "same" && !xs.some((x) => (x.ev.warns || []).length || (x.ev.errs || []).length); // chiuso, salvo avvisi da leggere
    const hd = el(k === "same" ? "button" : "h3", "imp-gh");
    if (k === "same") { hd.type = "button"; hd.setAttribute("aria-expanded", String(!folded)); hd.addEventListener("click", () => { impOpenSame = !impOpenSame; impRender(); }); }
    hd.append(el("span", "imp-gt", title), el("span", "imp-gn", String(xs.length)));
    if (k === "same") hd.append(icon(folded ? "expand_more" : "expand_less"));
    sec.append(hd);
    if (!folded) { const box = el("div", "pl-group imp-box"); xs.forEach((x) => box.append(impRowEl(x.it, x.ev))); sec.append(box); }
    parts.push(sec);
  });
  list.replaceChildren(...parts);
  // blocco «Squadre nuove»
  const nsq = $("imp-newsq"), sqs = [];
  impNewSq.forEach((s) => {
    const cnn = impRows.filter((it) => !it.err && it.sq.some((q) => q.key === s.key)).length;
    const l = el("label", "imp-sqrow");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = s.on;
    cb.addEventListener("change", () => { s.on = cb.checked; impRender(); });
    l.append(cb, el("span", "imp-sqtxt", `Crea la squadra «${s.name}» (${cnn} giocator${cnn === 1 ? "e" : "i"})`));
    sqs.push(l);
  });
  nsq.replaceChildren(...(sqs.length ? [Object.assign(el("div", "imp-sqhead"), { textContent: "Squadre nuove" }), el("div", "imp-sqbox")] : []));
  if (sqs.length) nsq.querySelector(".imp-sqbox").append(...sqs);
  // pulsante e nota in fondo
  const n = all.filter((x) => (x.ev.kind === "new" || x.ev.kind === "update") && x.it.on !== false).length;
  const go = $("imp-go");
  go.textContent = `Importa ${n} giocator${n === 1 ? "e" : "i"}`;
  go.disabled = !n || impBusy;
  const foot = $("imp-foot");
  foot.hidden = !unresolved.length;
  foot.textContent = unresolved.length ? `${unresolved.length} da decidere: restano fuori finché non scegli «È lui» o «È un altro».` : "";
}

function impStep(n) {
  $("imp-step1").hidden = n !== 1; $("imp-step2").hidden = n !== 2;
  $("imp-act1").hidden = n !== 1; $("imp-act2").hidden = n !== 2;
  $("import-dialog").classList.toggle("is-step2", n === 2);
  $("imp-body").scrollTop = 0;
}
function openImportDialog() {
  $("imp-text").value = ""; $("imp-err").hidden = true; $("imp-read").disabled = true;
  impRows = []; impNewSq = new Map(); impFilter = null; impOpenSame = false; impBusy = false;
  impStep(1);
  $("import-dialog").showModal();
  $("imp-text").focus();
}
$("imp-text").addEventListener("input", () => { $("imp-read").disabled = !$("imp-text").value.trim(); $("imp-err").hidden = true; });
$("imp-file-btn").addEventListener("click", () => $("imp-file").click());
$("imp-file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  const buf = await f.arrayBuffer();
  let txt;
  try { txt = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { txt = new TextDecoder("windows-1252").decode(buf); } // CSV di Excel senza UTF-8
  $("imp-text").value = txt.replace(/^﻿/, "");
  $("imp-text").dispatchEvent(new Event("input"));
});
$("imp-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if ($("imp-step1").hidden) return;
  const text = $("imp-text").value;
  if (!text.trim()) return;
  const r = impBuild(text);
  if (!r.rows.length) { const er = $("imp-err"); er.textContent = r.noHeader || r.ignored.length || text.trim() ? "Non ho trovato nessuna riga di giocatori sotto i titoli." : "Non c'è niente da leggere."; er.hidden = false; return; }
  impRows = r.rows; impFilter = null; impOpenSame = false;
  const info = [];
  if (r.noHeader) { const d = el("div", "imp-info warn"); d.append(icon("warning"), el("span", "", "Non ho trovato la riga dei titoli: leggo le colonne nell'ordine del modello (Nome, Cognome, Sesso, Livello, Lato, Telefono, Soprannome, Squadra, Note).")); info.push(d); }
  if (r.ignored.length) { const d = el("div", "imp-info"); d.append(icon("info"), el("span", "", `Colonne ignorate: ${r.ignored.join(", ")}`)); info.push(d); }
  $("imp-info").replaceChildren(...info);
  impStep(2);
  impRender();
});
$("imp-back").addEventListener("click", () => { if (!impBusy) impStep(1); });
$("import-dialog").addEventListener("cancel", (e) => { if (impBusy) e.preventDefault(); });

// CSV: «;» come separatore, BOM UTF-8 (Excel italiano), a capo \r\n
const impCell = (v) => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
function impCsv(rows) { return "﻿" + [IMP_TITLES, ...rows].map((r) => r.map(impCell).join(";")).join("\r\n") + "\r\n"; }
function impSave(name, text) {
  const u = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}
$("imp-model").addEventListener("click", () => impSave("giocatori-modello.csv", impCsv([
  ["Mario", "Rossi", "M", "3,5", "Destra adattabile", "3331234567", "Super Mario", "Flli Palomba", ""],
  ["Giulia", "Bianchi", "F", "2,5", "Sinistra", "3339876543", "", "", "Gioca solo di sera"],
  ["Paolo", "Verdi", "M", "4", "Entrambi", "", "", "Over 40", ""],
  ["Anna", "Neri", "F", "3", "Sinistra adattabile", "", "Annina", "", ""],
  ["Luca", "Gallo", "M", "2", "Destra", "", "", "", ""],
])));
function downloadPlayers() {
  const list = [...state.players.values()].sort(byName);
  const sq = squadList();
  impSave(`giocatori-${todayStr}.csv`, impCsv(list.map((p) => [
    p.nome, p.cognome, p.sesso, p.livello === null || p.livello === undefined || p.livello === "" ? "" : impNum(p.livello),
    impLatoTxt(p.lato, p.adatta), p.telefono || "", p.nickname || "",
    sq.filter((s) => s.members.includes(p.id)).map((s) => s.name).join(" / "), p.note || "",
  ])));
  toast(`Scaricati ${list.length} giocatori`, 2500);
}

// salvataggio a blocchi da 400, poi le squadre in una sola transazione; Annulla rimette tutto com'era
const impChunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const impPlayerUsed = (id) => [...state.matches, ...state.upcoming, ...state.past].some((m) => (m.players || []).includes(id)) || allTrainings().some((t) => (t.players || []).includes(id));
$("imp-go").addEventListener("click", async () => {
  if (impBusy) return;
  const todo = impEvals().filter((x) => (x.ev.kind === "new" || x.ev.kind === "update") && x.it.on !== false);
  if (!todo.length) return;
  impBusy = true; $("imp-go").disabled = true; $("imp-back").disabled = true;
  const total = todo.length;
  const ops = [], created = [], updated = [], sqAdds = new Map(), newSqs = [];
  const taken = new Set(takenColors().keys());
  const nextColor = () => { const c = SQUAD_COLORS.find((x) => !taken.has(x)) || SQUAD_COLORS[newSqs.length % SQUAD_COLORS.length]; taken.add(c); return c; };
  const sqIdFor = new Map();
  todo.forEach(({ it, ev }) => {
    let pid;
    if (ev.kind === "new") {
      it.ref = it.ref || doc(collection(db, "players")); // la stessa sigla se si riprova dopo un errore
      pid = it.ref.id;
      const data = { nome: it.nome, cognome: it.cognome, sesso: ev.sesso, livello: ev.livello, telefono: ev.telefono, nickname: ev.nickname, note: ev.note, lato: ev.lato,
        adatta: false, giorni: [], orari: {}, pranzo: [] };
      ops.push((b) => b.set(it.ref, { ...data, createdAt: serverTimestamp() }));
      created.push(pid);
    } else {
      pid = ev.p.id;
      const ref = doc(db, "players", pid), patch = ev.patch, prev = Object.fromEntries(Object.keys(patch).map((k) => [k, ev.prev[k] === undefined ? deleteField() : ev.prev[k]]));
      ops.push((b) => b.update(ref, patch));
      updated.push({ ref, prev });
    }
    ev.sq.forEach((s) => {
      if (s.id) { if (!sqAdds.has(s.id)) sqAdds.set(s.id, []); sqAdds.get(s.id).push(pid); }
      else {
        let n = sqIdFor.get(s.key);
        if (!n) { n = { id: `sq${Date.now().toString(36)}${newSqs.length}`, name: s.name, color: nextColor(), members: [] }; sqIdFor.set(s.key, n); newSqs.push(n); }
        n.members.push(pid);
      }
    });
  });
  const okAll = await run(async () => {
    let done = 0;
    for (const chunk of impChunks(ops, 400)) {
      const b = writeBatch(db);
      chunk.forEach((f) => f(b));
      await b.commit();
      done += chunk.length;
      $("imp-go").textContent = `Importazione… ${done}/${ops.length}`;
    }
  });
  if (!okAll) { impBusy = false; $("imp-back").disabled = false; impRender(); return; }
  if (newSqs.length || sqAdds.size) {
    const sqOk = await editSquads((teams) => {
      const x = { ...teams };
      newSqs.forEach((s) => { x[s.id] = { name: s.name, color: s.color, members: [...s.members], slots: [] }; });
      sqAdds.forEach((pids, id) => { if (!x[id]) return; x[id] = { ...x[id], members: [...new Set([...(x[id].members || []), ...pids])] }; });
      return x;
    });
    if (!sqOk) { impBusy = false; $("imp-back").disabled = false; impRender(); return; }
  }
  impBusy = false; $("imp-back").disabled = false;
  $("import-dialog").close();
  const nN = created.length, nU = updated.length;
  const txtN = `${nN} nuov${nN === 1 ? "o giocatore" : "i giocatori"}`, txtU = `${nU} aggiornat${nU === 1 ? "o" : "i"}`;
  const msg = nN && nU ? `Importati ${txtN}, ${txtU}` : nN ? `${nN === 1 ? "Importato" : "Importati"} ${txtN}` : `${nU === 1 ? "Aggiornato 1 giocatore" : `Aggiornati ${nU} giocatori`}`;
  undoToast(msg + (newSqs.length ? ` · ${newSqs.length} squadr${newSqs.length === 1 ? "a creata" : "e create"}` : ""), async () => {
    const used = created.filter(impPlayerUsed), gone = created.filter((id) => !used.includes(id));
    const bo = [];
    updated.forEach((u) => { bo.push((b) => b.update(u.ref, u.prev)); });
    gone.forEach((id) => bo.push((b) => b.delete(doc(db, "players", id))));
    for (const chunk of impChunks(bo, 400)) { const b = writeBatch(db); chunk.forEach((f) => f(b)); await b.commit(); }
    if (newSqs.length || sqAdds.size) {
      const goneSet = new Set(gone), drop = new Set(newSqs.map((s) => s.id));
      await editSquads((teams) => {
        const x = {};
        Object.entries(teams).forEach(([id, t]) => {
          if (drop.has(id)) return;
          x[id] = sqAdds.has(id) || goneSet.size ? { ...t, members: (t.members || []).filter((m) => !(sqAdds.get(id) || []).includes(m) && !goneSet.has(m)) } : t;
        });
        return x;
      });
    }
    return used.length ? `Ripristinato. ${used.length === 1 ? "1 nuovo giocatore non è stato eliminato perché è già in una partita" : `${used.length} nuovi giocatori non sono stati eliminati perché già in partite`}` : null;
  });
});
