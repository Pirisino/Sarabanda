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
* **Classifica ufficiale:** prima di iniziare, il DJ dichiara un'unica fonte per *Hit Parade* (es. *FIMI Italia* o *Hit Parade Italia*) per evitare contestazioni basate sugli ascolti Spotify attuali.

### Scaletta delle manche

| # | Manche | Energia | Meccanica | Punteggio | Durata |
| :-: | :--- | :--- | :--- | :--- | :-: |
| **1** | **Riscaldamento** | Alta (pupazzi) | Indovina titolo e artista (10 brani, 1 per genere). | `+1` titolo / `+1` artista | ~10 min |
| **2** | **Strofa cieca** | Alta (pupazzi/canto) | Audio tagliato di netto: canta la strofa successiva (6 brani). | `+2` | ~10 min |
| **3** | **Hit Parade** | Media (foglio) | Coppia A/B dello stesso anno: risposta simultanea scritta (30 s) per indovinare **anno** e **vincitore in classifica** (4–5 sfide). | Vedi tabella sotto | ~10 min |
| **4** | **Generi incrociati** | Alta (strategia) | Una squadra sceglie il genere per gli avversari; chi chiama può rubare il punto (pool di 2+ brani per genere). | `+2` (`+3` se *no-look* senza intro) | ~10 min |
| **5** | **Finale: Il 7x30** | Massima (tempo) | Raffica finale a tempo (60–90 s): indovinare più brani possibile (10 brani ad attacco rapido). | `+1` a brano (`x2` per chi è sotto) | ~10 min |
| **—** | **Spareggio** | Secco | Duello in caso di parità: 3 brani per titolo/artista. | Chi arriva a 2 vince | ~2 min |

#### Dettaglio punteggi — *Hit Parade*
La rivelazione avviene in due tempi: prima il vincitore in classifica, poi l'anno esatto.

| Obiettivo | Punti | Note |
| :--- | :-: | :--- |
| Vincitore in classifica (A o B) | `+1` | Assegnato a tutte le squadre che indovinano. |
| Anno più vicino | `+1` | In caso di parità di distanza, `+1` a entrambe le squadre. |
| Anno esatto | `+2` | Sostituisce il punto dell'anno più vicino. |
| Bonus *En Plein* | `+1` | Extra se si indovinano **sia** vincitore **sia** anno esatto (max 4 pt a sfida). |

---

## 🎼 Categorie e generi (10 sezioni)

L'archivio iniziale (*Partita 1*) include **57 brani** a zero duplicati distribuiti su 10 categorie. Per evitare sovrapposizioni, si usano i decenni per il pop/soul/synth-pop e `rock_classic` / `dance_party` quando lo stile prevale sull'epoca.

| # | Categoria | ID JSON | Target archivio | Ruolo nel gioco |
| :-: | :--- | :--- | :-: | :--- |
| **1** | **Italiano & Cantautori** | `italiano_cult` | 20–25 brani | Essenziale per *Strofa cieca* e singalong. |
| **2** | **Anni '60 & '70** | `anni_60_70` | 15–20 brani | Soul, beat, disco e classici trasversali. |
| **3** | **Anni '80** | `anni_80` | 20–25 brani | Synth-pop, icone MTV e ritornelli istantanei. |
| **4** | **Anni '90 & 2000** | `anni_90_00` | 20–25 brani | Nostalgia ad alta energia per *Riscaldamento* e *7x30*. |
| **5** | **Moderni & Radio** | `moderni` | 15–20 brani | Hit e tormentoni degli ultimi anni. |
| **6** | **Cinema, TV & Sigle** | `cinema_tv` | 15–20 brani | Colonne sonore, cult e sigle animate. |
| **7** | **Rock & Classici** | `rock_classic` | 15–20 brani | Riff istantanei, ideali per la raffica finale. |
| **8** | **Classica & Strumentale** | `classica` | 10–15 brani | Ottima per *Generi incrociati* per spiazzare gli avversari. |
| **9** | **Dance & Party** | `dance_party` | 15–20 brani | Tiene alto il ritmo della serata. |
| **10** | **Country, Folk & Jolly** | `country_folk` | 10–15 brani | Categoria "trabocchetto" per mettere in difficoltà. |

---

## 🏗️ Struttura e architettura

Il sistema è **100% locale e privo di backend complesso** (nessuna API key, OAuth o dipendenza da internet obbligatoria per gli MP3).

### Flusso dei dati
```text
[data/cues_patch.json] ──▶ [apply_cues.py] ──┐
                                             ▼
[data/songs.json]      ◀── [enrich_youtube.py]
[data/hit_parade.json] ──┼──▶ [scripts/generate_match.py] ──▶ [matches/match_YYYYMMDD.json] ──▶ [web/dj.html]
[data/history.json]    ──┘                                ├── [matches/spotify_urls.txt]           │ (BroadcastChannel)
                                                          └── [matches/backup.md]                  ▼
                                                                                             [web/tv.html]
```

