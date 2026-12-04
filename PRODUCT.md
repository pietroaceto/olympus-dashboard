# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Lo staff di **un solo centro sportivo di padel**: il titolare e pochi collaboratori. È uno strumento interno: i giocatori non accedono all'app, ricevono solo i messaggi WhatsApp.

Il lavoro principale è comporre le partite della settimana: sapere chi è disponibile e quando, mettere insieme quattro giocatori compatibili per sesso, livello e orario, contattarli e tenere traccia di chi ha risposto.

L'uso prevalente è **al PC**, alla scrivania, per pianificare la settimana. Il telefono (PWA installata) serve per ritocchi veloci quando si è lontani dalla scrivania.

## Product Purpose

Sostituire fogli, chat e memoria con un'unica vista settimanale condivisa delle partite e delle disponibilità, così che lo staff riempia i campi con partite equilibrate in meno tempo e senza errori (sovrapposizioni, giocatori incompatibili, persone dimenticate).

Successo: la settimana si compone in fretta, ogni partita ha quattro giocatori adatti e contattati, e i collaboratori sanno chi deve fare cosa.

## Positioning

È costruito sul modo in cui questo centro organizza davvero le partite: tipi Maschile / Misto / Femminile, livelli 0–7, disponibilità abituali per giorno e fascia oraria con eccezioni per data, contatto diretto via WhatsApp con messaggio già scritto, e voti di equilibrio dopo la partita che alimentano un'affinità tra coppie di giocatori. Non è un sistema di prenotazione campi né un'app per i giocatori.

## Operating Context

- Pianificazione settimanale (lun–sab: la domenica non c'è), con navigazione tra le settimane e vista espansa del singolo giorno.
- Al PC: drag & drop dal pannello giocatori ai giorni e alle partite, tra giorni e tra partite.
- Al telefono: barra di navigazione in basso, striscia dei giorni, fogli dal basso che si chiudono trascinandoli giù; il drag & drop è sostituito da tocco e liste di scelta.
- Contatto giocatori: link WhatsApp (web, desktop o app, a scelta dell'utente) con invito precompilato; si segna chi è stato contattato.
- Coordinamento interno: note generali condivise, lista "Cose da fare" con assegnazioni tramite @Nome, notifiche per utente.
- Manutenzione: Pulizia periodica dei dati più vecchi di 30 giorni, con backup JSON scaricato prima.

## Capabilities and Constraints

- **WhatsApp è il canale di contatto con i giocatori** (vincolo confermato): il lavoro futuro non lo sostituisce con altri canali.
- Una partita dura 90 minuti; un giocatore non può stare in due partite sovrapposte.
- Tipi di partita: Maschile (4 uomini), Misto (2 uomini + 2 donne), Femminile (4 donne).
- Selezionando una partita, il pannello mostra solo i giocatori compatibili per sesso, orario e disponibilità.
- La disponibilità per una data precisa ha la precedenza su quella abituale.
- Accesso con email e password (Firebase Auth); l'accesso ai dati è limitato dalle regole Firestore a un elenco di email.
- Stato attuale, non vincolato: HTML/CSS/JS puro senza build, Firebase Hosting + Firestore, interfaccia solo in italiano. Possono cambiare se serve.

Terminologia in uso: Partita, Giocatore, Disponibili / Indisponibili, Contattati, Livello, Collaboratori, Note generali, Cose da fare, Pulizia, Voto di equilibrio.

## Brand Commitments

Nome attuale "Olympus Planner" (prima "Padel Planner"), con logo e simbolo in `logo/` e icone in `icons/`. Non sono stati indicati come vincolanti: si possono rivedere.

## Evidence on Hand

- Logo e varianti: `logo/*.svg`; icone PWA: `icons/`.
- Nessun dato reale di giocatori nel repository (vive in Firestore). Il lavoro futuro non deve inventare nomi, statistiche o testimonianze presentandoli come reali.

## Product Principles

1. **La settimana a colpo d'occhio.** Chi pianifica deve vedere subito quali partite sono complete, quali mancano di giocatori e chi è libero.
2. **Il PC è la postazione principale.** Densità e rapidità alla scrivania vengono prima; il telefono deve restare comodo per i ritocchi, senza dettare il layout desktop.
3. **Prevenire gli errori, non solo segnalarli.** Compatibilità, sovrapposizioni e disponibilità filtrano le scelte prima che si sbagli.
4. **Dalla scelta al messaggio in un gesto.** Contattare un giocatore su WhatsApp deve essere immediato e lasciare traccia.
5. **Strumento di squadra.** Note, assegnazioni e notifiche tengono allineati pochi collaboratori senza altri strumenti.
