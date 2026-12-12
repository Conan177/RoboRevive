const fc = require('fast-check');
const {
  applicaEvento,
  statoIniziale,
  creaEvento,
  CONFIGURAZIONE_PREDEFINITA,
} = require('../sessioni-lavoro');

// Convenzione: ogni proprietà contiene UNA expect. Se fallisce lancia un errore,
// fast-check lo intercetta, riduce il controesempio e lo riporta con il messaggio di Jest.
// Attenzione: dentro le graffe una espressione booleana senza expect non verifica nulla.

const SEC = 1000;
const MIN = 60 * SEC;
const ORA = 60 * MIN;
const T0 = 1_000_000_000;
const DOPO_TUTTO = T0 + 1000 * ORA; // un istante successivo a qualunque sequenza generata
const TAG = '04A1B2C3';
const TOPIC_PARTENZA = 'tagliaerba/robot/partenza-rilevata';
const TOPIC_RIENTRO = 'tagliaerba/base/nfc-rilevato';
const TOPIC_CONTROLLO = 'controllo';
const ESITI = ['regolare', 'breve', 'lunga', 'rientro_mancato', 'inizio_sconosciuto', 'orologio_incoerente'];

// --- Eventi e stati scritti a mano -----------------------------------------
const partenza = (adesso) => ({ tipo: 'partenza', confidenza: 0.9, adesso });
const rientro = (adesso) => ({ tipo: 'rientro', tagId: TAG, adesso });
const controllo = (adesso) => ({ tipo: 'controllo', adesso });
const inCorso = (inizio, interruzioni = 0, ultimaPartenza = inizio) => ({
  stato: 'in_corso',
  sessione: { inizio, ultimaPartenza, interruzioni },
  ultimoRientro: null,
  sessioni: [],
});
const applicaTutti = (stato, eventi) =>
  eventi.reduce((corrente, evento) => applicaEvento(corrente, evento), stato);

// --- Sequenze casuali di eventi --------------------------------------------
// Ogni passo dice quanto tempo passa (`dtMs`) e che evento arriva. Gli eventi validi
// sono ripetuti nell'elenco di oneof per pescarli più spesso dei valori spazzatura.
const confidenza = fc.oneof(
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.double({ min: 0.6, max: 1, noNaN: true }),
  fc.anything()
);
const tagId = fc.oneof(fc.constant(TAG), fc.constant(TAG), fc.constant(TAG), fc.anything());

// Tempi brevi (per i duplicati) e lunghi (per ritardo e abbandono).
const passo = (dtMin) =>
  fc.record({
    dtMs: fc.oneof(fc.integer({ min: dtMin, max: 2 * MIN }), fc.integer({ min: dtMin, max: 10 * ORA })),
    tipo: fc.constantFrom('partenza', 'rientro', 'controllo'),
    confidenza,
    tagId,
  });
const passiCrescenti = fc.array(passo(0), { maxLength: 40 });
// L'orologio può anche tornare indietro (fino a 2 ore per passo).
const passiConOrologioIncerto = fc.array(passo(-2 * ORA), { maxLength: 40 });

const COSTRUISCI = {
  partenza: (adesso, p) => ({ tipo: 'partenza', confidenza: p.confidenza, adesso }),
  rientro: (adesso, p) => ({ tipo: 'rientro', tagId: p.tagId, adesso }),
  controllo: (adesso) => ({ tipo: 'controllo', adesso }),
};
const eventiDa = (passi) => {
  let adesso = T0;
  return passi.map((p) => {
    adesso += p.dtMs;
    return COSTRUISCI[p.tipo](adesso, p);
  });
};
const finaleDi = (passi) => applicaTutti(statoIniziale(), eventiDa(passi));

