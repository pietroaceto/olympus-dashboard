/* ==================================================================
 *  Tema chiaro / scuro
 *  - Automatico: segue l'impostazione del sistema (telefono o computer),
 *    anche quando il sistema cambia da solo tra chiaro e scuro.
 *  - Il pulsante sole/luna sceglie a mano il tema opposto; la scelta vale
 *    finché il sistema non cambia tema, poi torna automatico.
 *  Caricato nel <head> prima della pagina, così non si vede il "lampo" chiaro.
 * ================================================================== */
(function () {
  const KEY = "padel-theme-override"; // {theme: "light" | "dark", sys: tema del sistema quando è stata fatta la scelta}
  const mq = matchMedia("(prefers-color-scheme: dark)");
  const system = () => (mq.matches ? "dark" : "light");

  function readOverride() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || "null");
      // valida solo se il sistema è ancora sul tema di quando è stata fatta (le vecchie scelte "fino all'alba" decadono)
      if (o && (o.theme === "light" || o.theme === "dark") && o.sys === system()) return o;
      localStorage.removeItem(KEY);
    } catch { /* memoria non disponibile: solo automatico */ }
    return null;
  }

  function apply() {
    const o = readOverride();
    const theme = o ? o.theme : system();
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeMode = o ? "manual" : "auto";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#2c302f" : "#006a60";
    document.querySelectorAll("img.logo").forEach((img) => {
      img.src = theme === "dark" ? "logo/olympus-simbolo-verde-scuro.svg" : "logo/olympus-simbolo-verde.svg";
    });
    const btn = document.getElementById("theme-btn");
    if (btn) {
      const toDark = theme === "light";
      btn.querySelector(".material-symbols-outlined").textContent = toDark ? "dark_mode" : "light_mode";
      const label = toDark ? "Passa al tema scuro" : "Passa al tema chiaro";
      btn.setAttribute("aria-label", label);
      btn.title = `${label}\n` + (o
        ? "Scelto a mano: torna automatico quando il sistema cambia tema"
        : `Automatico: ${theme === "light" ? "chiaro" : "scuro"} come il sistema`);
      btn.classList.toggle("manual", !!o);
    }
  }
  function toggle() {
    const cur = document.documentElement.dataset.theme;
    const want = cur === "dark" ? "light" : "dark";
    try {
      if (want === system()) localStorage.removeItem(KEY); // tornare a quello del sistema = niente scelta a mano
      else localStorage.setItem(KEY, JSON.stringify({ theme: want, sys: system() }));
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
  // il sistema cambia tema (a mano o da solo, es. scuro la sera): si segue subito
  mq.addEventListener("change", apply);
  // al ritorno sull'app (telefono in tasca, scheda in secondo piano) si ricontrolla
  document.addEventListener("visibilitychange", () => { if (!document.hidden) apply(); });
  window.padelTheme = { toggle, apply };

  // App aperta dall'icona sulla schermata Home (non dal browser): serve per la lineetta in basso dell'iPhone
  if (navigator.standalone || matchMedia("(display-mode: standalone)").matches) document.documentElement.classList.add("standalone");

  // Zoom disattivato: Safari su iPhone ignora "user-scalable=no", quindi si bloccano i gesti di pizzico
  ["gesturestart", "gesturechange"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
})();
