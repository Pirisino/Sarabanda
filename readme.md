# 🎵 Sarabanda — Party Game Edition

Un gioco musicale da salotto ispirato a *Sarabanda*, progettato per serate tra amici (Capodanno, feste, cene). Pensato per essere **altamente rigiocabile**, rapido da preparare e gestibile da un singolo DJ con un setup **Dual-Screen** (laptop di regia + TV per il pubblico).

## 📌 Introduzione al gioco

Le squadre si sfidano in **5 manche a difficoltà e ritmo variabili**, alternando fasi di velocità fisica (prenotazione tramite pupazzi ad aria) a fasi tattiche e di memoria musicale.

* **Giocatori:** consigliato a squadre (2–4 squadre da 2–4 persone); giocabile anche in singolo (fino a 6 giocatori).
* **Durata media:** 50–55 minuti.
* **Ruoli:** 1 DJ/Conduttore (gestisce audio, punteggi e timer); opzionale 1 giudice per le strofe cantate.
* **Occorrente:**
  * 2 o 4 pupazzi ad aria (buzzer fisici) posizionati in una "zona neutra" sul tavolo.
  * 1 foglietto/lavagnetta e 1 pennarello per squadra (per la manche *Hit Parade*).
  * 1 laptop collegato a una TV in modalità **Schermo esteso** + cassa audio (o audio TV).

---

## 🎲 Regole e manche

### Regole generali
* **Prenotazione:** suona il pupazzo per fermare il brano e rispondere.
* **Falsa partenza / Errore:** chi prenota prima del "via" o sbaglia risposta resta bloccato fino al brano successivo.
* **Classifica ufficiale:** per *Hit Parade* vale una sola fonte, la Top 100 annuale di *Hit Parade Italia*: il DJ lo dichiara prima di iniziare. L'anno da indovinare è quello della classifica.

