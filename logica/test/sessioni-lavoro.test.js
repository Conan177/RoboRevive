const {
  applicaEvento,
  statoIniziale,
  creaEvento,
  CONFIGURAZIONE_PREDEFINITA,
  TAG_ROBOT,
} = require('../sessioni-lavoro');

// Tempi: gli eventi portano `adesso` in millisecondi (come Date.now()), la
// configurazione è in secondi. Valori scritti in chiaro: sono il contratto dello schema.
const SEC = 1000;
const MIN = 60 * SEC;
const ORA = 60 * MIN;
const T0 = 1_000_000_000;
const TAG = '04A1B2C3';

// --- Costruttori di stati ---------------------------------------------------
const stato = (nome, sessione, extra) => ({
  stato: nome,
  sessione,
  ultimoRientro: null,
  sessioni: [],
  ...extra,
});
const aRiposo = (extra) => stato('a_riposo', null, extra);
const inCorso = (inizio = T0, interruzioni = 0, ultimaPartenza = inizio) =>
  stato('in_corso', { inizio, ultimaPartenza, interruzioni });
const inRitardo = (inizio = T0, interruzioni = 0, ultimaPartenza = inizio) =>
  stato('in_ritardo', { inizio, ultimaPartenza, interruzioni });

// --- Costruttori di eventi --------------------------------------------------
const partenza = (adesso, confidenza = 0.9) => ({ tipo: 'partenza', confidenza, adesso });
const rientro = (adesso, tagId = TAG) => ({ tipo: 'rientro', tagId, adesso });
const controllo = (adesso) => ({ tipo: 'controllo', adesso });
// Per i valori anomali: nessun parametro predefinito, `undefined` resta `undefined`.
const partenzaGrezza = (confidenza) => ({ tipo: 'partenza', confidenza, adesso: T0 });
const rientroGrezzo = (tagId) => ({ tipo: 'rientro', tagId, adesso: T0 + 10 * MIN });

const ultimaSessione = (s) => s.sessioni[s.sessioni.length - 1];
const chiudiDopo = (durataMs, configurazione) =>
  applicaEvento(inCorso(T0), rientro(T0 + durataMs), configurazione);
const conConfigurazione = (modifiche) => ({ ...CONFIGURAZIONE_PREDEFINITA, ...modifiche });
const storicoPieno = () =>
  Array.from({ length: 20 }, (_, i) => ({
    inizio: i,
    fine: i,
    durataS: 0,
    interruzioni: 0,
    esito: 'regolare',
  }));

describe('stato iniziale e costanti', () => {
  test('lo stato iniziale è a_riposo', () => {
    expect(statoIniziale().stato).toBe('a_riposo');
  });

  test('lo stato iniziale non ha una sessione aperta', () => {
    expect(statoIniziale().sessione).toBeNull();
  });

  test('lo stato iniziale non ha un ultimo rientro', () => {
    expect(statoIniziale().ultimoRientro).toBeNull();
  });

  test('lo stato iniziale ha lo storico vuoto', () => {
    expect(statoIniziale().sessioni).toEqual([]);
  });

  test.each([
    ['finestraDuplicatiS', 60],
    ['durataMinimaS', 120],
    ['ritardoS', 14400],
    ['abbandonoS', 43200],
    ['confidenzaMinima', 0.6],
  ])('la configurazione predefinita ha %s = %p', (chiave, valore) => {
    expect(CONFIGURAZIONE_PREDEFINITA[chiave]).toBe(valore);
  });

  test('il tag del robot è 04A1B2C3', () => {
    expect(TAG_ROBOT).toBe('04A1B2C3');
  });
});

