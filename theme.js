/* ==================================================================
 *  Tema chiaro / scuro
 *  - Automatico: chiaro dall'alba al tramonto, scuro di notte (orari del
 *    sole calcolati per l'Italia centrale, senza chiedere la posizione).
 *  - Il pulsante sole/luna sceglie a mano il tema opposto; la scelta vale
 *    fino al prossimo cambio di luce (alba o tramonto), poi torna automatico.
 *  Caricato nel <head> prima della pagina, così non si vede il "lampo" chiaro.
 * ================================================================== */
(function () {
  const LAT = 42.5, LON = 12.5; // Italia centrale: tra nord e sud la differenza è di pochi minuti
  const KEY = "padel-theme-override"; // {theme: "light" | "dark", until: ms}
  const rad = Math.PI / 180;

  // Alba e tramonto (algoritmo NOAA semplificato) per il giorno di "d", in ms
  function sunTimes(d) {
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    const start = Date.UTC(y, m, day);
    const doy = Math.round((start - Date.UTC(y, 0, 0)) / 864e5);
    const g = (2 * Math.PI / 365) * (doy - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const cosHa = Math.cos(90.833 * rad) / (Math.cos(LAT * rad) * Math.cos(decl)) - Math.tan(LAT * rad) * Math.tan(decl);
    const ha = Math.acos(Math.max(-1, Math.min(1, cosHa))) / rad;
    return { rise: start + (720 - 4 * (LON + ha) - eq) * 60000, set: start + (720 - 4 * (LON - ha) - eq) * 60000 };
  }
  // Tema automatico adesso e prossimo cambio di luce
  function auto(now = Date.now()) {
    const today = sunTimes(new Date(now));
    if (now < today.rise) return { theme: "dark", next: today.rise, nextKind: "alba" };
    if (now < today.set) return { theme: "light", next: today.set, nextKind: "tramonto" };
    const tomorrow = sunTimes(new Date(now + 864e5));
    return { theme: "dark", next: tomorrow.rise, nextKind: "alba" };
  }
  function readOverride() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || "null");
      if (o && (o.theme === "light" || o.theme === "dark") && o.until > Date.now()) return o;
      localStorage.removeItem(KEY);
    } catch { /* memoria non disponibile: solo automatico */ }
    return null;
  }
  const at = (kind) => (kind === "alba" ? "all'alba" : "al tramonto");
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

  let timer = null;
  function apply() {
    const a = auto(), o = readOverride();
    const theme = o ? o.theme : a.theme;
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeMode = o ? "manual" : "auto";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#2c302f" : "#006a60";
    document.querySelectorAll("img.logo").forEach((img) => {
      img.src = theme === "dark" ? "logo/padel-plan-simbolo-verde-scuro.svg" : "logo/padel-plan-simbolo-verde.svg";
    });
    const btn = document.getElementById("theme-btn");
    if (btn) {
      const toDark = theme === "light";
      btn.querySelector(".material-symbols-outlined").textContent = toDark ? "dark_mode" : "light_mode";
      const label = toDark ? "Passa al tema scuro" : "Passa al tema chiaro";
      btn.setAttribute("aria-label", label);
      btn.title = `${label}\n` + (o
        ? `Scelto a mano fino ${at(a.nextKind)} delle ${hhmm(a.next)}, poi torna automatico`
        : `Automatico: ${theme === "light" ? "chiaro" : "scuro"} fino ${at(a.nextKind)} delle ${hhmm(a.next)}`);
      btn.classList.toggle("manual", !!o);
    }
    clearTimeout(timer);
    timer = setTimeout(apply, Math.min(a.next - Date.now() + 1000, 6 * 3600e3)); // al prossimo cambio di luce
  }
  function toggle() {
    const a = auto();
    const cur = document.documentElement.dataset.theme;
    const want = cur === "dark" ? "light" : "dark";
    try {
      if (want === a.theme) localStorage.removeItem(KEY); // tornare a quello automatico = niente scelta a mano
      else localStorage.setItem(KEY, JSON.stringify({ theme: want, until: a.next }));
    } catch { /* memoria non disponibile */ }
    document.documentElement.classList.add("theme-anim");
    apply();
    setTimeout(() => document.documentElement.classList.remove("theme-anim"), 400);
  }

  apply();
  document.addEventListener("DOMContentLoaded", () => {
    apply(); // logo e pulsante esistono solo ora
    document.getElementById("theme-btn")?.addEventListener("click", toggle);
  });
  // al ritorno sull'app (telefono in tasca, scheda in secondo piano) si ricontrolla l'ora
  document.addEventListener("visibilitychange", () => { if (!document.hidden) apply(); });
  window.padelTheme = { toggle, apply, sunTimes };

  // App aperta dall'icona sulla schermata Home (non dal browser): serve per la lineetta in basso dell'iPhone
  if (navigator.standalone || matchMedia("(display-mode: standalone)").matches) document.documentElement.classList.add("standalone");

  // Zoom disattivato: Safari su iPhone ignora "user-scalable=no", quindi si bloccano i gesti di pizzico
  ["gesturestart", "gesturechange"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
})();
