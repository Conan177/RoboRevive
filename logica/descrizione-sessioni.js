// Testi per la dashboard sulle sessioni di lavoro del robot. Funzioni pure: nessun orologio
// (l'istante corrente arriva come parametro) e nessuna eccezione, qualunque dato ricevano.

const ROBOT_NON_DISPONIBILE = 'Stato del robot non disponibile';
const NESSUNA_SESSIONE = 'Nessuna sessione registrata';
const SESSIONE_NON_DISPONIBILE = 'Ultima sessione: dati non disponibili';

// Note per le sessioni che hanno una durata; `null` = nessuna annotazione.
const NOTE_CON_DURATA = {
  regolare: null,
  breve: 'molto breve: possibile falsa partenza',
  lunga: 'più lunga del normale',
};

// Frasi per le sessioni senza una durata calcolabile.
const FRASI_SENZA_DURATA = {
  rientro_mancato: 'rientro non rilevato',
  inizio_sconosciuto: 'rientro senza partenza rilevata',
  orologio_incoerente: 'durata non calcolabile (orologio incoerente)',
};

const eUnOggetto = (valore) => valore !== null && typeof valore === 'object';
const conUnita = (n, singolare, plurale) => (n === 1 ? `1 ${singolare}` : `${n} ${plurale}`);

// Da secondi a testo: "meno di un minuto", "12 minuti", "1 ora e 5 minuti", "2 ore".
// Qualunque valore che non sia un numero finito e positivo vale 0.
function formattaDurata(secondi) {
  const totale = Number.isFinite(secondi) && secondi > 0 ? Math.floor(secondi) : 0;
  if (totale < 60) return 'meno di un minuto';

  const ore = Math.floor(totale / 3600);
  const minuti = Math.floor((totale % 3600) / 60);
  if (ore === 0) return conUnita(minuti, 'minuto', 'minuti');
  if (minuti === 0) return conUnita(ore, 'ora', 'ore');
  return `${conUnita(ore, 'ora', 'ore')} e ${conUnita(minuti, 'minuto', 'minuti')}`;
}

// "2 interruzioni", oppure null se il numero non è un intero positivo.
function testoInterruzioni(interruzioni) {
  return Number.isInteger(interruzioni) && interruzioni > 0
    ? conUnita(interruzioni, 'interruzione', 'interruzioni')
    : null;
}

function descriviRobot(stato, adesso) {
  if (!eUnOggetto(stato)) return ROBOT_NON_DISPONIBILE;
  if (stato.stato === 'a_riposo') return 'Robot a riposo';

  const aperta = stato.sessione;
  const sessioneValida = eUnOggetto(aperta) && Number.isFinite(aperta.inizio);
  const fuori = stato.stato === 'in_corso' || stato.stato === 'in_ritardo';
  if (!fuori || !sessioneValida) return ROBOT_NON_DISPONIBILE;

  // Il tempo fuori si conta dalla prima partenza, come la durata registrata.
  const base = `Robot fuori da ${formattaDurata((adesso - aperta.inizio) / 1000)}`;
  const interruzioni = testoInterruzioni(aperta.interruzioni);
  const conInterruzioni = interruzioni ? `${base} (${interruzioni})` : base;
  return stato.stato === 'in_ritardo'
    ? `${conInterruzioni}: in ritardo, controlla il giardino`
    : conInterruzioni;
}

function testoSessione(ultima) {
  if (!eUnOggetto(ultima)) return SESSIONE_NON_DISPONIBILE;

  // hasOwn e non `in`: un esito come "constructor" o "__proto__" non deve passare per valido.
  if (Object.hasOwn(FRASI_SENZA_DURATA, ultima.esito)) {
    return `Ultima sessione: ${FRASI_SENZA_DURATA[ultima.esito]}`;
  }
  if (Object.hasOwn(NOTE_CON_DURATA, ultima.esito) && Number.isFinite(ultima.durataS)) {
    const dettagli = [testoInterruzioni(ultima.interruzioni), NOTE_CON_DURATA[ultima.esito]].filter(Boolean);
    const parentesi = dettagli.length > 0 ? ` (${dettagli.join(', ')})` : '';
    return `Ultima sessione: ${formattaDurata(ultima.durataS)}${parentesi}`;
  }
  return SESSIONE_NON_DISPONIBILE;
}

function descriviUltimaSessione(stato) {
  const storico = eUnOggetto(stato) ? stato.sessioni : undefined;
  if (!Array.isArray(storico) || storico.length === 0) return NESSUNA_SESSIONE;
  return testoSessione(storico[storico.length - 1]);
}

// Le due frasi per i due indicatori della dashboard.
function descriviStato(stato, adesso) {
  return { robot: descriviRobot(stato, adesso), ultimaSessione: descriviUltimaSessione(stato) };
}

module.exports = { descriviStato, formattaDurata };