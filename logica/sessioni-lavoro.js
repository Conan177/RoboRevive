// Sessioni di lavoro del robot (partenza -> rientro). Funzioni pure: nessun timer,
// nessuna lettura dell'orologio. L'istante arriva dentro l'evento (campo `adesso`, in ms);
// la configurazione è in secondi.

const TAG_ROBOT = '04A1B2C3';

const CONFIGURAZIONE_PREDEFINITA = Object.freeze({
  finestraDuplicatiS: 60,
  durataMinimaS: 120,
  ritardoS: 14400,
  abbandonoS: 43200,
  confidenzaMinima: 0.6,
});

const MAX_SESSIONI = 20;

function statoIniziale() {
  return { stato: 'a_riposo', sessione: null, ultimoRientro: null, sessioni: [] };
}

// Aggiunge in fondo (la più recente è l'ultima) e tiene solo le ultime MAX_SESSIONI.
function aggiungiSessione(sessioni, registrata) {
  return [...sessioni, registrata].slice(-MAX_SESSIONI);
}

function confidenzaValida(confidenza, configurazione) {
  return (
    typeof confidenza === 'number' &&
    confidenza >= 0 &&
    confidenza <= 1 &&
    confidenza >= configurazione.confidenzaMinima
  );
}

function esitoPerDurata(durataMs, configurazione) {
  if (durataMs < configurazione.durataMinimaS * 1000) return 'breve';
  if (durataMs > configurazione.ritardoS * 1000) return 'lunga';
  return 'regolare';
}

function applicaPartenza(attuale, evento, configurazione) {
  if (!confidenzaValida(evento.confidenza, configurazione)) return attuale;

  if (attuale.stato === 'a_riposo') {
    return {
      ...attuale,
      stato: 'in_corso',
      sessione: { inizio: evento.adesso, ultimaPartenza: evento.adesso, interruzioni: 0 },
    };
  }

  const dallUltimaPartenzaMs = evento.adesso - attuale.sessione.ultimaPartenza;
  if (dallUltimaPartenzaMs <= configurazione.finestraDuplicatiS * 1000) return attuale;

  return {
    ...attuale,
    stato: 'in_corso',
    sessione: {
      ...attuale.sessione,
      ultimaPartenza: evento.adesso,
      interruzioni: attuale.sessione.interruzioni + 1,
    },
  };
}

function chiudiSessione(attuale, evento, configurazione) {
  const { inizio, interruzioni } = attuale.sessione;
  const durataMs = evento.adesso - inizio;
  const registrata =
    durataMs < 0
      ? { inizio, fine: evento.adesso, interruzioni, esito: 'orologio_incoerente' }
      : {
          inizio,
          fine: evento.adesso,
          durataS: Math.floor(durataMs / 1000),
          interruzioni,
          esito: esitoPerDurata(durataMs, configurazione),
        };
  return {
    ...attuale,
    stato: 'a_riposo',
    sessione: null,
    ultimoRientro: evento.adesso,
    sessioni: aggiungiSessione(attuale.sessioni, registrata),
  };
}

function rientroSenzaSessione(attuale, evento, configurazione) {
  const duplicato =
    attuale.ultimoRientro !== null &&
    evento.adesso - attuale.ultimoRientro <= configurazione.finestraDuplicatiS * 1000;
  if (duplicato) return attuale;

  return {
    ...attuale,
    ultimoRientro: evento.adesso,
    sessioni: aggiungiSessione(attuale.sessioni, {
      fine: evento.adesso,
      interruzioni: 0,
      esito: 'inizio_sconosciuto',
    }),
  };
}

function applicaRientro(attuale, evento, configurazione) {
  if (evento.tagId !== TAG_ROBOT) return attuale;
  if (attuale.stato === 'a_riposo') return rientroSenzaSessione(attuale, evento, configurazione);
  return chiudiSessione(attuale, evento, configurazione);
}

function abbandonaSessione(attuale) {
  const { inizio, interruzioni } = attuale.sessione;
  return {
    ...attuale,
    stato: 'a_riposo',
    sessione: null,
    sessioni: aggiungiSessione(attuale.sessioni, { inizio, interruzioni, esito: 'rientro_mancato' }),
  };
}

function applicaControllo(attuale, evento, configurazione) {
  if (attuale.stato === 'a_riposo') return attuale;

  const dallUltimaPartenzaMs = evento.adesso - attuale.sessione.ultimaPartenza;
  if (dallUltimaPartenzaMs > configurazione.abbandonoS * 1000) return abbandonaSessione(attuale);
  if (attuale.stato === 'in_corso' && dallUltimaPartenzaMs > configurazione.ritardoS * 1000) {
    return { ...attuale, stato: 'in_ritardo' };
  }
  return attuale;
}

function applicaEvento(attuale, evento, configurazione = CONFIGURAZIONE_PREDEFINITA) {
  switch (evento.tipo) {
    case 'partenza': return applicaPartenza(attuale, evento, configurazione);
    case 'rientro': return applicaRientro(attuale, evento, configurazione);
    case 'controllo': return applicaControllo(attuale, evento, configurazione);
    default: return attuale;
  }
}

// --- Dal messaggio MQTT grezzo all'evento ------------------------------------
const TOPIC_PARTENZA = 'tagliaerba/robot/partenza-rilevata';
const TOPIC_RIENTRO = 'tagliaerba/base/nfc-rilevato';
const TOPIC_CONTROLLO = 'controllo';

function provaParse(testo) {
  try {
    return JSON.parse(testo);
  } catch (errore) {
    return undefined;
  }
}

// Restituisce sempre un oggetto: qualunque payload sconosciuto diventa {}.
function comeOggetto(payload) {
  const valore = typeof payload === 'string' ? provaParse(payload) : payload;
  return valore !== null && typeof valore === 'object' ? valore : {};
}

function creaEvento(topic, payload, adesso) {
  const dati = comeOggetto(payload);
  switch (topic) {
    case TOPIC_PARTENZA: return { tipo: 'partenza', confidenza: dati.confidenza, adesso };
    case TOPIC_RIENTRO: return { tipo: 'rientro', tagId: dati.tag_id, adesso };
    case TOPIC_CONTROLLO: return { tipo: 'controllo', adesso };
    default: return null;
  }
}

module.exports = {
  applicaEvento,
  statoIniziale,
  creaEvento,
  CONFIGURAZIONE_PREDEFINITA,
  TAG_ROBOT,
};