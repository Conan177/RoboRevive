const fc = require('fast-check');
const { descriviStato, formattaDurata } = require('../descrizione-sessioni');
const { applicaEvento, statoIniziale } = require('../sessioni-lavoro');

// Convenzione: ogni proprietà contiene UNA expect. Se fallisce lancia un errore,
// fast-check lo intercetta, riduce il controesempio e lo riporta con il messaggio di Jest.
// Attenzione: dentro le graffe una espressione booleana senza expect non verifica nulla.

const SEC = 1000;
const MIN = 60 * SEC;
const ORA = 60 * MIN;
const T0 = 1_000_000_000;
const TAG = '04A1B2C3';

// Cose che in dashboard non devono mai comparire.
const TESTO_VIETATO = /NaN|undefined|null|Infinity/;
// Le uniche forme in cui può uscire una durata.
const FORMATO_DURATA = /^(meno di un minuto|\d+ minut[oi]|\d+ or[ae]( e \d+ minut[oi])?)$/;
// "1 ore", "1 minuti", "2 ora", "5 minuto": numero e unità che non concordano.
const NUMERO_E_UNITA_SBAGLIATI = /\b1 (ore|minuti)\b|\b(?!1\b)\d+ (ora|minuto)\b/;

// Rilegge in secondi la durata scritta in un testo: "1 ora e 5 minuti" -> 3900.
const secondiScritti = (testo) => {
  const ore = /(\d+) or[ae]/.exec(testo);
  const minuti = /(\d+) minut[oi]/.exec(testo);
  return (ore ? Number(ore[1]) * 3600 : 0) + (minuti ? Number(minuti[1]) * 60 : 0);
};

// --- Stati raggiungibili: si ottengono applicando eventi casuali alla logica vera ------
const confidenza = fc.oneof(
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.anything()
);
const tagId = fc.oneof(fc.constant(TAG), fc.constant(TAG), fc.constant(TAG), fc.anything());
const passo = fc.record({
  dtMs: fc.oneof(fc.integer({ min: 0, max: 2 * MIN }), fc.integer({ min: 0, max: 10 * ORA })),
  tipo: fc.constantFrom('partenza', 'rientro', 'controllo'),
  confidenza,
  tagId,
});
const COSTRUISCI = {
  partenza: (adesso, p) => ({ tipo: 'partenza', confidenza: p.confidenza, adesso }),
  rientro: (adesso, p) => ({ tipo: 'rientro', tagId: p.tagId, adesso }),
  controllo: (adesso) => ({ tipo: 'controllo', adesso }),
};
const statoDopo = (passi) => {
  let adesso = T0;
  return passi.reduce((corrente, p) => {
    adesso += p.dtMs;
    return applicaEvento(corrente, COSTRUISCI[p.tipo](adesso, p));
  }, statoIniziale());
};
const statoRaggiungibile = fc.array(passo, { maxLength: 40 }).map(statoDopo);
// Un istante corrente: anche precedente a quelli dello stato (orologio indietro).
const istante = fc.integer({ min: T0 - 5 * ORA, max: T0 + 600 * ORA });

// --- Sessioni aperte costruite a mano, con durata esattamente nota --------------------
// L'ultima partenza cade in un punto qualsiasi della sessione: il tempo fuori si conta comunque dalla prima.
const sessioneAperta = fc.record({
  nome: fc.constantFrom('in_corso', 'in_ritardo'),
  inizio: fc.integer({ min: 0, max: 1e9 }),
  interruzioni: fc.integer({ min: 0, max: 20 }),
  trascorsoMs: fc.oneof(
    fc.integer({ min: 0, max: 30 * ORA }),
    fc.constantFrom(0, 59999, 60000, 3599999, 3600000)
  ),
  frazionePartenza: fc.double({ min: 0, max: 1, noNaN: true }),
});
const apri = (s) => ({
  stato: s.nome,
  sessione: {
    inizio: s.inizio,
    ultimaPartenza: s.inizio + Math.floor(s.trascorsoMs * s.frazionePartenza),
    interruzioni: s.interruzioni,
  },
  ultimoRientro: null,
  sessioni: [],
});
const robotDi = (s) => descriviStato(apri(s), s.inizio + s.trascorsoMs).robot;
const conInterruzioni = sessioneAperta.map((s) => ({ ...s, interruzioni: 1 + (s.interruzioni % 20) }));
const senzaInterruzioni = sessioneAperta.map((s) => ({ ...s, interruzioni: 0 }));