describe('evento partenza', () => {
  test('da a_riposo porta a in_corso', () => {
    expect(applicaEvento(aRiposo(), partenza(T0)).stato).toBe('in_corso');
  });

  test.each([
    ['inizio', T0],
    ['ultimaPartenza', T0],
    ['interruzioni', 0],
  ])('da a_riposo la nuova sessione ha %s = %p', (campo, atteso) => {
    expect(applicaEvento(aRiposo(), partenza(T0)).sessione[campo]).toBe(atteso);
  });

  test.each([[0.6], [0.9], [1]])('accetta una partenza con confidenza %p', (confidenza) => {
    expect(applicaEvento(aRiposo(), partenzaGrezza(confidenza)).stato).toBe('in_corso');
  });

  test.each([[0.59], [0], [-0.1], [1.1], [NaN], ['0.9'], [null], [undefined]])(
    'ignora una partenza con confidenza %p',
    (confidenza) => {
      const prima = aRiposo();
      expect(applicaEvento(prima, partenzaGrezza(confidenza))).toEqual(prima);
    }
  );

  test('a esattamente 60 s dall\'ultima partenza è un duplicato e viene ignorata', () => {
    const prima = inCorso(T0);
    expect(applicaEvento(prima, partenza(T0 + 60 * SEC))).toEqual(prima);
  });

  test('il duplicato si misura dall\'ultima partenza, non dalla prima', () => {
    const prima = inCorso(T0, 1, T0 + 30 * MIN);
    expect(applicaEvento(prima, partenza(T0 + 30 * MIN + 30 * SEC))).toEqual(prima);
  });

  test('oltre i 60 s è una ripartenza e conta un\'interruzione', () => {
    expect(applicaEvento(inCorso(T0), partenza(T0 + 60 * SEC + 1)).sessione.interruzioni).toBe(1);
  });

  test('la ripartenza mantiene l\'inizio della sessione', () => {
    expect(applicaEvento(inCorso(T0), partenza(T0 + 10 * MIN)).sessione.inizio).toBe(T0);
  });

  test('la ripartenza aggiorna l\'istante dell\'ultima partenza', () => {
    expect(applicaEvento(inCorso(T0), partenza(T0 + 10 * MIN)).sessione.ultimaPartenza).toBe(T0 + 10 * MIN);
  });

  test('la ripartenza lascia lo stato in_corso', () => {
    expect(applicaEvento(inCorso(T0), partenza(T0 + 10 * MIN)).stato).toBe('in_corso');
  });

  test('la ripartenza da in_ritardo riporta lo stato a in_corso', () => {
    expect(applicaEvento(inRitardo(T0), partenza(T0 + 5 * ORA)).stato).toBe('in_corso');
  });

  test('una seconda ripartenza porta le interruzioni a 2', () => {
    const prima = inCorso(T0, 1, T0 + 10 * MIN);
    expect(applicaEvento(prima, partenza(T0 + 30 * MIN)).sessione.interruzioni).toBe(2);
  });
});