describe('stato dopo una sequenza qualsiasi di eventi (proprietà)', () => {
  test('la sessione aperta esiste se e solo se lo stato non è a_riposo', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const finale = finaleDi(passi);
        expect(finale.sessione === null).toBe(finale.stato === 'a_riposo');
      })
    );
  });

  test('lo storico non supera mai le 20 sessioni', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        expect(finaleDi(passi).sessioni.length).toBeLessThanOrEqual(20);
      })
    );
  });

  // Ogni coppia partenza + rientro registra una sessione: con almeno 21 coppie lo storico è pieno.
  test('dopo più di 20 sessioni chiuse lo storico ne conserva esattamente 20', () => {
    const durateSessioni = fc.array(fc.integer({ min: 2 * MIN, max: 5 * ORA }), { minLength: 21, maxLength: 40 });
    fc.assert(
      fc.property(durateSessioni, (durate) => {
        let adesso = T0;
        const eventi = durate.flatMap((durata) => {
          const coppia = [partenza(adesso), rientro(adesso + durata)];
          adesso += durata + 2 * MIN;
          return coppia;
        });
        expect(applicaTutti(statoIniziale(), eventi).sessioni).toHaveLength(20);
      })
    );
  });

  test('nessuna sessione registrata ha interruzioni negative', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        expect(finaleDi(passi).sessioni.map((s) => s.interruzioni >= 0)).not.toContain(false);
      })
    );
  });

  test('nessuna durata registrata è negativa', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const negative = finaleDi(passi)
          .sessioni.filter((s) => s.durataS !== undefined)
          .map((s) => s.durataS)
          .filter((d) => d < 0);
        expect(negative).toEqual([]);
      })
    );
  });

  test('ogni esito registrato è uno di quelli previsti', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const sconosciuti = finaleDi(passi)
          .sessioni.map((s) => s.esito)
          .filter((e) => !ESITI.includes(e));
        expect(sconosciuti).toEqual([]);
      })
    );
  });

  test('la durata registrata è sempre quella tra inizio e fine, arrotondata per difetto', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const incoerenti = finaleDi(passi).sessioni.filter(
          (s) => s.durataS !== undefined && s.durataS !== Math.floor((s.fine - s.inizio) / 1000)
        );
        expect(incoerenti).toEqual([]);
      })
    );
  });

  test('le sessioni registrate non superano i rientri e i controlli ricevuti', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const chiudenti = passi.filter((p) => p.tipo !== 'partenza').length;
        expect(finaleDi(passi).sessioni.length).toBeLessThanOrEqual(chiudenti);
      })
    );
  });

  test('gli stessi eventi producono sempre lo stesso risultato', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        expect(finaleDi(passi)).toEqual(finaleDi(passi));
      })
    );
  });

  test('applicaEvento non modifica mai lo stato che riceve', () => {
    fc.assert(
      fc.property(passiConOrologioIncerto, (passi) => {
        const modificati = [];
        eventiDa(passi).reduce((corrente, evento) => {
          const prima = JSON.stringify(corrente);
          const dopo = applicaEvento(corrente, evento);
          modificati.push(JSON.stringify(corrente) !== prima);
          return dopo;
        }, statoIniziale());
        expect(modificati).not.toContain(true);
      })
    );
  });
});

describe('eventi che non devono cambiare lo stato (proprietà)', () => {
  test('un rientro con un tag diverso non cambia mai lo stato', () => {
    fc.assert(
      fc.property(passiCrescenti, fc.anything().filter((t) => t !== TAG), (passi, altroTag) => {
        const finale = finaleDi(passi);
        const intruso = { tipo: 'rientro', tagId: altroTag, adesso: DOPO_TUTTO };
        expect(applicaEvento(finale, intruso)).toEqual(finale);
      })
    );
  });

  test('una partenza con confidenza sotto la soglia non cambia mai lo stato', () => {
    fc.assert(
      fc.property(passiCrescenti, fc.double({ min: -5, max: 0.59, noNaN: true }), (passi, bassa) => {
        const finale = finaleDi(passi);
        const incerta = { tipo: 'partenza', confidenza: bassa, adesso: DOPO_TUTTO };
        expect(applicaEvento(finale, incerta)).toEqual(finale);
      })
    );
  });

  // Anche una confidenza alta, se arriva come testo ("0.9"), va scartata.
  test('una partenza con confidenza scritta come testo non cambia mai lo stato', () => {
    fc.assert(
      fc.property(passiCrescenti, fc.double({ min: 0.6, max: 1, noNaN: true }), (passi, valore) => {
        const finale = finaleDi(passi);
        const testuale = { tipo: 'partenza', confidenza: String(valore), adesso: DOPO_TUTTO };
        expect(applicaEvento(finale, testuale)).toEqual(finale);
      })
    );
  });

  test('due rientri a meno di 60 s uno dall\'altro registrano una sola sessione', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 * SEC }), (dtMs) => {
        const dopo = applicaTutti(statoIniziale(), [rientro(T0), rientro(T0 + dtMs)]);
        expect(dopo.sessioni).toHaveLength(1);
      })
    );
  });

  test('due partenze a meno di 60 s una dall\'altra non contano interruzioni', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 * SEC }), (dtMs) => {
        const dopo = applicaTutti(statoIniziale(), [partenza(T0), partenza(T0 + dtMs)]);
        expect(dopo.sessione.interruzioni).toBe(0);
      })
    );
  });
});