### Struttura delle cartelle
```text
sarabanda/
├── README.md
├── audio/                        # File MP3 locali (opzionali, divisi per sottocartella genere)
│   └── ...
├── data/                         # Archivio master persistente (Schema v1.1)
│   ├── songs.json                # Database brani + dizionario generi (single source of truth)
│   ├── cues_patch.json           # Patch cue multiple (con stime da calibrare)
│   ├── hit_parade.json           # Archivio coppie A/B (consigliate 15–20+ coppie)
│   └── history.json              # Storico chiavi song_id#cue_id già usate (auto-aggiornato)
├── matches/                      # Partite generate
│   ├── match_YYYYMMDD.json       # File importato dalla console DJ
│   ├── match_YYYYMMDD_urls.txt   # Lista URL Spotify per copia-incolla in playlist
│   └── match_YYYYMMDD_backup.md  # Piano B stampabile
├── scripts/
│   ├── enrich_youtube.py         # Popola youtube_url e duration_sec (yt-dlp o search fallback)
│   ├── apply_cues.py             # Applica cues_patch.json senza sovrascrivere cue calibrate
│   └── generate_match.py         # Generatore randomico senza duplicati
└── web/                          # App web Dual-Screen (HTML/CSS/JS vanilla)
    ├── dj.html                   # Console di regia (privata)
    ├── tv.html                   # Schermo pubblico (fullscreen, zero spoiler)
    ├── css/
    │   ├── common.css            # Variabili, font, reset
    │   ├── dj.css
    │   └── tv.css
    ├── js/
    │   ├── sync.js               # Wrapper BroadcastChannel + localStorage
    │   ├── audio.js              # Player HTML5 ibrido con fallback
    │   ├── dj.js
    │   └── tv.js
    └── sfx/                      # Effetti sonori (buzzer, ok, errore, timer)
```

---

## 📄 Schema dati (v1.1 — Audio ibrido e Cue multiple)

### `data/songs.json`
L'oggetto radice contiene `schema_version`, il dizionario `genres` (etichette e colori UI condivisi da script e app web) e l'array `songs`.

Ogni brano supporta:
* **Sorgenti audio ibride (`sources`):** priorità `local_file` (player HTML5 integrato) → `spotify_uri` → `youtube_url` → `spotify_url`.
* **Cue multiple (`cues[]`):** lista di punti di partenza e pausa in secondi (`float`), distinti per manche (`rounds`) e difficoltà (`1..3`). Se `cues` è vuoto (`[]`), lo script genera una cue virtuale da `0.0`.
* **Strofa cieca dentro la cue (`blind_verse`):** permette di avere più tagli di *Strofa cieca* sulla stessa canzone.
* **Flag `calibrated`:** booleano (`true`/`false`) per distinguere i timestamp verificati manualmente dalle stime iniziali.

```json
{
  "schema_version": "1.1",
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
      "tags": ["anni_90", "singalong"],
      "difficulty": 1,
      "fast_intro": true,
      "duration_sec": 238,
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

### `data/hit_parade.json`
Salva solo i riferimenti (`song_id`) ai brani presenti in `songs.json`, evitando duplicazioni e garantendo che un brano uscito in *Hit Parade* non venga estratto in altre manche della stessa partita.

```json
{
  "schema_version": "1.1",
  "pairs": [
    {
      "id": "hp_1995_coolio_oasis",
      "year": 1995,
      "chart": "Hit Parade Italia",
      "song_a": { "song_id": "coolio_gangstas_paradise", "peak": 1 },
      "song_b": { "song_id": "oasis_wonderwall", "peak": 5 }
    }
  ]
}
```

---

## ⚙️ Script e workflow operativo

### 1. Arricchimento link YouTube (`scripts/enrich_youtube.py`)
Popola automaticamente `youtube_url` (puntando alle versioni *Official Audio* per evitare intro parlati) e `duration_sec`:
```bash
# Modalità diretta (consigliata, richiede yt-dlp)
brew install yt-dlp
python3 scripts/enrich_youtube.py --mode direct