describe('evento rientro da una sessione aperta', () => {
  test('da in_corso porta a a_riposo', () => {
    expect(chiudiDopo(47 * MIN).stato).toBe('a_riposo');
  });

  test('da in_ritardo porta a a_riposo', () => {
    expect(applicaEvento(inRitardo(T0), rientro(T0 + 5 * ORA)).stato).toBe('a_riposo');
  });

  test('chiude la sessione aperta', () => {
    expect(chiudiDopo(47 * MIN).sessione).toBeNull();
  });

  test('registra una sola sessione nello storico', () => {
    expect(chiudiDopo(47 * MIN).sessioni).toHaveLength(1);
  });

  test('registra l\'istante dell\'ultimo rientro', () => {
    expect(chiudiDopo(47 * MIN).ultimoRientro).toBe(T0 + 47 * MIN);
  });

  test.each([
    ['inizio', T0],
    ['fine', T0 + 47 * MIN],
    ['durataS', 2820],
    ['interruzioni', 0],
    ['esito', 'regolare'],
  ])('la sessione registrata ha %s = %p', (campo, atteso) => {
    expect(ultimaSessione(chiudiDopo(47 * MIN))[campo]).toBe(atteso);
  });

  test.each([
    ['119 secondi', 'breve', 119 * SEC],
    ['esattamente 120 secondi', 'regolare', 120 * SEC],
    ['esattamente 4 ore', 'regolare', 4 * ORA],
    ['4 ore e 1 secondo', 'lunga', 4 * ORA + SEC],
  ])('una sessione di %s ha esito %s', (_nome, esito, durataMs) => {
    expect(ultimaSessione(chiudiDopo(durataMs)).esito).toBe(esito);
  });

  test('la durata si misura dalla prima partenza, anche con interruzioni', () => {
    const prima = inCorso(T0, 2, T0 + 40 * MIN);
    expect(ultimaSessione(applicaEvento(prima, rientro(T0 + 50 * MIN))).durataS).toBe(3000);
  });

  test('la sessione registra il numero di interruzioni', () => {
    const prima = inCorso(T0, 2, T0 + 40 * MIN);
    expect(ultimaSessione(applicaEvento(prima, rientro(T0 + 50 * MIN))).interruzioni).toBe(2);
  });

  test('la durata è arrotondata per difetto al secondo', () => {
    expect(ultimaSessione(chiudiDopo(90 * SEC + 500)).durataS).toBe(90);
  });

  test('con l\'orologio indietro l\'esito è orologio_incoerente', () => {
    expect(ultimaSessione(chiudiDopo(-5 * SEC)).esito).toBe('orologio_incoerente');
  });

  test('con l\'orologio indietro la durata non viene registrata', () => {
    expect(ultimaSessione(chiudiDopo(-5 * SEC))).not.toHaveProperty('durataS');
  });

  test.each([['FFFFFFFF'], [''], [null], [undefined], [42]])(
    'ignora un rientro con tag %p',
    (tagId) => {
      const prima = inCorso(T0);
      expect(applicaEvento(prima, rientroGrezzo(tagId))).toEqual(prima);
    }
  );
});

describe('evento rientro a robot già a riposo', () => {
  const sconosciuta = () => applicaEvento(aRiposo({ ultimoRientro: T0 }), rientro(T0 + 5 * MIN));

  test('a esattamente 60 s dall\'ultimo rientro è un duplicato e viene ignorato', () => {
    const prima = aRiposo({ ultimoRientro: T0 });
    expect(applicaEvento(prima, rientro(T0 + 60 * SEC))).toEqual(prima);
  });

  test('oltre i 60 s registra una sessione inizio_sconosciuto', () => {
    const prima = aRiposo({ ultimoRientro: T0 });
    expect(ultimaSessione(applicaEvento(prima, rientro(T0 + 60 * SEC + 1))).esito).toBe('inizio_sconosciuto');
  });

  test('senza rientri precedenti registra una sessione inizio_sconosciuto', () => {
    expect(ultimaSessione(applicaEvento(aRiposo(), rientro(T0))).esito).toBe('inizio_sconosciuto');
  });

  test.each([
    ['esito', 'inizio_sconosciuto'],
    ['fine', T0 + 5 * MIN],
    ['interruzioni', 0],
  ])('la sessione inizio_sconosciuto ha %s = %p', (campo, atteso) => {
    expect(ultimaSessione(sconosciuta())[campo]).toBe(atteso);
  });

  test.each([['inizio'], ['durataS']])('la sessione inizio_sconosciuto non ha il campo %s', (campo) => {
    expect(ultimaSessione(sconosciuta())).not.toHaveProperty(campo);
  });

  test('lo stato resta a_riposo', () => {
    expect(sconosciuta().stato).toBe('a_riposo');
  });

  test('aggiorna l\'istante dell\'ultimo rientro', () => {
    expect(sconosciuta().ultimoRientro).toBe(T0 + 5 * MIN);
  });
});

