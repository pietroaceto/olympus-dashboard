# Olympus Planner (Firebase + Firestore)

Web app per organizzare le partite di padel di un centro sportivo.
HTML/CSS/JS puro, nessuna build.

## Funzioni

- Vista settimanale (lun–dom) con navigazione tra le settimane.
- Per ogni giorno: partite (con orario e tipo), elenco **Disponibili** e **Indisponibili**.
- Al PC la settimana è un **tabellone orario**: ogni partita sta all'altezza del suo orario (90 minuti), le ore senza partite si stringono, due partite alla stessa ora stanno affiancate. La scheda mostra solo orario, tipo, i quattro posti e piccole icone (nota, contattati, "chi ha vinto?").
- Il **pannello a destra** cambia con il contesto: "Da fare" (chi ha vinto, partite da completare da oggi in poi anche delle settimane successive, livelli da rivedere, da richiamare), la disponibilità di un giorno (nella vista espansa) oppure il dettaglio completo della partita selezionata. Nel tabellone, sotto il nome del giorno, "N liberi" e "N indisp." con la freccia aprono in cima alla colonna l'elenco dei disponibili e degli indisponibili (ci si trascina sopra un giocatore per cambiargli lo stato). Sotto resta l'elenco dei giocatori. Aprendo un giorno (clic sul suo nome) l'elenco toglie chi gioca già quel giorno e chi è indisponibile, e mette in cima i consigliati: chi ha dato disponibilità, chi gioca spesso quel giorno e chi di solito gioca ogni settimana ma questa ancora no.
- Al PC il pulsante del pannello in alto (accanto al sole/luna) **nasconde il pannello a destra**, così la settimana prende tutta la larghezza; riaprendo o ricaricando l'app il pannello torna aperto. Selezionando una partita il pannello si riapre, perché il dettaglio sta lì.
- Al PC, **doppio clic su una parte vuota di un giorno** nel tabellone: si apre subito "Nuova partita" per quel giorno.
- Tipi di partita: Maschile (4 uomini), Misto (2 uomini + 2 donne), Femminile (4 donne).
- Pannello giocatori a destra, con pulsante **+ Giocatore** in alto a destra (nome, cognome, sesso, livello, note, modificabili).
- Cliccando una partita, il pannello mostra solo i giocatori compatibili per sesso, orario e disponibilità.
- Drag & drop: dal pannello ai giorni e alle partite, tra giorni e tra partite. Trascinando sul pannello si toglie il giocatore.
- **Allenamenti di squadra**: si creano col pulsante del manubrio sul giorno (al PC), dal + in basso a destra che chiede "Partita" o "Allenamento" (telefono) o dalla vista del giorno. Due modi: **Dalla squadra** (si sceglie la squadra e si spunta chi si allena: nessuno è spuntato in partenza, in alto i più presenti; con la ricerca si aggiungono anche esterni) oppure **Da messaggio** (si incolla il messaggio di WhatsApp, l'app legge giorno, orario, squadra e giocatori e mostra cosa non ha riconosciuto). Nel planning l'allenamento è una scheda a sé con il colore della squadra, in ordine di orario tra le partite. Chi si allena quel giorno risulta **indisponibile** per le partite ma, come chi è già in partita, compare solo nella scheda dell'allenamento (i nomi su due colonne) e non negli Indisponibili, non viene proposto tra i compatibili e i consigliati, e se lo si mette comunque in partita compare un avviso. Gli allenamenti si contano a parte nelle statistiche del giocatore e non entrano nei conti delle partite.
- **Pulsanti della partita**: nell'intestazione, da sinistra, copia per WhatsApp, nota (gialla se c'è), elimina (con Annulla) e modifica orario e tipo. Al PC si vedono nel pannello della partita (clic sulla partita nella settimana) e nella vista del giorno; al telefono su ogni partita. "Togli le coppie" è sotto le coppie.
- **Partita da un messaggio**: in "Nuova partita" il pulsante "Da un messaggio" apre un riquadro dove incollare il messaggio (anche quello che l'app copia per WhatsApp, o uno scritto a mano: giorno e ora, poi un nome per riga). L'app legge giorno, ora, tipo e giocatori: se a quell'ora c'è già una partita (o una dello stesso giorno con almeno due di quei giocatori) la aggiorna, altrimenti la crea. Prima di salvare mostra chi entra, chi è già dentro, chi esce (toccandolo resta), chi non può entrare e i nomi non trovati; con "🆚" tra due coppie forma anche le coppie. Dopo un aggiornamento c'è "Annulla".
- **Filtri dei giocatori**: l'icona accanto a "Cerca giocatore" apre il pannello dei filtri: sesso (uomini/donne), lato (SX/DX, chi gioca da entrambi i lati compare in tutti e due), "non gioca da" 2+ o 4+ settimane (chi va richiamato), giorno, livello, squadre e l'ordine dell'elenco (nome, livello, partite giocate, ultima partita). Il numerino sull'icona dice quanti filtri sono attivi; "Togli i filtri" li azzera.
- **Squadre**: nella scheda Giocatori, nel pannello dei filtri ("+ Squadra"): nome, colore e componenti. Toccando una squadra l'elenco mostra solo i suoi componenti (e compare la matita per modificarla). Un giocatore può stare in più squadre; si possono spuntare anche dal suo profilo.
- **Allenamenti fissi**: nella finestra della squadra si scrivono i giorni e gli orari in cui si allena (es. martedì 19:30–21:00). Da oggi in poi, ogni settimana, nel planning compare lo slot tratteggiato della squadra, vuoto: non viene salvato e non rende indisponibile nessuno finché non ci si aggiunge qualcuno (clic sullo slot, con squadra e orario già scelti, o trascinandoci un giocatore). Nella finestra dell'allenamento "Come l'ultima volta" spunta chi c'era all'allenamento precedente della squadra (nessuno è spuntato se non lo si tocca); "Salta questa settimana" nasconde lo slot solo per quel giorno. Un messaggio incollato con giorno e ora di un orario fisso va in quello slot, e se l'allenamento c'è già i giocatori si aggiungono a quelli presenti.
- Tema chiaro o scuro come il sistema del telefono o del computer (`theme.js`), e cambia insieme a lui. Il pulsante sole/luna in alto sceglie a mano l'altro tema finché il sistema non cambia tema; la scelta resta sul dispositivo.

## Configurazione

1. Apri `firebase-config.js` e incolla la tua `firebaseConfig` (la stessa che avevi in `app.js`).
2. Console Firebase > Firestore > **Regole**: incolla `firestore.rules`, metti le email reali dei tuoi utenti e **Pubblica**. Le collezioni sono cambiate (`players`, `matches`, `availability`), quindi le vecchie regole non bastano.

## Avvio in locale

    cd olympus-dashboard
    python3 -m http.server 8000

poi apri http://localhost:8000

## Pubblicazione (opzionale)

    npm install -g firebase-tools
    firebase login
    firebase init hosting     # cartella pubblica: . (punto)
    firebase deploy

## Struttura dati

- `players`: nome, cognome, sesso (M/F), livello (0–7), lato (D destra, S sinistra, X indifferente, vuoto = non indicato), adatta (true se si adatta anche all'altro lato), compagni (id dei compagni preferiti, sempre reciproci: si scrivono su tutti e due i giocatori), telefono (per WhatsApp), nickname (facoltativo: nei messaggi WhatsApp si usa al posto del nome), giorni (giorni abituali, 0 = lun … 5 = sab), orari (fascia abituale per giorno: {"0": {from, to}}; vuoti = tutto il giorno), note. La disponibilità segnata per una data precisa ha la precedenza su quella abituale
- `matches`: date (YYYY-MM-DD), time (HH:MM), type (M/X/F), players (array di id), contacted (array di id), teams (coppia di ogni giocatore: {id: "A" | "B"}; vuoto finché lo staff non sceglie "Dividi in coppie"), votes (pollice della coppia: {A: 1 | -1, B: …}), sets (punteggio facoltativo: [{a, b}] game della coppia A e B per set), winner ("A" | "B": chi ha vinto, anche senza punteggio; con il solo vincitore il livello conta come una vittoria di circa 12 game a 8, con peso dimezzato), rating (voto di equilibrio 1–5), applied (contributo già conteggiato nelle statistiche, per poterlo togliere se il risultato cambia), ratedPlayers (giocatori al momento del voto), nota (nota per lo staff, mai nel messaggio WhatsApp), notaBy (uid di chi l'ha scritta), notaAt (ms). Chi l'ha già letta è ricordato nel browser (`padel-note-seen-v1`); un @Nome nella nota manda una notifica di tipo "match" (matchId, date, time)
- Allenamenti: stanno anch'essi in `matches`, con `kind: "training"`, date, time, end (facoltativa), squadId, slotId (se nato da un orario fisso), players. L'app li separa dalle partite appena arrivano, quindi non contano mai come partite (posti, da completare, statistiche, coppie)
- `notes/teams`: squadre degli allenamenti (teams: id → {name, color, members = id dei giocatori, slots = orari fissi [{id, dow 0 = lunedì, time, end}], skip = ["data|idSlot"] settimane saltate}); gli allenamenti nati da un orario fisso hanno anche `slotId`
- `notes/todo`: lista "Cose da fare" condivisa (items: id, text, done, assignees = uid dei collaboratori assegnati)
- `notes/collaborators`: collaboratori che usano il planner (people: uid → email, name, phone, color). Chi accede viene aggiunto da solo; il nome si usa nei tag @Nome, il colore per etichette e avatar
- `notes/notifications`: notifiche per utente (inbox: uid → ultime 50 notifiche con kind note/todo, from, text, todoId, at, read)
- `notes/history`: storico riassunto dei giocatori per le partite già tolte dalla Pulizia (`players`: {id: {n partite, t per tipo, d per giorno 0 = lun, s per fascia m/p/e/n, hm per orario di inizio "19:30", dt per giorno e orario "1|19:30", mates compagni di coppia, w/l vittorie e sconfitte in coppia, first, last}}) e `snooze` (id → data fino a cui non compare in Da richiamare). `training`: allenamenti già tolti dalla Pulizia ({id: {n, first, last, teams: {idSquadra: n}}}). Le statistiche nel profilo, i Consigliati e Da richiamare uniscono questo storico alle partite complete ancora presenti. La Pulizia riassume le partite qui e le cancella nella stessa transazione.
- `notes/pairs`: statistiche dai voti e dai risultati, che restano anche dopo la Pulizia. `pairs`: affinità tra due giocatori qualsiasi (somma e numero dei voti). `partners`: due giocatori in coppia insieme (partite, voti, vittorie, pollici su e giù). `matchups`: due coppie una contro l'altra (partite, voti, vittorie di ciascuna). `levels`: indizi dai risultati per rivedere il livello di ogni giocatore ({lv: livello a cui si riferiscono, n: partite, w: peso, s: scarto pesato, up: partite sopra il previsto, skip: proposta ignorata a n partite}). Dal livello medio delle due coppie si ricava la quota di game attesa; lo scarto rispetto al punteggio reale va metà a ciascun compagno. Dopo 5 partite con risultato l'app propone mezzo punto in più o in meno in "Livelli da rivedere"; il livello cambia solo se lo staff sceglie Applica.
- `availability`: id `data_idGiocatore`, con date, playerId, status (available/unavailable), from, to
- Pulizia: il pulsante "🧹 Pulizia" elimina partite e disponibilità più vecchie di 30 giorni, dopo conferma e con download di un backup JSON. Giocatori e note non vengono toccati.
- `notes`: un solo documento `general` con le note generali in fondo alla pagina (salvataggio automatico)

## Regole

- Una partita dura 90 minuti: un giocatore non può stare in due partite sovrapposte.
- Trascinare tra giorni diversi sposta il giocatore; dal pannello è una copia.
- Da telefono la barra sotto ha **Oggi** (la settimana; toccandolo di nuovo torna a oggi), **Aperte**, Giocatori, Note e Da fare. Aperte mostra in un'unica pagina, giorno per giorno, le partite da oggi in poi (anche delle settimane successive) che non hanno ancora 4 giocatori, con le stesse schede della vista del giorno: si completano da lì. Sotto ogni giorno ci sono disponibili e indisponibili, aperti solo se c'è qualcuno.
- Il drag & drop non funziona sui browser touch: da telefono clicca un giocatore dentro un giorno per cambiarne lo stato.
- Le regole Firestore devono includere `players`, `matches`, `availability` e `notes`, e la tua email nell'elenco: altrimenti i salvataggi falliscono con "permesso negato".