describe('formattaDurata (proprietà)', () => {
  const qualunqueValore = fc.oneof(
    fc.anything(),
    fc.integer({ min: -1000, max: 1e9 }),
    fc.double({ min: -1000, max: 1e9, noNaN: true })
  );
  // Prevalgono i valori piccoli e i bordi tra minuti e ore: sono dove si sbagliano singolare e plurale.
  const secondiValidi = fc.oneof(
    fc.integer({ min: 0, max: 7200 }),
    fc.double({ min: 0, max: 7200, noNaN: true }),
    fc.integer({ min: 0, max: 1e7 }),
    fc.constantFrom(59, 60, 119, 120, 3599, 3600, 3660, 7200)
  );

  test('per qualunque valore restituisce un testo non vuoto', () => {
    fc.assert(
      fc.property(qualunqueValore, (valore) => {
        expect(formattaDurata(valore).length).toBeGreaterThan(0);
      })
    );
  });

  test('il testo non contiene mai NaN, undefined, null o Infinity', () => {
    fc.assert(
      fc.property(qualunqueValore, (valore) => {
        expect(formattaDurata(valore)).not.toMatch(TESTO_VIETATO);
      })
    );
  });

  test('per qualunque numero di secondi il testo ha una delle forme previste', () => {
    fc.assert(
      fc.property(secondiValidi, (secondi) => {
        expect(formattaDurata(secondi)).toMatch(FORMATO_DURATA);
      })
    );
  });

  test('il testo concorda sempre il numero con singolare e plurale', () => {
    fc.assert(
      fc.property(secondiValidi, (secondi) => {
        expect(formattaDurata(secondi)).not.toMatch(NUMERO_E_UNITA_SBAGLIATI);
      })
    );
  });

  test('la durata scritta non supera mai quella reale', () => {
    fc.assert(
      fc.property(secondiValidi, (secondi) => {
        expect(secondiScritti(formattaDurata(secondi))).toBeLessThanOrEqual(secondi);
      })
    );
  });

  test('la durata scritta dista meno di un minuto da quella reale', () => {
    fc.assert(
      fc.property(secondiValidi, (secondi) => {
        expect(secondi - secondiScritti(formattaDurata(secondi))).toBeLessThan(60);
      })
    );
  });
});

describe('descriviStato su stati raggiungibili (proprietà)', () => {
  test('il robot è a riposo se e solo se lo stato è a_riposo', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        expect(descriviStato(stato, adesso).robot === 'Robot a riposo').toBe(stato.stato === 'a_riposo');
      })
    );
  });

  test('l\'invito a controllare il giardino compare se e solo se lo stato è in_ritardo', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        expect(descriviStato(stato, adesso).robot.includes('controlla il giardino')).toBe(stato.stato === 'in_ritardo');
      })
    );
  });

  test('le due frasi non sono mai vuote', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        const { robot, ultimaSessione } = descriviStato(stato, adesso);
        expect(Math.min(robot.length, ultimaSessione.length)).toBeGreaterThan(0);
      })
    );
  });

  test('nessuna frase contiene NaN, undefined, null o Infinity', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        const { robot, ultimaSessione } = descriviStato(stato, adesso);
        expect(`${robot} | ${ultimaSessione}`).not.toMatch(TESTO_VIETATO);
      })
    );
  });

  test('l\'ultima sessione non dipende dall\'istante corrente', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, istante, (stato, uno, due) => {
        expect(descriviStato(stato, uno).ultimaSessione).toBe(descriviStato(stato, due).ultimaSessione);
      })
    );
  });

  test('l\'ultima sessione dipende solo dall\'ultimo elemento dello storico', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        const soloUltima = { ...stato, sessioni: stato.sessioni.slice(-1) };
        expect(descriviStato(soloUltima, adesso).ultimaSessione).toBe(descriviStato(stato, adesso).ultimaSessione);
      })
    );
  });

  test('la frase sul robot non dipende dallo storico', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        const senzaStorico = { ...stato, sessioni: [] };
        expect(descriviStato(senzaStorico, adesso).robot).toBe(descriviStato(stato, adesso).robot);
      })
    );
  });

  test('non modifica mai lo stato che riceve', () => {
    fc.assert(
      fc.property(statoRaggiungibile, istante, (stato, adesso) => {
        const copia = JSON.stringify(stato);
        descriviStato(stato, adesso);
        expect(JSON.stringify(stato)).toBe(copia);
      })
    );
  });
});