describe('storico delle sessioni', () => {
  test('non supera mai le 20 sessioni', () => {
    const prima = aRiposo({ sessioni: storicoPieno() });
    expect(applicaEvento(prima, rientro(T0)).sessioni).toHaveLength(20);
  });

  test('quando è pieno scarta la sessione più vecchia', () => {
    const prima = aRiposo({ sessioni: storicoPieno() });
    expect(applicaEvento(prima, rientro(T0)).sessioni[0].inizio).toBe(1);
  });

  test('la sessione più recente è l\'ultima dello storico', () => {
    const prima = aRiposo({ sessioni: storicoPieno() });
    expect(ultimaSessione(applicaEvento(prima, rientro(T0))).fine).toBe(T0);
  });
});

describe('evento controllo', () => {
  const abbandonata = () => applicaEvento(inRitardo(T0, 3), controllo(T0 + 12 * ORA + 1));

  test('a esattamente 4 ore dall\'ultima partenza resta in_corso', () => {
    expect(applicaEvento(inCorso(T0), controllo(T0 + 4 * ORA)).stato).toBe('in_corso');
  });

  test('un millisecondo oltre le 4 ore diventa in_ritardo', () => {
    expect(applicaEvento(inCorso(T0), controllo(T0 + 4 * ORA + 1)).stato).toBe('in_ritardo');
  });

  test('le 4 ore si contano dall\'ultima partenza, non dalla prima', () => {
    const prima = inCorso(T0, 1, T0 + 5 * ORA);
    expect(applicaEvento(prima, controllo(T0 + 9 * ORA)).stato).toBe('in_corso');
  });

  test('da in_ritardo entro le 12 ore lo stato non cambia', () => {
    const prima = inRitardo(T0);
    expect(applicaEvento(prima, controllo(T0 + 8 * ORA))).toEqual(prima);
  });

  test('a esattamente 12 ore dall\'ultima partenza resta in_ritardo', () => {
    expect(applicaEvento(inRitardo(T0), controllo(T0 + 12 * ORA)).stato).toBe('in_ritardo');
  });

  test('oltre le 12 ore da in_ritardo lo stato torna a_riposo', () => {
    expect(abbandonata().stato).toBe('a_riposo');
  });

  test('oltre le 12 ore anche da in_corso lo stato torna a_riposo', () => {
    expect(applicaEvento(inCorso(T0), controllo(T0 + 12 * ORA + 1)).stato).toBe('a_riposo');
  });

  test('la chiusura per abbandono svuota la sessione aperta', () => {
    expect(abbandonata().sessione).toBeNull();
  });

  test.each([
    ['esito', 'rientro_mancato'],
    ['inizio', T0],
    ['interruzioni', 3],
  ])('la sessione abbandonata ha %s = %p', (campo, atteso) => {
    expect(ultimaSessione(abbandonata())[campo]).toBe(atteso);
  });

  test.each([['fine'], ['durataS']])('la sessione abbandonata non ha il campo %s', (campo) => {
    expect(ultimaSessione(abbandonata())).not.toHaveProperty(campo);
  });

  test('la chiusura per abbandono non cambia l\'ultimo rientro', () => {
    const prima = { ...inRitardo(T0), ultimoRientro: T0 - ORA };
    expect(applicaEvento(prima, controllo(T0 + 12 * ORA + 1)).ultimoRientro).toBe(T0 - ORA);
  });

  test('da a_riposo il controllo non cambia niente', () => {
    const prima = aRiposo();
    expect(applicaEvento(prima, controllo(T0 + 100 * ORA))).toEqual(prima);
  });
});

describe('configurazione personalizzata', () => {
  test('la soglia di ritardo si può cambiare', () => {
    const dopo = applicaEvento(inCorso(T0), controllo(T0 + 10 * SEC + 1), conConfigurazione({ ritardoS: 10 }));
    expect(dopo.stato).toBe('in_ritardo');
  });

  test('la soglia di abbandono si può cambiare', () => {
    const dopo = applicaEvento(inRitardo(T0), controllo(T0 + 100 * SEC + 1), conConfigurazione({ abbandonoS: 100 }));
    expect(dopo.stato).toBe('a_riposo');
  });

  test('la finestra dei duplicati si può cambiare', () => {
    const dopo = applicaEvento(inCorso(T0), partenza(T0 + 10 * SEC + 1), conConfigurazione({ finestraDuplicatiS: 10 }));
    expect(dopo.sessione.interruzioni).toBe(1);
  });

  test('la durata minima si può cambiare', () => {
    expect(ultimaSessione(chiudiDopo(30 * SEC, conConfigurazione({ durataMinimaS: 10 }))).esito).toBe('regolare');
  });

  test('la confidenza minima si può cambiare', () => {
    const prima = aRiposo();
    expect(applicaEvento(prima, partenza(T0, 0.8), conConfigurazione({ confidenzaMinima: 0.9 }))).toEqual(prima);
  });
});