### Modalità
* **Completa:** le cinque manche qui sotto, più lo spareggio.
* **Semplice:** solo *Indovina la Canzone*: 30 brani, `+1` titolo e `+1` artista, più lo spareggio. Il DJ può chiudere quando vuole. Si può limitare a epoche e temi scelti (es. *Anni '80* e *Rock*); con pochi brani a tema la partita è più corta.

### Scaletta delle manche (partita completa)

| # | Manche | Energia | Meccanica | Punteggio | Durata |
| :-: | :--- | :--- | :--- | :--- | :-: |
| **1** | **Indovina la Canzone** | Alta (pupazzi) | Indovina titolo e artista (10 brani, 1 per genere). | `+1` titolo / `+1` artista | ~10 min |
| **2** | **Strofa cieca** | Alta (pupazzi/canto) | Il DJ ferma il brano dove vuole: canta la strofa successiva (6 brani). | `+2` | ~10 min |
| **3** | **Hit Parade** | Media (foglio) | Coppia A/B dello stesso anno: risposta simultanea scritta (30 s) per indovinare **anno** e **vincitore in classifica** (4–5 sfide). | Vedi tabella sotto | ~10 min |
| **4** | **Asta musicale** | Alta (strategia) | Con due soli indizi, genere e anno, le squadre offrono i secondi di ascolto che gli bastano: gioca chi ne chiede meno (6 brani). | `+3` a chi vince l'asta e indovina / `+1` a chi ruba | ~10 min |
| **5** | **Finale: Il 7x30** | Massima (tempo) | Una squadra alla volta, dall'ultima in classifica: 7 canzoni in 30 s. Chi non sa passa, e la canzone non torna. | `+1` a brano, automatico | ~5 min |
| **—** | **Spareggio** | Secco | Duello in caso di parità: 3 brani per titolo/artista. | Chi arriva a 2 vince | ~2 min |

#### Dettaglio punteggi — *Hit Parade*
La rivelazione avviene in tre tempi: le canzoni, la classifica, l'anno. Le canzoni si possono rivelare anche prima dei 30 secondi.

| Obiettivo | Punti | Note |
| :--- | :-: | :--- |
| Vincitore in classifica (A o B) | `+1` | Assegnato a tutte le squadre che indovinano. |
| Anno più vicino | `+1` | In caso di parità di distanza, `+1` a entrambe le squadre. |
| Anno esatto | `+2` | Sostituisce il punto dell'anno più vicino. |
| Bonus *En Plein* | `+1` | Extra se si indovinano **sia** vincitore **sia** anno esatto (max 4 pt a sfida). |

---

## 🎼 Categorie e generi (10 sezioni)

L'archivio include **289 brani** a zero duplicati distribuiti su 10 categorie. Per evitare sovrapposizioni, si usano i decenni per il pop/soul/synth-pop e `rock_classic` / `dance_party` quando lo stile prevale sull'epoca.

| # | Categoria | ID JSON | Target archivio | Ruolo nel gioco |
| :-: | :--- | :--- | :-: | :--- |
| **1** | **Italiano & Cantautori** | `italiano_cult` | 20–25 brani | Essenziale per *Strofa cieca* e singalong. |
| **2** | **Anni '60 & '70** | `anni_60_70` | 15–20 brani | Soul, beat, disco e classici trasversali. |
| **3** | **Anni '80** | `anni_80` | 20–25 brani | Synth-pop, icone MTV e ritornelli istantanei. |
| **4** | **Anni '90 & 2000** | `anni_90_00` | 20–25 brani | Nostalgia ad alta energia per *Indovina la Canzone* e *7x30*. |
| **5** | **Moderni & Radio** | `moderni` | 15–20 brani | Hit e tormentoni degli ultimi anni. |
| **6** | **Cinema, TV & Sigle** | `cinema_tv` | 15–20 brani | Colonne sonore, cult e sigle animate. |
| **7** | **Rock & Classici** | `rock_classic` | 15–20 brani | Riff istantanei, ideali per la raffica finale. |
| **8** | **Classica & Strumentale** | `classica` | 10–15 brani | Ottima per spiazzare gli avversari nell'*Asta musicale*. |
| **9** | **Dance & Party** | `dance_party` | 15–20 brani | Tiene alto il ritmo della serata. |
| **10** | **Country, Folk & Jolly** | `country_folk` | 10–15 brani | Categoria "trabocchetto" per mettere in difficoltà. |

---

## 🏗️ Struttura e architettura

Il sistema è **100% locale e privo di backend complesso** (nessuna API key o OAuth; internet non serve durante la partita).

### Flusso dei dati
```text
[data/songs.json] ──────┬──▶ [scripts/generate_match.py] ──▶ [matches/match_AAAAMMGG.json] ──▶ [web/dj.html]
[data/history.json] ◀──▶┘                              └──▶ [matches/match_AAAAMMGG_backup.md]     │ (BroadcastChannel)
                                                                                                   ▼
[scripts/apply_cues.py] ◀── [data/cues_patch.json] ◀── esportazione dalla console            [web/tv.html]
(aggiorna songs.json)
```

### Struttura delle cartelle
```text
sarabanda/
├── README.md
├── data/                         # Archivio master persistente (Schema v1.1)
│   ├── audio/<genere>/*.mp3      # File MP3 locali, fuori da git (solo uso privato)
│   ├── assets/*.mp3              # Effetti sonori, fuori da git
│   ├── songs.json                # Database brani + dizionario generi (single source of truth)
│   ├── cues_patch.json           # Calibrazioni esportate dalla console
│   └── history.json              # Storico chiavi song_id#cue_id già usate (auto-aggiornato)
├── matches/                      # Partite generate
│   ├── match_YYYYMMDD.json       # File importato dalla console DJ
│   ├── match_YYYYMMDD_urls.txt   # Lista URL Spotify per copia-incolla in playlist
│   └── match_YYYYMMDD_backup.md  # Piano B stampabile
├── scripts/
│   ├── common.py                 # Funzioni condivise
│   ├── validate_data.py          # Controllo dell'archivio
│   ├── apply_cues.py             # Applica cues_patch.json senza sovrascrivere cue calibrate
│   ├── measure_silence.py        # Misura il silenzio iniziale dei brani nuovi (serve ffmpeg)
│   ├── generate_match.py         # Generatore randomico senza duplicati
│   └── serve.py                  # Server locale, crea anche le partite su richiesta della console
├── tests/                        # Test Python e JavaScript
└── web/                          # App web Dual-Screen (HTML/CSS/JS vanilla)
    ├── dj.html                   # Console di regia (privata)
    ├── tv.html                   # Schermo pubblico (fullscreen, zero spoiler)
    ├── manuale.html              # Manuale per il DJ, si apre anche con doppio clic
    ├── css/
    │   ├── common.css            # Variabili, font, reset
    │   ├── dj.css
    │   ├── manuale.css
    │   ├── lobby.css             # Prima pagina della TV
    │   └── tv.css
    ├── js/
    │   ├── state.js              # Regole di gioco, punteggi, reveal
    │   ├── sync.js               # Collegamento DJ–TV e salvataggio
    │   ├── audio.js              # Player HTML5 ibrido con fallback
    │   ├── sfx.js                # Effetti sonori: file, volumi e segnale di fine tempo
    │   ├── dom.js                # Funzioni di supporto per le pagine
    │   ├── dj.js
    │   ├── lobby.js              # Prima pagina della TV
    │   └── tv.js
    └── assets/                   # Font, icone, logo
```

---

## 📄 Schema dati (v1.1 — Audio ibrido e Cue multiple)

### `data/songs.json`
L'oggetto radice contiene `schema_version`, il dizionario `genres` (etichette e colori UI condivisi da script e app web), il dizionario `themes` (filtri della partita semplice) e l'array `songs`.

Ogni brano supporta:
* **Sorgenti audio ibride (`sources`):** priorità `local_file` (player HTML5 integrato) → `spotify_uri` → `youtube_url` → `spotify_url`.
* **Cue multiple (`cues[]`):** lista di punti di partenza e pausa in secondi (`float`), distinti per manche (`rounds`) e difficoltà (`1..3`). Se `cues` è vuoto (`[]`), lo script genera una cue virtuale da `0.0`.
* **Strofa cieca dentro la cue (`blind_verse`):** permette di avere più tagli di *Strofa cieca* sulla stessa canzone.
* **Flag `calibrated`:** booleano (`true`/`false`) per distinguere i timestamp verificati manualmente dalle stime iniziali.
* **Silenzio iniziale (`lead_silence`):** secondi da saltare all'inizio del file. Vale per tutte le cue non calibrate; lo scrive `measure_silence.py`.

```json
{
  "schema_version": "1.1",
  "chart_source": "Hit Parade Italia, Top 100 annuale dei singoli",
  "genres": {
    "italiano_cult": { "label": "Italiano & Cantautori", "color": "#10B981" }
  },
  "songs": [
    {
      "id": "883_hanno_ucciso_luomo_ragno",
      "title": "Hanno ucciso l'Uomo Ragno",
      "artist": "883",
      "genre": "italiano_cult",
      "year": 1992,
      "chart": { "year": 1992, "position": 11 },
      "tags": ["anni_90", "singalong"],
      "difficulty": 1,
      "fast_intro": true,
      "lead_silence": 2.3,
      "sources": {
        "local_file": "audio/italiano_cult/883_hanno_ucciso_luomo_ragno.mp3",
        "spotify_uri": "spotify:track:...",
        "spotify_url": "https://open.spotify.com/track/...",
        "youtube_url": "https://www.youtube.com/watch?v=..."
      },
      "cues": [
        {
          "id": "intro",
          "label": "Intro (riff veloce)",
          "rounds": ["warmup", "7x30", "tiebreak"],
          "difficulty": 1,
          "start_at": 0.0,
          "pause_at": null,
          "blind_verse": null,
          "note": "",
          "calibrated": true
        },
        {
          "id": "chorus_1_blind",
          "label": "Ritornello — Strofa cieca",
          "rounds": ["blind_verse"],
          "difficulty": 1,
          "start_at": 28.0,
          "pause_at": 38.5,
          "blind_verse": {
            "stop_after": "Hanno ucciso l'Uomo Ragno...",
            "next_lyric": "...chi sia stato non si sa, forse quelli della mala..."
          },
          "note": "Fermare su 'Ragno'.",
          "calibrated": false
        }
      ],
      "active": true
    }
  ]
}
```

### Temi della partita semplice
Ogni voce di `themes` è un filtro nella finestra **Crea nuova partita**. Un brano appartiene al tema se corrisponde ad almeno un criterio tra `years`, `genres` e `tags`:
```json
"themes": {
  "anni_80": { "label": "Anni '80", "group": "Epoche", "years": [1980, 1989] },
  "rock":    { "label": "Rock", "group": "Generi e temi", "genres": ["rock_classic"], "tags": ["rock", "hard_rock"] }
}
```
Nello stesso gruppo basta un tema tra quelli scelti; tra gruppi diversi devono valere tutti: *Anni '80* + *Anni '90* + *Rock* dà il rock di quei due decenni. Servono almeno 8 brani.

### Classifica per *Hit Parade*
Le sfide non sono scritte a mano: il generatore abbina due brani presenti nella classifica dello **stesso anno**, al massimo una sfida per anno.

* **Fonte unica:** [Hit Parade Italia](https://www.hitparadeitalia.it), Top 100 annuale dei singoli. È dichiarata una volta sola in `chart_source`.
* **Campo `chart` di ogni brano:** `{ "year": 1983, "position": 7 }`, oppure `null` se il brano non è mai entrato nella Top 100 annuale.
* **L'anno da indovinare è quello della classifica**, che può differire dall'uscita del brano (`year`): *I Will Survive* è del 1978, ma in Italia è in classifica nel 1979.
* Per aggiungere un brano, cerca titolo e artista nella pagina dell'anno sul sito e riporta la posizione.

---

## ⚙️ Preparazione e serata

Per chi conduce la serata c'è una guida semplice: `web/manuale.html`.

Comandi per **Windows (PowerShell)**, dalla cartella del progetto. Servono Python 3.11+ e Chrome; nessun pacchetto da installare.

### 1. Controllo archivio (`scripts/validate_data.py`)
```powershell
python scripts/validate_data.py
```
Segnala errori (id doppi, tempi incoerenti) e avvisi (MP3 mancanti, poche coppie per *Hit Parade*, cue da calibrare).

### 2. Generazione partita (`scripts/generate_match.py`)
Il modo più semplice è il pulsante **Crea nuova partita** della console: usa la data di oggi, non sostituisce mai una partita esistente (aggiunge `_2`, `_3`…) e la carica subito. Per scegliere data o seme:
```powershell
python scripts/generate_match.py --date 20261231
```
Crea in `matches/` il file della partita, il piano B e, se ci sono link Spotify reali, la lista degli URL.

| Opzione | Effetto |
| :--- | :--- |
| `--mode simple` | Partita semplice: solo *Indovina la Canzone*, 30 brani (3 per genere) più lo spareggio. Senza opzione, partita completa. |
| `--themes anni_80,rock` | Solo con `--mode simple`: usa i brani di questi temi, scritti come in `songs.json`. |
| `--force` | Sostituisce la partita con la stessa data. Senza `--seed`, estrae brani diversi. |
| `--seed N` | Rigenera la stessa estrazione, a parità di archivio e storico. Il seme è stampato alla fine di ogni generazione. |
| `--dry-run` | Prova senza scrivere file. |
| `--reset-history` | Azzera lo storico dei brani usati ed esce. |

* **Zero duplicati** nella stessa partita (`song_id` univoco).
* **Storico intelligente (`history.json`):** traccia le chiavi `song_id#cue_id` e preferisce brani mai usati, poi cue diverse, poi quelle meno recenti.
* **Filtro *Strofa cieca*:** tutti i brani cantati, cioè senza il tag `strumentale`. Se un brano ha un taglio salvato (`blind_verse` e `pause_at`), la console lo mostra come suggerimento.
* **Filtro *Hit Parade*:** solo brani con `chart` compilato, abbinati nello stesso anno di classifica. Un `chart` incompleto blocca la generazione.
* **Serie del *7x30*:** 6 da 7 brani ad attacco rapido, una per squadra, bilanciate per difficoltà.
* **77 brani per partita completa:** con l'archivio attuale le prime tre partite sono quasi tutte nuove.

Dopo aver aggiunto brani a `songs.json`, misura il silenzio iniziale dei nuovi file. Conta molto nell'*Asta musicale* e nel *7x30*, dove si gioca sui secondi:
```powershell
python scripts/measure_silence.py
```

### 3. Avvio
```powershell
python scripts/serve.py
```
Lascia aperta la finestra per tutta la serata. Poi, in Chrome:
* **DJ:** `http://localhost:8000/web/dj.html`
* **TV:** pulsante **Apri TV** nella console (arancione finché la TV non è collegata), sposta la finestra sulla TV e premi `F11`

Le due finestre devono usare lo stesso browser, lo stesso profilo e lo stesso indirizzo: `localhost` e `127.0.0.1` non si sincronizzano tra loro.

### 4. Calibrazione dei tagli (facoltativa)
In *Strofa cieca* il DJ ferma il brano a mano: il taglio salvato è solo un suggerimento.

1. In console carica la partita, apri un brano e poi **Calibra il taglio**.
2. Fissa inizio e stop con **Segna qui** e **±0,1**, controlla con **Prova taglio**, conferma con **Segna come calibrata**.
3. Premi **Esporta modifiche** e salva `cues_patch.json` in `data/`.
4. Applica le modifiche all'archivio:
   ```powershell
   python scripts/apply_cues.py
   ```
   Le cue già calibrate non vengono toccate; per aggiornarle serve `--force`.
5. Rigenera la partita, perché il suo file contiene una copia dei tempi. Usa la stessa data, compreso l'eventuale `_2`, e il seme stampato alla prima generazione (è anche nel campo `seed` del file):
   ```powershell
   python scripts/generate_match.py --date 20261231 --seed N --force
   ```
   Le nuove calibrazioni possono cambiare qualche brano o taglio: ricarica la partita in console, ricontrolla la *Strofa cieca* e ristampa il piano B.

### 5. Prima di iniziare
- [ ] Laptop in carica, sospensione e notifiche di Windows disattivate
- [ ] TV in modalità **Schermo esteso** (`Win + P`), uscita audio corretta
- [ ] Partita caricata, squadre impostate, scritta **TV connessa** nella console
- [ ] Volume provato con un brano della partita
- [ ] Piano B stampato: apri `matches/match_AAAAMMGG_backup.md` con Blocco note e stampa. Contiene le risposte: solo per il DJ

### 6. Se qualcosa va storto

| Problema | Cosa fare |
| :--- | :--- |
| Console ricaricata, chiusa o Chrome in crash | Riapri `dj.html`: punti, manche, brano e timer tornano com'erano. Premi Play per far ripartire l'audio. Nel *7x30* il turno resta in pausa. |
| "Creata con una versione precedente del gioco" | Il formato delle partite è cambiato: creane una nuova. |
| TV ricaricata o chiusa | Premi **Apri TV**: riprende da sola. La musica non si ferma. |
| "Il server locale non risponde" | Riavvia il comando del punto 3, poi **Riprova** nella console. Non ricaricare la pagina prima. |
| "File MP3 non trovato" o "non è un MP3 leggibile" | Usa il link YouTube, se internet c'è, oppure passa al brano successivo. Nel *7x30* il tempo si ferma da solo: `→`, poi `Spazio`. |
| "La console è già aperta in un'altra scheda" | Usa quella già aperta o chiudila. |
| Internet assente | Nessun effetto: serve solo per i link YouTube. |
| Laptop fuori uso | Piano B stampato, musica dal telefono, punti su carta. |

---

## 💻 App Web

### Componenti

#### 1. Engine di sincronizzazione (`sync.js`)
* Usa `BroadcastChannel('sarabanda_state')` per inviare gli aggiornamenti in tempo reale da `dj.html` a `tv.html`.
* Salva lo stato a ogni azione su `localStorage` e IndexedDB, per recuperare la partita anche dopo un crash del browser.
* **Stato inviato alla TV:** squadre e punteggi, manche attiva, timer, dati già rivelati, messaggio opzionale. Le risposte non rivelate non vengono mai inviate.

#### 2. Modulo audio ibrido (`audio.js`)
* Attivo **esclusivamente su `dj.html`** (la tab TV è muta per evitare eco).
* Gestisce l'elemento `<audio>` HTML5 per gli MP3: supporto a `start_at`, auto-pausa precisa su `pause_at` (tranne in *Strofa cieca*, dove ferma il DJ), breve *fade-out* su stop manuale.
* Se `local_file` è assente o genera errore `404`, mostra al suo posto i link disponibili (*Apri su Spotify* / *Apri su YouTube*) e il promemoria testuale del timestamp di taglio.

#### 3. Console DJ (`dj.html`)
* **Top bar:** selettore manche (`1..5`, `Spareggio`), classifica finale, apertura TV, nomi/colori squadre, pulsante reset.
* **Colonna sinistra — Timer, messaggio, partita:** preset rapidi (`10s`, `30s`, `60s`), Play/Pause/Reset; allo scadere la musica si ferma da sola. Messaggio per la TV e tre effetti per la lobby: **Pronti!** e **Pupazzo** (un numero per squadra) e **Conto alla rovescia**, che apre la prima manche. Pulsanti **Crea nuova partita** e **Carica partita**.
* **Colonna centrale — Deck brano attivo:**
  * Modulo audio (player integrato o link esterni di fallback).
  * **Selettore cue rapide:** carica di default la cue estratta per la manche, ma mostra sotto al player i bottoni delle altre cue disponibili (utile per saltare al ritornello come "aiuto") con un badge visivo per quelle con `calibrated: false`.
  * **Strumento di calibrazione ("Segna qui"):** pulsante accanto al player MP3 per fissare `start_at` o `pause_at` al punto esatto di ascolto ed esportare le modifiche.
  * Metadati visibili **solo al DJ**: titolo, artista, genere, taglio suggerito con testo, da aprire con un clic (per *Strofa cieca*), dati di classifica (per *Hit Parade*).
  * Controlli di navigazione (`Precedente`, `Successivo`) e bottoni `Rivela su TV` (a step progressivi).
  * In *Asta musicale*: scelta di squadra e secondi; la musica si ferma da sola.
  * Nel *7x30*: scelta della squadra, poi **Via!**, **Giusta +1** e **Passo**; tempo e musica vanno insieme. Allo scadere l'ultimo titolo va sulla TV solo dopo **Ultima risposta giusta** o **Chiudi il turno**.
* **Colonna destra — Scoreboard e SFX:** card compatte per ogni squadra con pulsanti rapidi (`-1`, `+1`, `+2`, `+3`) e indicatore visivo della squadra in testa. Dodici effetti, tre per riga, da `data/assets/`; elenco e volumi sono in `sfx.js`, gli altri file della cartella sono di riserva. *Mooseca* parte da sola a ogni cambio manche. Un effetto si interrompe quando parte un brano; **Audio OFF** li disattiva tutti.
* **Scorciatoie da tastiera:** `Spazio` (Play/Pause audio), `T` (Play/Pause timer), `→` (prossimo brano), `R` (inizia la manche, poi step successivo di reveal), `A` / `B` (brano in *Hit Parade*). Nel *7x30*: `Spazio` (tempo e musica), `Invio` (giusta), `→` (passo).

#### 4. Vista TV (`tv.html`)
* **Lobby:** prima pagina, fino all'apertura della prima manche e dopo ogni *Reset*. Mostra squadre, manche con la regola in breve, classifica ufficiale o temi, collegamento con il DJ e il *Manuale giocatori*. Su comando del DJ mostra le squadre pronte, la prova dei pupazzi e il conto alla rovescia 3-2-1. I testi delle manche sono in `state.js`.
* **Header:** titolo della manche attiva e indicatore di progressione (es. *Brano 3 / 6*).
* **Palco centrale (dinamico per manche):**
  * *Pagina delle regole:* si apre a ogni cambio di manche, con tre regole e i punti in palio, e sparisce quando la manche parte. I testi sono in `state.js`.
  * *Indovina la Canzone / Strofa cieca:* visualizzazione minimal (icona vinile/equalizzatore animato) → al reveal mostra Titolo, Artista, genere e anno in grande.
  * *Hit Parade:* due card affiancate `BRANO A` vs `BRANO B` → step 1 mostra titoli e artisti → step 2 evidenzia il vincitore con le posizioni in classifica → step 3 svela l'anno esatto al centro.
  * *Asta musicale:* genere e anno come indizi, sotto l'offerta in corso.
  * *Il 7x30:* squadra in gioco, timer gigante con cambio colore negli ultimi 10 secondi, sette caselle e ultimo brano; alla fine il risultato con tutti i titoli.
* **Footer — Classifica:** barra orizzontale fissa con nomi squadre, badge colore, punteggi e breve animazione al cambio punteggio.

---

### Design

* **Estetica:** *Game Show Neon / Late-Night Retro*. Sfondo scuro per ridurre l'affaticamento visivo in salotto e massimizzare il contrasto da lontano (3–4 metri dalla TV).
* **Palette cromatica:**
  * Sfondo principale: `#0D0F1A` (blu notte profondo).
  * Superfici / Card: `#181C30` con bordi sottili `#2A3154`.
  * Testo primario: `#F8FAFC` / secondario: `#94A3B8`.
  * Accenti (TV & UI): oro/ambra `#F59E0B` (vincitori, reveal, bonus), ciano `#06B6D4` (azione/timer), magenta `#EC4899` (alert ultimi secondi / errore).
  * Colori squadre (alto contrasto): Corallo `#FF5E5B`, Menta `#00CECB`, Giallo `#FFED66`, Viola `#A855F7`.
* **Tipografia:**
  * **TV:** font *display* geometrico/bold per titoli e punteggi (es. `Outfit` o `Space Grotesk`, caricabile anche in locale), con `font-variant-numeric: tabular-nums` per evitare salti orizzontali del timer e dei punti. Dimensioni generose (`clamp()` CSS, punteggi `≥ 4rem`, timer `≥ 8rem`).
  * **DJ:** font *sans-serif* pulito ad alta leggibilità (`Inter` o stack di sistema), layout denso ma arioso, `font-family: monospace` per i timestamp (`00:38.5`).
* **Principi UX:**
  * **Zero spoiler garantito:** la tab TV non riceve mai dati sensibili prima che il DJ prema `Rivela` (oppure li renderizza esclusivamente in base allo stato `revealStep`).
  * **Feedback immediato:** ogni pressione su `+1/+2` sul laptop innesca un micro-flash sulla card corrispondente in TV; il reveal usa transizioni CSS fluide (`transform` / `opacity`, ~300 ms).
  * **A prova di errore:** nessun pulsante distruttivo (es. *Reset partita*) senza finestra di conferma; stato `audio.paused` chiaramente leggibile a colpo d'occhio.

---

## 🧪 Test

```powershell
python -m unittest discover -s tests
node --test "tests/*.test.js"    # richiede Node.js 22+
```

## 🔭 Dopo la prima serata

* Volumi uniformi tra i brani.
* `enrich_youtube.py`: link YouTube e durate compilati in automatico, link Spotify reali.
* Nuova manche *Linea del tempo* (proposta in `PROJECT.md`).