describe('tempo fuori e interruzioni (proprietà)', () => {
  test('il tempo fuori scritto non supera quello reale', () => {
    fc.assert(
      fc.property(sessioneAperta, (s) => {
        expect(secondiScritti(robotDi(s))).toBeLessThanOrEqual(s.trascorsoMs / 1000);
      })
    );
  });

  test('il tempo fuori scritto dista meno di un minuto da quello reale, dalla prima partenza', () => {
    fc.assert(
      fc.property(sessioneAperta, (s) => {
        expect(s.trascorsoMs / 1000 - secondiScritti(robotDi(s))).toBeLessThan(60);
      })
    );
  });

  test('con almeno un\'interruzione il testo ne indica il numero', () => {
    fc.assert(
      fc.property(conInterruzioni, (s) => {
        expect(robotDi(s)).toContain(`(${s.interruzioni} interruzion`);
      })
    );
  });

  test('senza interruzioni il testo non ne parla', () => {
    fc.assert(
      fc.property(senzaInterruzioni, (s) => {
        expect(robotDi(s)).not.toContain('interruzion');
      })
    );
  });
});

describe('dati qualsiasi (proprietà)', () => {
  const valoreStrano = fc.oneof(
    fc.anything(),
    fc.integer({ min: -1e9, max: 1e12 }),
    fc.constantFrom(NaN, Infinity, -Infinity)
  );
  const sessioneQualsiasi = fc.oneof(
    fc.record({ inizio: valoreStrano, ultimaPartenza: valoreStrano, interruzioni: valoreStrano }),
    fc.anything()
  );
  const recordQualsiasi = fc.oneof(
    fc.record({
      inizio: valoreStrano,
      fine: valoreStrano,
      durataS: valoreStrano,
      interruzioni: valoreStrano,
      esito: fc.oneof(
        fc.constantFrom('regolare', 'breve', 'lunga', 'rientro_mancato', 'inizio_sconosciuto', 'orologio_incoerente', 'boh', '__proto__', 'constructor'),
        fc.anything()
      ),
    }),
    fc.anything()
  );
  const statoQualsiasi = fc.oneof(
    fc.record({
      stato: fc.oneof(fc.constantFrom('a_riposo', 'in_corso', 'in_ritardo', 'boh'), fc.anything()),
      sessione: sessioneQualsiasi,
      sessioni: fc.oneof(fc.array(recordQualsiasi, { maxLength: 5 }), fc.anything()),
    }),
    fc.anything()
  );
  // Nomi che esistono su ogni oggetto JavaScript ma non sono esiti: non devono mai essere presi per tali.
  const esitoSconosciuto = fc.record({
    esito: fc.constantFrom('boh', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'),
    durataS: fc.integer({ min: 0, max: 1e6 }),
    interruzioni: fc.integer({ min: 0, max: 5 }),
  });

  test('per qualunque stato e istante non lancia eccezioni', () => {
    fc.assert(
      fc.property(statoQualsiasi, valoreStrano, (stato, adesso) => {
        expect(() => descriviStato(stato, adesso)).not.toThrow();
      })
    );
  });

  test('per qualunque stato e istante restituisce due testi', () => {
    fc.assert(
      fc.property(statoQualsiasi, valoreStrano, (stato, adesso) => {
        const { robot, ultimaSessione } = descriviStato(stato, adesso);
        expect([typeof robot, typeof ultimaSessione]).toEqual(['string', 'string']);
      })
    );
  });

  test('per qualunque stato e istante nessun testo contiene NaN, undefined, null o Infinity', () => {
    fc.assert(
      fc.property(statoQualsiasi, valoreStrano, (stato, adesso) => {
        const { robot, ultimaSessione } = descriviStato(stato, adesso);
        expect(`${robot} | ${ultimaSessione}`).not.toMatch(TESTO_VIETATO);
      })
    );
  });

  test('un esito sconosciuto non produce mai una frase sulla durata', () => {
    fc.assert(
      fc.property(esitoSconosciuto, (record) => {
        const stato = { stato: 'a_riposo', sessione: null, sessioni: [record] };
        expect(descriviStato(stato, T0).ultimaSessione).toBe('Ultima sessione: dati non disponibili');
      })
    );
  });
});