describe('robustezza', () => {
  test('un evento di tipo sconosciuto lascia lo stato invariato', () => {
    const prima = inCorso(T0);
    expect(applicaEvento(prima, { tipo: 'boh', adesso: T0 })).toEqual(prima);
  });

  test('non modifica lo stato ricevuto', () => {
    const prima = inCorso(T0);
    const copia = JSON.parse(JSON.stringify(prima));
    applicaEvento(prima, rientro(T0 + MIN));
    expect(prima).toEqual(copia);
  });

  test('non modifica lo storico ricevuto', () => {
    const prima = aRiposo({ sessioni: storicoPieno() });
    const copia = JSON.parse(JSON.stringify(prima.sessioni));
    applicaEvento(prima, rientro(T0));
    expect(prima.sessioni).toEqual(copia);
  });
});

describe('creaEvento', () => {
  const TOPIC_PARTENZA = 'tagliaerba/robot/partenza-rilevata';
  const TOPIC_NFC = 'tagliaerba/base/nfc-rilevato';
  const ANOMALI = [[null], [undefined], [42], ['non json'], ['null'], [[]], [true]];

  test('dal topic della partenza crea un evento partenza', () => {
    const payload = { confidenza: 0.87, timestamp: '2026-09-07T10:30:00Z' };
    expect(creaEvento(TOPIC_PARTENZA, payload, T0)).toEqual({ tipo: 'partenza', confidenza: 0.87, adesso: T0 });
  });

  test('dal topic nfc crea un evento rientro', () => {
    const payload = { tag_id: TAG, timestamp: '2026-09-07T10:30:00Z' };
    expect(creaEvento(TOPIC_NFC, payload, T0)).toEqual({ tipo: 'rientro', tagId: TAG, adesso: T0 });
  });

  test('dal topic controllo crea un evento controllo', () => {
    expect(creaEvento('controllo', undefined, T0)).toEqual({ tipo: 'controllo', adesso: T0 });
  });

  test('accetta il payload come stringa JSON', () => {
    expect(creaEvento(TOPIC_NFC, '{"tag_id":"04A1B2C3"}', T0).tagId).toBe(TAG);
  });

  test.each([['tagliaerba/base/ambiente'], ['tagliaerba/gateway/status'], [''], [undefined], [null], [42]])(
    'un topic %p non crea nessun evento',
    (topic) => {
      expect(creaEvento(topic, { tag_id: TAG }, T0)).toBeNull();
    }
  );

  test.each(ANOMALI)('il payload %p non fa lanciare eccezioni sulla partenza', (payload) => {
    expect(() => creaEvento(TOPIC_PARTENZA, payload, T0)).not.toThrow();
  });

  test.each(ANOMALI)('una partenza con payload %p ha confidenza undefined', (payload) => {
    expect(creaEvento(TOPIC_PARTENZA, payload, T0).confidenza).toBeUndefined();
  });

  test.each(ANOMALI)('il payload %p non fa lanciare eccezioni sul rientro', (payload) => {
    expect(() => creaEvento(TOPIC_NFC, payload, T0)).not.toThrow();
  });

  test.each(ANOMALI)('un rientro con payload %p ha tagId undefined', (payload) => {
    expect(creaEvento(TOPIC_NFC, payload, T0).tagId).toBeUndefined();
  });
});