# Modalità ricerca (zero dipendenze, link di fallback)
python3 scripts/enrich_youtube.py --mode search
```

### 2. Applicazione patch cue (`scripts/apply_cues.py`)
Esegue il *merge* di `data/cues_patch.json` dentro `data/songs.json` per `cue.id`, **senza mai sovrascrivere** le cue già marcate con `"calibrated": true`:
```bash
python3 scripts/apply_cues.py
```

### 3. Generazione partita (`scripts/generate_match.py`)
* **Zero duplicati** nella stessa partita (`song_id` univoco).
* **Storico intelligente (`history.json`):** traccia le chiavi nel formato `song_id#cue_id`. Quando i brani inediti terminano, ricicla un brano già sentito scegliendo una cue diversa (disponibile flag `--reset-history`).
* **Filtro *Strofa cieca*:** seleziona solo brani con almeno una cue contenente `blind_verse` e `pause_at`.
* **Pool *Generi incrociati*:** prepara un serbatoio di 2–3 brani per ognuna delle 10 categorie.
* **Esportazione Spotify:** genera `match_YYYYMMDD_urls.txt` (incollare il testo in una playlist vuota su Spotify Desktop importa tutte le tracce nell'ordine esatto).

### 4. Avvio locale
```bash
# 1. Genera una nuova partita
python3 scripts/generate_match.py

# 2. Avvia il server locale nella root del progetto
python3 -m http.server 8000

# 3. Apri nel browser:
#    - Laptop (DJ): http://localhost:8000/web/dj.html
#    - TV (Pubblico): http://localhost:8000/web/tv.html (modalità fullscreen)
```
*(Servire via `http.server` è necessario per `BroadcastChannel`, `fetch` e il caricamento degli MP3 locali.)*

---

## 💻 App Web

### Componenti

#### 1. Engine di sincronizzazione (`sync.js`)
* Usa `BroadcastChannel('sarabanda_state')` per inviare gli aggiornamenti in tempo reale da `dj.html` a `tv.html`.
* Persiste lo stato corrente su `localStorage` per recuperare la partita in caso di ricarica accidentale.
* **Stato condiviso:** lista squadre e punteggi, manche attiva, stato timer (`running`, `remaining`), stato *reveal* (`hidden`, `reveal_winner`, `reveal_year`, `reveal_song`), messaggio banner opzionale.

#### 2. Modulo audio ibrido (`audio.js`)
* Attivo **esclusivamente su `dj.html`** (la tab TV è muta per evitare eco).
* Gestisce l'elemento `<audio>` HTML5 per gli MP3: supporto a `start_at`, ascolto di `timeupdate` per l'auto-pausa precisa su `pause_at`, breve *fade-out* su stop manuale.
* Se `local_file` è assente o genera errore `404`, commuta automaticamente alla UI di fallback mostrando i pulsanti *Apri su Spotify* / *Apri su YouTube* e il promemoria testuale del timestamp di taglio.

#### 3. Console DJ (`dj.html`)
* **Top bar:** caricamento `match.json`, setup rapido nomi/colori squadre, selettore manche (`1..5`, `Spareggio`), pulsante reset.
* **Colonna sinistra — Scoreboard:** card compatte per ogni squadra con pulsanti rapidi (`-1`, `+1`, `+2`, `+3`) e indicatore visivo della squadra in testa.
* **Colonna centrale — Deck brano attivo:**
  * Modulo audio (player integrato o link esterni di fallback).
  * **Selettore cue rapide:** carica di default la cue estratta per la manche, ma mostra sotto al player i bottoni delle altre cue disponibili (utile per saltare al ritornello come "aiuto") con un badge visivo per quelle con `calibrated: false`.
  * **Strumento di calibrazione ("Segna qui"):** pulsante accanto al player MP3 per catturare l'esatto `audio.currentTime` e aggiornare/copiare rapidamente `start_at` o `pause_at` in formato JSON.
  * Metadati visibili **solo al DJ**: titolo, artista, genere, `stop_after` / `next_lyric` (per *Strofa cieca*), dati di classifica (per *Hit Parade*).
  * Controlli di navigazione (`Precedente`, `Successivo`) e bottoni `Rivela su TV` (a step progressivi).
  * In *Generi incrociati*: griglia di pulsanti per le 10 categorie per estrarre la prossima traccia del pool.
* **Colonna destra — Timer & SFX:** preset rapidi (`30s` Hit Parade, `60s`/`90s` 7x30), Play/Pause/Reset, soundboard per effetti sonori rapidi.
* **Scorciatoie da tastiera:** `Spazio` (Play/Pause audio), `T` (Play/Pause timer), `→` (prossimo brano), `R` (step successivo di reveal).

#### 4. Vista TV (`tv.html`)
* **Header:** titolo della manche attiva e indicatore di progressione (es. *Brano 3 / 6*).
* **Palco centrale (dinamico per manche):**
  * *Riscaldamento / Strofa cieca:* visualizzazione minimal (icona vinile/equalizzatore animato) → al reveal mostra Titolo e Artista in grande.
  * *Hit Parade:* due card affiancate `BRANO A` vs `BRANO B` → step 1 evidenzia il vincitore con posizione in classifica → step 2 svela l'anno esatto al centro.
  * *Il 7x30:* timer gigante centrale con cambio colore negli ultimi 10 secondi.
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