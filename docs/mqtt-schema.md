# Schema Topic MQTT — RoboRevive

## Convenzione naming

```
tagliaerba/{nodo}/{tipo_messaggio}
```

- `{nodo}`: `gateway`, `base`, `robot`
- `{tipo_messaggio}`: nome descrittivo dell'evento/dato (kebab-case)

Namespace riservato per comandi verso i nodi (vedi sezione dedicata):
```
tagliaerba/{nodo}/cmd/{comando}
```

Ogni payload è un oggetto JSON. Ogni messaggio include, dove rilevante, un campo timestamp in formato ISO 8601 senza millisecondi (`"2026-09-07T10:30:00Z"`).

**Nota sulla generazione del timestamp**: da definire per ciascun nodo se generato lato dispositivo (richiede sync NTP o RTC dedicato su ESP32) o lato Node-RED all'arrivo del messaggio. Finché gli ESP32 non hanno sync NTP configurato, i timestamp nei payload sotto sono indicativi/placeholder — verificare in fase di implementazione quale sia la sorgente effettiva per ciascun topic, per evitare inconsistenze tra nodi diversi. Il simulatore Docker genera i timestamp con l'orologio della macchina che lo ospita.

**Stato di implementazione**: i topic "attivi" sono implementati nel **simulatore Docker** (`docker/simulatore`) e verificati dai test automatici. Il firmware dell'ESP32 Gateway reale non è ancora implementato: dovrà rispettare lo stesso contratto (topic, payload, QoS, retain, Last Will).

---

## QoS — linee guida per categoria

| Categoria messaggio | QoS consigliato | Motivazione |
|---|---|---|
| Heartbeat / stato periodico | 0 | Periodico, la perdita di un singolo messaggio è ininfluente (il prossimo arriva comunque a breve): la soglia di 3 intervalli usata da Node-RED tollera la perdita di un heartbeat isolato |
| Eventi one-shot (NFC rilevato, partenza rilevata) | 1 | Eventi non ripetuti automaticamente — perderli significa perdere un dato reale non recuperabile |
| Letture sensori periodiche (ambiente, RSSI) | 0 | Stesso ragionamento dell'heartbeat, il prossimo campionamento sostituisce il precedente |
| Comandi verso i nodi (namespace `cmd/`) | 1 (minimo) | Un comando perso può lasciare il sistema in uno stato non voluto |

---

## Retain — linee guida

Il flag `retain` fa sì che il broker conservi l'ultimo messaggio pubblicato su un topic e lo consegni immediatamente a ogni nuovo subscriber, senza dover aspettare il prossimo evento naturale.

| Topic | Retain | Motivazione |
|---|---|---|
| `gateway/heartbeat` | No | Il valore ha senso solo se recente, un retained heartbeat vecchio sarebbe fuorviante |
| `gateway/status` (LWT) | Sì | Un client che si connette deve sapere subito se il Gateway è online/offline senza aspettare |
| `base/nfc-rilevato` | No | È un evento puntuale, non uno stato: con retain un nuovo subscriber (ad esempio Node-RED dopo un riavvio) riceverebbe un rientro già avvenuto come se fosse nuovo |
| `base/ambiente` | No | Dato periodico, il prossimo campionamento arriva comunque a breve |
| `robot/partenza-rilevata` | No | Evento puntuale, non uno stato persistente |
| `robot/rssi` | No | Dato periodico |
| `gateway/cmd/...` (comandi) | No | Un comando retained verrebbe riconsegnato a ogni riconnessione del destinatario, rieseguendolo |

---

## Topic attivi

### `tagliaerba/gateway/heartbeat`

Pubblicato da: **Nodo Gateway**, subito dopo la connessione e poi ogni `intervalloS` secondi (default 30, configurabile nel simulatore con `INTERVALLO_HEARTBEAT_S`)
Sottoscritto da: Node-RED (logica di stato del gateway, vedi la sezione dedicata, e dashboard)
QoS: 0 · Retain: No

Non viene pubblicato mentre il client non è connesso al broker.

Payload:
```json
{
  "status": "online",
  "uptime": 1234,
  "intervalloS": 30
}
```