describe('ripartenze dopo un incastro (proprietà)', () => {
  test('ogni ripartenza a più di 60 s dalla precedente conta un\'interruzione', () => {
    const distanze = fc.array(fc.integer({ min: 61 * SEC, max: 3 * ORA }), { maxLength: 10 });
    fc.assert(
      fc.property(distanze, (gap) => {
        let adesso = T0;
        const ripartenze = gap.map((g) => {
          adesso += g;
          return partenza(adesso);
        });
        const dopo = applicaTutti(statoIniziale(), [partenza(T0), ...ripartenze]);
        expect(dopo.sessione.interruzioni).toBe(gap.length);
      })
    );
  });

  test('il duplicato si misura dall\'ultima partenza accettata, non dalla prima', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 61 * SEC, max: 5 * ORA }),
        fc.integer({ min: 0, max: 60 * SEC }),
        (primo, secondo) => {
          const eventi = [partenza(T0), partenza(T0 + primo), partenza(T0 + primo + secondo)];
          expect(applicaTutti(statoIniziale(), eventi).sessione.interruzioni).toBe(1);
        }
      )
    );
  });

  test('le 4 ore di ritardo si contano dall\'ultima partenza', () => {
    fc.assert(
      fc.property(fc.integer({ min: 61 * SEC, max: 7 * ORA }), (gap) => {
        const eventi = [partenza(T0), partenza(T0 + gap), controllo(T0 + gap + 4 * ORA)];
        expect(applicaTutti(statoIniziale(), eventi).stato).toBe('in_corso');
      })
    );
  });
});

describe('rientro da una sessione aperta (proprietà)', () => {
  // Stati costruiti a mano (non per forza raggiungibili): la proprietà vale per ogni sessione ben formata.
  // Le durate comprendono anche i valori esattamente sui bordi di 2 minuti e di 4 ore.
  const scenario = fc.record({
    nome: fc.constantFrom('in_corso', 'in_ritardo'),
    inizio: fc.integer({ min: 0, max: 1e9 }),
    interruzioni: fc.integer({ min: 0, max: 20 }),
    durataMs: fc.oneof(
      fc.integer({ min: 0, max: 20 * ORA }),
      fc.constantFrom(0, 119999, 120000, 120001, 14399999, 14400000, 14400001)
    ),
    frazionePartenza: fc.double({ min: 0, max: 1, noNaN: true }),
  });
  const rientraDa = (s) => {
    const ultimaPartenza = s.inizio + Math.floor(s.durataMs * s.frazionePartenza);
    const prima = {
      stato: s.nome,
      sessione: { inizio: s.inizio, ultimaPartenza, interruzioni: s.interruzioni },
      ultimoRientro: null,
      sessioni: [],
    };
    const dopo = applicaEvento(prima, rientro(s.inizio + s.durataMs));
    return { dopo, registrata: dopo.sessioni[dopo.sessioni.length - 1] };
  };

  test('un rientro valido riporta sempre lo stato a a_riposo', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        expect(rientraDa(s).dopo.stato).toBe('a_riposo');
      })
    );
  });

  test('l\'esito rispetta le soglie di 2 minuti e di 4 ore', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const atteso = s.durataMs < 120000 ? 'breve' : s.durataMs > 14400000 ? 'lunga' : 'regolare';
        expect(rientraDa(s).registrata.esito).toBe(atteso);
      })
    );
  });

  test('la durata registrata è quella dalla prima partenza, arrotondata per difetto', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        expect(rientraDa(s).registrata.durataS).toBe(Math.floor(s.durataMs / 1000));
      })
    );
  });

  test('la sessione registrata conserva il numero di interruzioni', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        expect(rientraDa(s).registrata.interruzioni).toBe(s.interruzioni);
      })
    );
  });
});

describe('soglie configurabili (proprietà)', () => {
  // Tre valori distinti in ordine crescente: durata minima < ritardo < abbandono.
  const soglieOrdinate = fc
    .uniqueArray(fc.integer({ min: 1, max: 200000 }), { minLength: 3, maxLength: 3 })
    .map((valori) => [...valori].sort((a, b) => a - b))
    .map(([durataMinimaS, ritardoS, abbandonoS]) => ({
      ...CONFIGURAZIONE_PREDEFINITA,
      durataMinimaS,
      ritardoS,
      abbandonoS,
    }));

  test('a esattamente la soglia di ritardo lo stato resta in_corso', () => {
    fc.assert(
      fc.property(soglieOrdinate, (configurazione) => {
        const dopo = applicaEvento(inCorso(T0), controllo(T0 + configurazione.ritardoS * 1000), configurazione);
        expect(dopo.stato).toBe('in_corso');
      })
    );
  });

  test('oltre la soglia di ritardo, entro l\'abbandono, lo stato è in_ritardo', () => {
    fc.assert(
      fc.property(soglieOrdinate, (configurazione) => {
        const dopo = applicaEvento(inCorso(T0), controllo(T0 + configurazione.ritardoS * 1000 + 1), configurazione);
        expect(dopo.stato).toBe('in_ritardo');
      })
    );
  });

  test('a esattamente la soglia di abbandono la sessione resta aperta', () => {
    fc.assert(
      fc.property(soglieOrdinate, (configurazione) => {
        const dopo = applicaEvento(inCorso(T0), controllo(T0 + configurazione.abbandonoS * 1000), configurazione);
        expect(dopo.stato).not.toBe('a_riposo');
      })
    );
  });

  test('oltre la soglia di abbandono la sessione si chiude e lo stato è a_riposo', () => {
    fc.assert(
      fc.property(soglieOrdinate, (configurazione) => {
        const dopo = applicaEvento(inCorso(T0), controllo(T0 + configurazione.abbandonoS * 1000 + 1), configurazione);
        expect(dopo.stato).toBe('a_riposo');
      })
    );
  });
});

