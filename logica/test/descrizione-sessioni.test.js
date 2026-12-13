const { descriviStato, formattaDurata } = require('../descrizione-sessioni');

const SEC = 1000;
const MIN = 60 * SEC;
const ORA = 60 * MIN;
const T0 = 1_000_000_000;

// --- Stati e sessioni di prova ----------------------------------------------
const stato = (nome, sessione, sessioni = []) => ({ stato: nome, sessione, ultimoRientro: null, sessioni });
const aRiposo = (sessioni) => stato('a_riposo', null, sessioni);
const inCorso = (inizio, interruzioni = 0) =>
  stato('in_corso', { inizio, ultimaPartenza: inizio, interruzioni });
const inRitardo = (inizio, interruzioni = 0) =>
  stato('in_ritardo', { inizio, ultimaPartenza: inizio, interruzioni });
// Sessione chiusa con durata (regolare, breve o lunga).
const sessione = (esito, durataS, interruzioni = 0) => ({
  inizio: T0,
  fine: T0 + durataS * SEC,
  durataS,
  interruzioni,
  esito,
});
const robot = (s, adesso) => descriviStato(s, adesso).robot;
const ultima = (sessioni) => descriviStato(aRiposo(sessioni), T0).ultimaSessione;

describe('formattaDurata', () => {
  test.each([
    [0, 'meno di un minuto'],
    [59, 'meno di un minuto'],
    [59.9, 'meno di un minuto'],
    [60, '1 minuto'],
    [60.9, '1 minuto'],
    [119, '1 minuto'],
    [120, '2 minuti'],
    [3599, '59 minuti'],
    [3600, '1 ora'],
    [3659, '1 ora'],
    [3660, '1 ora e 1 minuto'],
    [3720, '1 ora e 2 minuti'],
    [7200, '2 ore'],
    [9000, '2 ore e 30 minuti'],
    [93600, '26 ore'],
  ])('%p secondi si scrivono "%s"', (secondi, atteso) => {
    expect(formattaDurata(secondi)).toBe(atteso);
  });

  test.each([[-5], [NaN], [Infinity], [undefined], [null], ['120'], [{}]])(
    'il valore non valido %p si scrive "meno di un minuto"',
    (valore) => {
      expect(formattaDurata(valore)).toBe('meno di un minuto');
    }
  );
});

describe('frase sul robot', () => {
  test('a riposo dice "Robot a riposo"', () => {
    expect(robot(aRiposo(), T0)).toBe('Robot a riposo');
  });

  test('a riposo non dipende dallo storico', () => {
    expect(robot(aRiposo([sessione('regolare', 60)]), T0)).toBe('Robot a riposo');
  });

  test.each([
    [0, 'meno di un minuto'],
    [59 * SEC, 'meno di un minuto'],
    [60 * SEC, '1 minuto'],
    [12 * MIN, '12 minuti'],
    [65 * MIN, '1 ora e 5 minuti'],
    [2 * ORA, '2 ore'],
  ])('in_corso da %p ms dice "Robot fuori da %s"', (trascorso, durata) => {
    expect(robot(inCorso(T0), T0 + trascorso)).toBe(`Robot fuori da ${durata}`);
  });

  test.each([
    [1, '1 interruzione'],
    [2, '2 interruzioni'],
    [5, '5 interruzioni'],
  ])('con %p interruzioni aggiunge "(%s)"', (interruzioni, testo) => {
    expect(robot(inCorso(T0, interruzioni), T0 + 12 * MIN)).toBe(`Robot fuori da 12 minuti (${testo})`);
  });

  test.each([[undefined], [-1], [1.5], [NaN], ['2']])(
    'un numero di interruzioni non valido (%p) non viene mostrato',
    (interruzioni) => {
      const prima = stato('in_corso', { inizio: T0, ultimaPartenza: T0, interruzioni });
      expect(robot(prima, T0 + 12 * MIN)).toBe('Robot fuori da 12 minuti');
    }
  );

  test('il tempo fuori si conta dalla prima partenza, non dall\'ultima', () => {
    const prima = stato('in_corso', { inizio: T0, ultimaPartenza: T0 + 50 * MIN, interruzioni: 1 });
    expect(robot(prima, T0 + 65 * MIN)).toBe('Robot fuori da 1 ora e 5 minuti (1 interruzione)');
  });

  test('in_ritardo invita a controllare il giardino', () => {
    expect(robot(inRitardo(T0), T0 + 5 * ORA)).toBe('Robot fuori da 5 ore: in ritardo, controlla il giardino');
  });

  test.each([
    [1, '1 interruzione'],
    [2, '2 interruzioni'],
  ])('in_ritardo con %p interruzioni aggiunge "(%s)" prima dell\'invito', (interruzioni, testo) => {
    expect(robot(inRitardo(T0, interruzioni), T0 + 5 * ORA)).toBe(
      `Robot fuori da 5 ore (${testo}): in ritardo, controlla il giardino`
    );
  });

  test('con l\'orologio indietro scrive "meno di un minuto"', () => {
    expect(robot(inCorso(T0), T0 - 10 * MIN)).toBe('Robot fuori da meno di un minuto');
  });

  test.each([[undefined], [NaN], ['x'], [null]])(
    'con l\'istante corrente non valido (%p) scrive "meno di un minuto"',
    (adesso) => {
      expect(robot(inCorso(T0), adesso)).toBe('Robot fuori da meno di un minuto');
    }
  );

  test.each([
    [undefined],
    [null],
    [42],
    ['a_riposo'],
    [{}],
    [{ stato: 'boh', sessioni: [] }],
    [{ stato: 'in_corso' }],
    [{ stato: 'in_corso', sessione: { inizio: 'x' } }],
  ])('lo stato %p non è disponibile', (valore) => {
    expect(robot(valore, T0)).toBe('Stato del robot non disponibile');
  });
});