| Campo | Tipo | Descrizione |
|---|---|---|
| `status` | string | Sempre `"online"` quando pubblicato |
| `uptime` | number (intero ≥ 0) | Secondi trascorsi dall'ultimo avvio (nel simulatore: del processo; sull'ESP32: del dispositivo) |
| `intervalloS` | number (intero, 1-300) | Intervallo in secondi tra due heartbeat, quello **effettivamente in uso** dopo la validazione. Il firmware reale dovrà pubblicare lo stesso campo |

**Intervallo configurabile.** `INTERVALLO_HEARTBEAT_S` è accettato solo se è una stringa di sole cifre decimali con valore compreso tra 1 e 300 (inclusi). Qualunque altro valore (assente, non numerico, negativo, decimale, fuori dai limiti) ripiega sul default di 30 s, con un avviso nei log se la variabile era presente.

### `tagliaerba/gateway/status` *(Last Will and Testament)*

Pubblicato da: **broker Mosquitto** (`offline`, come Last Will) quando la connessione TCP del Gateway cade in modo anomalo (crash, perdita WiFi, spegnimento improvviso — non una disconnessione pulita); dal **Nodo Gateway** stesso (`online`), subito dopo ogni connessione riuscita (anche dopo una riconnessione)
Sottoscritto da: Node-RED (rilevamento offline affidabile, non basato solo su timeout dell'heartbeat)
QoS: 1 · Retain: Sì

Payload:
```json
{
  "status": "offline"
}
```

| Campo | Tipo | Descrizione |
|---|---|---|
| `status` | string | `"offline"` (LWT, pubblicato dal broker per conto del client) oppure `"online"` (pubblicato dal Gateway dopo la connessione) |

**Implementazione**: il simulatore Docker registra il Last Will alla connessione e pubblica `online` con retain e QoS 1; il comportamento è verificato anche contro un broker Mosquitto reale (disconnessione non pulita → `offline` retained).
**Implementazione lato ESP32**: configurare con `client.setWill(topic, payload, qos, retain)` **prima** della chiamata a `client.connect()`, poi pubblicare `{"status":"online"}` su questo topic con retain attivo e QoS 1 subito dopo `client.connect()` (il retained `offline` resta sul broker finché qualcuno non lo sostituisce). **Da implementare nel firmware**: al momento il Gateway fisico non ha un LWT configurato, quindi Node-RED può rilevare solo l'assenza di heartbeat per più di 3 × `intervalloS` (stato `sospetto`, vedi la sezione "Stato del gateway") e non porta mai lo stato a `offline`.

### `tagliaerba/base/nfc-rilevato`

Pubblicato da: **Nodo Gateway**, per conto del Nodo Base (che invia l'evento via ESP-NOW), quando il lettore rileva il tag NFC sul robot
Sottoscritto da: Node-RED (logica delle sessioni di lavoro, vedi la sezione dedicata)
Stato: implementato nel simulatore (scenario `rientro`); firmware reale da implementare
QoS: 1 · Retain: No

```json
{
  "tag_id": "04A1B2C3",
  "timestamp": "2026-09-07T10:30:00Z"
}
```

| Campo | Tipo | Descrizione |
|---|---|---|
| `tag_id` | string | ID univoco del tag NFC letto (nel simulatore: valore fisso `04A1B2C3`) |
| `timestamp` | string (ISO 8601) | Istante di lettura |

### `tagliaerba/base/ambiente`

Pubblicato da: **Nodo Gateway**, per conto del Nodo Base (via ESP-NOW), periodicamente (frequenza da definire, es. ogni 5 min)
Stato: implementato nel simulatore (scenario `ambiente`, su comando); firmware reale da implementare
QoS: 0 · Retain: No

```json
{
  "temp_aria": 22.4,
  "umidita_aria": 61.0,
  "umidita_terreno": 48.5,
  "timestamp": "2026-09-07T10:30:00Z"
}
```

| Campo | Tipo | Descrizione |
|---|---|---|
| `temp_aria` | number | Temperatura aria in °C (sensore SHT31). Il simulatore genera valori tra 10 e 35 |
| `umidita_aria` | number | Umidità relativa aria in % (sensore SHT31). Il simulatore genera valori tra 30 e 90 |
| `umidita_terreno` | number | Umidità del terreno in % (sensore capacitivo v1.2). Sostituisce il precedente `temp_terreno`, perché il sensore misura l'umidità e non la temperatura. Il simulatore genera valori tra 20 e 80 |
| `timestamp` | string (ISO 8601) | Istante di lettura |

### `tagliaerba/robot/partenza-rilevata`

Pubblicato da: **Nodo Gateway**, per conto del Nodo Robot (via ESP-NOW), quando il pattern audio del motore in avvio viene riconosciuto
Sottoscritto da: Node-RED (logica delle sessioni di lavoro, vedi la sezione dedicata)
Stato: implementato nel simulatore (scenario `partenza`); firmware reale da implementare
QoS: 1 · Retain: No

```json
{
  "confidenza": 0.87,
  "timestamp": "2026-09-07T10:30:00Z"
}
```

| Campo | Tipo | Descrizione |
|---|---|---|
| `confidenza` | number (0-1) | Punteggio di confidenza del rilevamento (utile soprattutto se si passa a TinyML). Il simulatore genera valori tra 0.7 e 0.99 |
| `timestamp` | string (ISO 8601) | Istante del rilevamento |

---

## Stato del gateway (logica Node-RED)

La logica sta nel modulo `logica/stato-gateway.js` (funzioni pure `creaEvento` e `applicaEvento`), caricato da Node-RED tramite `functionGlobalContext` e verificato da test unit e property-based in `logica/`. Il nodo function del flusso si limita a chiamarle e legge l'orologio con `Date.now()`.

**Stati**: `sconosciuto` (iniziale), `online`, `sospetto`, `offline`.

**Eventi in ingresso**: messaggi su `tagliaerba/gateway/status`, messaggi su `tagliaerba/gateway/heartbeat` e un controllo periodico (nodo `inject` ogni 10 secondi, topic interno `controllo`). Qualunque altro topic viene ignorato, e un payload malformato non produce errori.

**Regole**:

- Status `offline` (Last Will): porta sempre a `offline`.
- Status `online`: porta a `online` e assume `intervalloS` = 300, perché l'intervallo reale non è ancora noto.
- Heartbeat: da `sconosciuto`, `online` o `sospetto` porta a `online` e aggiorna `intervalloS` se il valore dichiarato è un intero tra 1 e 300 (altrimenti tiene il precedente: il valore arriva da un messaggio MQTT e non è considerato attendibile). Da `offline` non cambia nulla: solo uno status `online` riporta online un gateway offline.
- Controllo periodico: se lo stato è `online` e dall'ultimo contatto sono passati **più di** 3 × `intervalloS` secondi, lo stato diventa `sospetto`. A esattamente 3 intervalli è ancora `online`. Da `sconosciuto`, `sospetto` e `offline` il controllo non cambia lo stato.

**Latenza di rilevamento**: il controllo gira ogni 10 secondi, quindi `sospetto` compare tra 3 × `intervalloS` e 3 × `intervalloS` + 10 secondi dopo l'ultimo heartbeat (con l'intervallo di default, da 90 a 100 secondi).

**Limiti noti**:

- Lo stato è tenuto in memoria (flow context): dopo un riavvio di Node-RED riparte da `sconosciuto`.
- Se Node-RED si riavvia con il gateway già acceso, riceve lo status `online` retained e usa 300 s (soglia 900 s) fino al primo heartbeat utile.

---

## Sessioni di lavoro (logica Node-RED)

Una sessione di lavoro è il periodo tra l'uscita del robot e il suo rientro alla base. La logica sta nel modulo `logica/sessioni-lavoro.js` (funzioni pure), che combina due eventi già presenti nello schema: `tagliaerba/robot/partenza-rilevata` e `tagliaerba/base/nfc-rilevato`.
**Stato di implementazione**: implementata e verificata dai test in logica/

**Tempo.** Si usa l'istante in cui Node-RED riceve il messaggio, non il campo `timestamp` del payload: gli ESP32 non hanno ancora una sorgente di tempo affidabile. Il campo `timestamp` resta informativo.

**Stati**: `a_riposo` (iniziale), `in_corso` (robot fuori dalla base), `in_ritardo` (fuori da troppo tempo).

**Eventi in ingresso**: `partenza`, `rientro` e `controllo` (nodo `inject` periodico).

### Regole

| Evento | Situazione | Effetto |
|---|---|---|
| `partenza` | `a_riposo` | stato `in_corso`, nuova sessione con inizio = adesso |
| `partenza` | `in_corso` o `in_ritardo`, entro 60 s dall'ultima partenza | ignorata (duplicato) |
| `partenza` | `in_corso` o `in_ritardo`, oltre 60 s | **ripartenza** (robot incastrato e rimesso in moto): stessa sessione, `interruzioni` + 1, ultima partenza = adesso, stato `in_corso` |
| `rientro` | `in_corso` o `in_ritardo` | sessione chiusa e registrata, stato `a_riposo` |
| `rientro` | `a_riposo`, entro 60 s dall'ultimo rientro | ignorato (duplicato) |
| `rientro` | `a_riposo`, oltre 60 s | registrata una sessione con esito `inizio_sconosciuto`, senza durata |
| `controllo` | `in_corso` da più di 4 ore dall'ultima partenza | stato `in_ritardo` |
| `controllo` | sessione aperta da più di 12 ore dall'ultima partenza | sessione chiusa con esito `rientro_mancato`, senza durata, stato `a_riposo` |
| `controllo` | altri casi | nessun cambiamento |

### Sessione registrata

| Campo | Descrizione |
|---|---|
| `inizio` | istante della prima partenza |
| `fine` | istante del rientro |
| `durataS` | secondi tra `inizio` e `fine`, **comprensivi di eventuali fermi**: intero, arrotondato per difetto al secondo |
| `interruzioni` | numero di ripartenze avvenute durante la sessione |
| `esito` | `regolare`, `breve`, `lunga`, `rientro_mancato`, `inizio_sconosciuto` oppure `orologio_incoerente` |

I campi presenti dipendono dall'esito:

| Esito | `inizio` | `fine` | `durataS` |
|---|---|---|---|
| `regolare`, `breve`, `lunga` | sì | sì | sì |
| `orologio_incoerente` (durata negativa) | sì | sì | no |
| `inizio_sconosciuto` (rientro senza partenza) | no | sì | no |
| `rientro_mancato` (sessione abbandonata) | sì | no | no |

Un campo assente non è presente nell'oggetto (non vale `null`).

**Esito per durata**: `breve` sotto i 2 minuti (probabile falsa partenza), `lunga` sopra la soglia di ritardo (4 ore con i valori predefiniti), altrimenti `regolare`. Esattamente 2 minuti o esattamente 4 ore sono `regolare`.

**Storico**: le ultime 20 sessioni, in ordine cronologico con la più recente in fondo. Quando è pieno, la registrazione di una nuova sessione scarta la più vecchia.

**Confronti sui tempi**: "entro 60 s" include i 60 secondi esatti, quindi a 60 s un evento è ancora un duplicato. Le altre soglie (ritardo, abbandono, durata minima e massima) valgono in senso stretto: la condizione scatta solo oltre il valore indicato.

### Soglie

| Parametro | Valore predefinito |
|---|---|
| Finestra per i duplicati | 60 s |
| Durata minima di una sessione regolare | 2 minuti |
| Ritardo (dall'ultima partenza); stessa soglia oltre la quale una sessione chiusa è `lunga` | 4 ore |
| Abbandono (dall'ultima partenza) | 12 ore |
| Confidenza minima di una partenza | 0,6 |

Le soglie sono parametri della logica, non costanti nascoste. Sviluppo futuro: renderle modificabili dalla dashboard (l'autonomia del robot cala con il tempo), con validazione dei valori e rispetto dell'ordine durata minima < ritardo < abbandono.

### Dati non fidati

- Una `partenza` con `confidenza` mancante, non numerica, fuori da [0, 1] o sotto la soglia viene ignorata.
- Un `rientro` con un `tag_id` diverso da quello del robot viene ignorato.
- Qualunque payload malformato viene scartato senza errori.

### Requisito per il firmware

Il Nodo Base deve pubblicare **un solo evento per ogni arrivo** del tag e nessun altro finché il tag non si allontana. Se il lettore rileggesse il tag per tutto il tempo della carica arriverebbero eventi a raffica per ore, e la finestra di 60 s non basterebbe. Il simulatore pubblica già un evento per ogni comando.

### Limiti noti

- Lo stato è in memoria: dopo un riavvio di Node-RED riparte vuoto, e un rientro che arriva subito dopo viene registrato come `inizio_sconosciuto`. Lo storico contiene le ultime 20 sessioni.
- L'incastro non viene rilevato in tempo reale: il sistema non riceve nessun evento quando il robot si ferma. Si scopre dopo, dalla ripartenza (`interruzioni`), oppure dopo 4 ore di silenzio (`in_ritardo`).
- La durata comprende i fermi: non è tempo di taglio.
- La finestra dei 60 s per i duplicati è misurata dall'ultimo evento **accettato**, non dall'ultimo ricevuto. Un sensore che ripetesse lo stesso evento ogni 50 s verrebbe soppresso solo in parte: una partenza a più di 60 s dall'ultima accettata conta come ripartenza (un'interruzione ogni 100 s circa) e un rientro a robot già a riposo registra una sessione `inizio_sconosciuto`. Per questo il firmware deve pubblicare un solo evento per ogni arrivo (vedi "Requisito per il firmware"). Una finestra mobile, in cui ogni evento ricevuto sposta l'ancora, è uno sviluppo possibile.
- La logica non valida le soglie: la validazione (interi entro limiti sensati e ordine durata minima < ritardo < abbandono) sarà introdotta quando le soglie diventeranno modificabili dalla dashboard.

---

## Namespace comandi

```
tagliaerba/{nodo}/cmd/{comando}
```

Riservato per la comunicazione in verso opposto (Node-RED/app → nodi). Per il firmware reale **nessun nodo riceve ancora comandi via MQTT**.

Esempi previsti (da definire nel dettaglio quando implementati):
- `tagliaerba/gateway/cmd/restart` — richiesta di riavvio del Gateway
- `tagliaerba/robot/cmd/stop` — arresto di emergenza (da valutare con attenzione, probabilmente da gestire anche/soprattutto a livello hardware diretto, non solo software, per motivi di sicurezza)

QoS: minimo 1 · Retain: No.

### Comandi di simulazione (solo simulatore Docker)

```
tagliaerba/gateway/cmd/simula/{scenario}
```

Il simulatore si sottoscrive a `tagliaerba/gateway/cmd/simula/#` (QoS 1) a ogni connessione e, alla ricezione di un comando, pubblica l'evento corrispondente come farebbe il gateway reale. Pensati per dimostrazioni e test: i pulsanti della dashboard di Node-RED pubblicano questi comandi (QoS 1, **retain No**, payload vuoto).

| Comando | Evento pubblicato |
|---|---|
| `tagliaerba/gateway/cmd/simula/rientro` | `tagliaerba/base/nfc-rilevato` |
| `tagliaerba/gateway/cmd/simula/partenza` | `tagliaerba/robot/partenza-rilevata` |
| `tagliaerba/gateway/cmd/simula/ambiente` | `tagliaerba/base/ambiente` |

Regole:
- uno scenario sconosciuto viene ignorato (nessun evento, solo una riga di log);
- un comando **retained** viene ignorato, per non rieseguirlo a ogni riconnessione;
- il prefisso `simula/` separa questi comandi da quelli reali futuri: il firmware ESP32 non deve implementarli.

---

## Topic pianificati (non ancora implementati)

> Le voci sotto sono proposte di design, da confermare/aggiustare durante l'implementazione di ciascuna fase. Spostare qui sopra, in "Topic attivi", una volta implementate e verificate.

### Fase 1 — Allerte meteo

Attualmente il flusso meteo (Open-Meteo → logica allerta → dashboard) è interamente interno a Node-RED e **non transita su MQTT**. Scelta di design legittima (il dato non proviene da un nodo ESP32, quindi non c'è un vincolo tecnico a farlo passare dal broker). Da confermare se si vuole comunque pubblicarlo su un topic MQTT in futuro (es. per renderlo disponibile ad altri eventuali subscriber oltre a Node-RED stesso) — se sì, proposta:

#### `tagliaerba/gateway/meteo-allerta` *(da confermare se necessario)*
QoS: 0 · Retain: Sì (utile sapere l'ultimo stato senza aspettare il prossimo ciclo)
```json
{
  "condizioni_ok": true,
  "motivi": [],
  "timestamp": "2026-09-07T10:30:00Z"
}
```

### Fase 5 — Stima posizione (esplorativa, fuori dal perimetro dell'esame)

#### `tagliaerba/robot/rssi`

Pubblicato da: **Nodo Gateway**, per conto del Nodo Robot (via ESP-NOW), periodicamente, con letture RSSI dai nodi/ancore visibili
QoS: 0 · Retain: No

```json
{
  "letture": [
    { "ancora_id": "base", "rssi": -62 },
    { "ancora_id": "gateway", "rssi": -71 }
  ],
  "timestamp": "2026-09-07T10:30:00Z"
}
```

---

## Sicurezza — autenticazione e ACL

Ogni client si connette con credenziali dedicate (username/password via `mosquitto_passwd`), nessun accesso anonimo consentito (`allow_anonymous false`). Porta `1883`, non cifrata (accesso remoto solo tramite VPN WireGuard).

| Utente | Write | Read |
|---|---|---|
| `gateway` | `tagliaerba/+/+` | `tagliaerba/gateway/cmd/#` |
| `nodered` | `tagliaerba/#` | `tagliaerba/#` |
| `admin` | `#` | `#` |

Principio applicato: minimo privilegio per ruolo. Il `gateway` è l'unico client MQTT e ripubblica anche i dati di Nodo Base e Nodo Robot (ricevuti via ESP-NOW), quindi può scrivere su `tagliaerba/+/+` (topic a due livelli dopo `tagliaerba`: `gateway/*`, `base/*`, `robot/*`). Il wildcard a un solo livello esclude i topic `{nodo}/cmd/{comando}`, che il Gateway può solo leggere (sul proprio namespace `cmd/#`). Tutti gli eventi prodotti dal simulatore rispettano questa regola, verificata da un test automatico (property-based).

> Fase esplorativa — schema soggetto a revisione in base ai risultati dei primi test.

---

## Verifica automatica

Il contratto di questo schema è verificato da test in `docker/simulatore`: unit e property-based (topic, payload, QoS, retain, Last Will configurato, validazione dell'intervallo di heartbeat, intervalli dei valori simulati), integrazione contro un Mosquitto reale con autenticazione (connessione, password errata, heartbeat, Last Will che scatta davvero, retained, comandi di simulazione) e smoke test del container. I test di integrazione possono essere riusati per il gateway reale.

La logica dello stato del gateway e quella delle sessioni di lavoro sono verificate da test unit e property-based in `logica/` (job `test-logica` della CI). Per le sessioni di lavoro i test coprono ogni riga della tabella delle regole, i bordi delle soglie, le soglie configurabili e il comportamento con payload e sequenze di eventi arbitrari, compreso un orologio che torna indietro.

---

## Note generali

- Autenticazione MQTT attiva (`allow_anonymous false`, `password_file` con utenti dedicati per ruolo: `gateway`, `nodered`, `admin`) e ACL sui topic configurate (vedi tabella sopra). Accesso remoto tramite VPN WireGuard già attivo.
- Nessun meccanismo di deduplicazione/idempotenza sui messaggi ancora implementato — da considerare se si osservano messaggi duplicati in condizioni di rete instabile.
- QoS e retain documentati per categoria (vedi tabelle sopra) — da rivedere singolarmente in fase di implementazione del firmware reale.
- Last Will and Testament (LWT): implementato e verificato nel simulatore, non ancora nel firmware del Gateway fisico — da aggiungere quando si rivede lo sketch.
- Namespace comandi reali (`{nodo}/cmd/{comando}`) riservato ma non implementato nel firmware; esistono solo i comandi di simulazione `gateway/cmd/simula/*`, validi nel simulatore.