describe('creaEvento (proprietà)', () => {
  const oggettoQuasiGiusto = fc.record({
    confidenza: fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.anything()),
    tag_id: fc.oneof(fc.constant(TAG), fc.anything()),
  });
  const topicQualsiasi = fc.oneof(
    fc.constantFrom(TOPIC_PARTENZA, TOPIC_RIENTRO, TOPIC_CONTROLLO),
    fc.string(),
    fc.anything()
  );
  const payloadQualsiasi = fc.oneof(
    fc.anything(),
    fc.string(),
    fc.json(),
    oggettoQuasiGiusto,
    oggettoQuasiGiusto.map(JSON.stringify)
  );
  const adesso = fc.integer({ min: 0, max: 1e12 });

  test('per qualunque topic e payload restituisce null o un evento di tipo valido', () => {
    fc.assert(
      fc.property(topicQualsiasi, payloadQualsiasi, adesso, (topic, payload, t) => {
        const evento = creaEvento(topic, payload, t);
        expect([null, 'partenza', 'rientro', 'controllo']).toContain(evento?.tipo ?? null);
      })
    );
  });

  test('per i topic noti produce sempre l\'evento del tipo corrispondente', () => {
    const coppie = fc.constantFrom(
      [TOPIC_PARTENZA, 'partenza'],
      [TOPIC_RIENTRO, 'rientro'],
      [TOPIC_CONTROLLO, 'controllo']
    );
    fc.assert(
      fc.property(coppie, payloadQualsiasi, adesso, ([topic, tipo], payload, t) => {
        expect(creaEvento(topic, payload, t).tipo).toBe(tipo);
      })
    );
  });
});

describe('messaggi grezzi e stato (proprietà)', () => {
  const oggettoQuasiGiusto = fc.record({
    confidenza: fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.anything()),
    tag_id: fc.oneof(fc.constant(TAG), fc.constant(TAG), fc.anything()),
  });
  const topic = fc.oneof(
    fc.constantFrom(TOPIC_PARTENZA, TOPIC_RIENTRO, TOPIC_CONTROLLO),
    fc.constantFrom(TOPIC_PARTENZA, TOPIC_RIENTRO, TOPIC_CONTROLLO),
    fc.string()
  );
  const payload = fc.oneof(oggettoQuasiGiusto, oggettoQuasiGiusto.map(JSON.stringify), fc.anything(), fc.string());
  const messaggio = fc.record({
    topic,
    payload,
    dtMs: fc.oneof(fc.integer({ min: 0, max: 2 * MIN }), fc.integer({ min: 0, max: 10 * ORA })),
  });
  const applicaMessaggi = (messaggi) => {
    let adesso = T0;
    return messaggi.reduce((corrente, m) => {
      adesso += m.dtMs;
      const evento = creaEvento(m.topic, m.payload, adesso);
      return evento === null ? corrente : applicaEvento(corrente, evento);
    }, statoIniziale());
  };

  test('dopo qualunque sequenza di messaggi la sessione aperta esiste solo se lo stato non è a_riposo', () => {
    fc.assert(
      fc.property(fc.array(messaggio, { maxLength: 40 }), (messaggi) => {
        const finale = applicaMessaggi(messaggi);
        expect(finale.sessione === null).toBe(finale.stato === 'a_riposo');
      })
    );
  });

  test('dopo qualunque sequenza di messaggi lo storico non supera le 20 sessioni', () => {
    fc.assert(
      fc.property(fc.array(messaggio, { maxLength: 40 }), (messaggi) => {
        expect(applicaMessaggi(messaggi).sessioni.length).toBeLessThanOrEqual(20);
      })
    );
  });
});