describe('frase sull\'ultima sessione', () => {
  test('senza sessioni dice "Nessuna sessione registrata"', () => {
    expect(ultima([])).toBe('Nessuna sessione registrata');
  });

  test.each([[undefined], [null], [42], [{}], [{ sessioni: 'x' }]])(
    'con lo stato %p dice "Nessuna sessione registrata"',
    (valore) => {
      expect(descriviStato(valore, T0).ultimaSessione).toBe('Nessuna sessione registrata');
    }
  );

  test('una sessione regolare dice la durata', () => {
    expect(ultima([sessione('regolare', 2820)])).toBe('Ultima sessione: 47 minuti');
  });

  test.each([
    [1, '1 interruzione'],
    [2, '2 interruzioni'],
  ])('una sessione regolare con %p interruzioni aggiunge "(%s)"', (interruzioni, testo) => {
    expect(ultima([sessione('regolare', 3900, interruzioni)])).toBe(`Ultima sessione: 1 ora e 5 minuti (${testo})`);
  });

  test('una sessione breve segnala la possibile falsa partenza', () => {
    expect(ultima([sessione('breve', 30)])).toBe(
      'Ultima sessione: meno di un minuto (molto breve: possibile falsa partenza)'
    );
  });

  test('una sessione breve con interruzioni le mette prima dell\'annotazione', () => {
    expect(ultima([sessione('breve', 30, 1)])).toBe(
      'Ultima sessione: meno di un minuto (1 interruzione, molto breve: possibile falsa partenza)'
    );
  });

  test('una sessione lunga segnala che è più lunga del normale', () => {
    expect(ultima([sessione('lunga', 18000)])).toBe('Ultima sessione: 5 ore (più lunga del normale)');
  });

  test('una sessione lunga con interruzioni le mette prima dell\'annotazione', () => {
    expect(ultima([sessione('lunga', 18000, 2)])).toBe(
      'Ultima sessione: 5 ore (2 interruzioni, più lunga del normale)'
    );
  });

  test.each([
    [
      'rientro_mancato',
      'Ultima sessione: rientro non rilevato',
      { inizio: T0, interruzioni: 3, esito: 'rientro_mancato' },
    ],
    [
      'inizio_sconosciuto',
      'Ultima sessione: rientro senza partenza rilevata',
      { fine: T0, interruzioni: 0, esito: 'inizio_sconosciuto' },
    ],
    [
      'orologio_incoerente',
      'Ultima sessione: durata non calcolabile (orologio incoerente)',
      { inizio: T0, fine: T0 - SEC, interruzioni: 0, esito: 'orologio_incoerente' },
    ],
  ])('l\'esito %s si scrive "%s"', (_esito, atteso, record) => {
    expect(ultima([record])).toBe(atteso);
  });

  test('legge l\'ultima sessione dello storico', () => {
    expect(ultima([sessione('regolare', 600), sessione('regolare', 2820)])).toBe('Ultima sessione: 47 minuti');
  });

  test.each([[undefined], [-1], [1.5], [NaN], ['2']])(
    'un numero di interruzioni non valido (%p) non viene mostrato',
    (interruzioni) => {
      const record = { inizio: T0, fine: T0 + 600 * SEC, durataS: 600, interruzioni, esito: 'regolare' };
      expect(ultima([record])).toBe('Ultima sessione: 10 minuti');
    }
  );

  test.each([
    [{ esito: 'boh' }],
    [{ esito: 'regolare' }],
    [{ esito: 'regolare', durataS: 'x' }],
    [{ esito: 'breve', durataS: NaN }],
    [{ esito: '__proto__' }],
    [{ esito: 'constructor' }],
    [{}],
    [null],
    [42],
  ])('il record %p non è disponibile', (record) => {
    expect(ultima([record])).toBe('Ultima sessione: dati non disponibili');
  });
});

describe('descriviStato', () => {
  test('le due frasi sono indipendenti: il robot fuori e l\'ultima sessione dello storico', () => {
    const prima = stato('in_corso', { inizio: T0, ultimaPartenza: T0, interruzioni: 0 }, [sessione('regolare', 2820)]);
    expect(descriviStato(prima, T0 + 12 * MIN)).toEqual({
      robot: 'Robot fuori da 12 minuti',
      ultimaSessione: 'Ultima sessione: 47 minuti',
    });
  });

  test('restituisce sempre e solo i campi robot e ultimaSessione', () => {
    expect(Object.keys(descriviStato(aRiposo(), T0)).sort()).toEqual(['robot', 'ultimaSessione']);
  });

  test('non modifica lo stato ricevuto', () => {
    const prima = stato('in_corso', { inizio: T0, ultimaPartenza: T0, interruzioni: 1 }, [sessione('regolare', 600)]);
    const copia = JSON.parse(JSON.stringify(prima));
    descriviStato(prima, T0 + 5 * MIN);
    expect(prima).toEqual(copia);
  });
});