# 🎵 Sarabanda — Party Game Edition

Party game musicale da fare in compagnia - alza il volume, canticchia il ritornello... ma chi sarà più veloce a ricordare il titolo?

Un DJ conduce dal laptop, le squadre giocano davanti alla TV. La console sceglie i brani, fa partire la musica, tiene punti e tempo. La TV mostra solo quello che il DJ ha rivelato. Tutto gira in locale: niente account e, durante la partita, niente internet.

**Regole, comandi e conduzione della serata sono nel manuale:** scarica il progetto e apri [`web/manuale.html`](web/manuale.html) con un doppio clic.

## Avvio

Servono Chrome e Python 3.11 o più recente. Non ci sono pacchetti da installare.

```powershell
python scripts/serve.py
```

Apri <http://localhost:8000/web/dj.html>, poi premi **Crea nuova partita** e **Apri TV**.

### La musica non è inclusa

Brani ed effetti sono protetti da copyright, quindi restano fuori dal repository. Le cartelle ci sono già, vuote: aggiungi i tuoi file.

- **Brani:** in `data/audio/`, nel percorso scritto in `sources.local_file` di `data/songs.json`. `python scripts/validate_data.py` elenca quelli che mancano. Al posto di un MP3 mancante la console mostra il link YouTube.
- **Effetti:** in `data/assets/`, con i nomi elencati in [`data/assets/LEGGIMI.md`](data/assets/LEGGIMI.md).

## Com'è fatto

```text
data/songs.json ──▶ generate_match.py ──▶ matches/*.json ──▶ dj.html ──▶ tv.html
   archivio             estrazione            partita         console     pubblico
```

| Cartella | Contenuto |
| :--- | :--- |
| `data/` | `songs.json`: brani, generi, temi e posizioni in classifica |
| `scripts/` | Server locale, generatore e controlli, in Python con la sola libreria standard |
| `web/` | Console, TV e manuale, in HTML, CSS e JavaScript senza build |
| `tests/` | Test di script e regole di gioco |
| `matches/` | Partite create, con il piano B da stampare. Fuori da git |

- **Niente spoiler:** la console tiene lo stato completo e manda alla TV solo la parte pubblica (`toPublicState` in `web/js/state.js`).
- **Regole in un solo posto:** manche, punti e testi sono in `web/js/state.js`, senza dipendenze dalla pagina.
- **Nessun punto perso:** lo stato si salva nel browser a ogni azione, e la partita riprende dopo una ricarica o un crash.

`sarabanda_mockup_v1.html` è il mockup da cui è nata la grafica.

## Script

| Comando | Cosa fa |
| :--- | :--- |
| `serve.py` | Avvia il gioco e crea le partite su richiesta della console |
| `generate_match.py` | Crea una partita da riga di comando, scegliendo data, modalità, temi o seme |
| `validate_data.py` | Controlla l'archivio |
| `measure_silence.py` | Misura il silenzio iniziale dei brani nuovi. Richiede ffmpeg |
| `apply_cues.py` | Porta nell'archivio le tranche esportate dalla console, se non si possono salvare da lì |

Le opzioni di ogni script sono in `--help`.

## Aggiungere un brano

1. Metti l'MP3 in `data/audio/<genere>/`.
2. In `data/songs.json` copia una voce esistente e cambia i dati:
   - `genre`: una delle chiavi di `genres`.
   - `chart`: anno e posizione nella Top 100 annuale di [Hit Parade Italia](https://www.hitparadeitalia.it), oppure `null`.
   - `tags`: servono ai temi della partita semplice, definiti in `themes`. `strumentale` esclude il brano dalla Strofa cieca.
   - `fast_intro`: `true` se si riconosce dai primi secondi. Solo questi brani entrano nel 7x30 e nell'Asta musicale.
   - `cues`: le tranche, con inizio e fine. Con `[]` il brano parte dall'inizio.
3. Esegui `python scripts/measure_silence.py` e poi `python scripts/validate_data.py`.

## Calibrare un brano

Nella console apri **Tranche: inizio e fine** sotto il player, segna i punti e premi **Salva**: la console scrive in `data/songs.json` e aggiorna la partita aperta. I file delle partite già create conservano i tempi vecchi. I passaggi sono nel manuale.

## Test

```powershell
python -m unittest discover -s tests
node --test "tests/*.test.js"    # Node.js 22 o più recente
```
