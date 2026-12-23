/* Job alert: la pagina. Nessuna libreria esterna.
 *
 * Regole di sicurezza di questo file:
 *  - il testo di annunci e giudizi è un dato non fidato: entra nella pagina solo con textContent;
 *  - un link si crea solo se l'indirizzo inizia con http:// o https://;
 *  - i dati cifrati si aprono nel browser con WebCrypto (PBKDF2-SHA256 + AES-GCM): la password non esce da qui.
 */
(function () {
  'use strict';

  var PREFISSO = 'jobalert.';
  var CONTESTO_CIFRA = 'job-alert-sito-v1';          // uguale a costruisci.py
  var STATI = ['salvata', 'candidata', 'scartata'];
  var GRUPPI = [['novita', 'Novità'], ['ancora_aperte', 'Ancora aperte'], ['chiuse', 'Chiuse']];
  var VISTE = { da_vedere: 'Da vedere', salvate: 'Salvate', candidate: 'Candidature', scartate: 'Scartate da te' };
  var MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  var LINGUE = { english: 'inglese', italian: 'italiano', french: 'francese', spanish: 'spagnolo', german: 'tedesco',
                 portuguese: 'portoghese', dutch: 'olandese' };
  var NASCOSTE = {
    regole: ['scartate dalle regole', 'Scartate dalle regole (lingua, anni di esperienza, sponsorship)'],
    sede: ['con il posto fuori dai paesi del profilo', 'Posto fuori dai paesi del profilo'],
    eta: ['con l\'annuncio aperto da più di 6 mesi', 'Annuncio aperto da più di 6 mesi'],
    claude: ['nascoste da Claude dopo la lettura', 'Nascoste da Claude dopo la lettura']
  };
  var GIORNI_NUOVA = 7;
  var PASSO = 30;                                    // schede disegnate per volta

  var S = {
    busta: null, dati: null, profilo: '', stati: Object.create(null),
    vista: 'da_vedere', gruppo: 'novita', scegliGruppo: true,
    filtri: { paese: '', categoria: '', nuove: false, lette: false, testo: '' },
    ordine: 'priorita', nascosteAperte: false, quante: PASSO
  };

  // --- memoria del browser --------------------------------------------------------------------------
  function memoria(chiave) {
    try { return window.localStorage.getItem(PREFISSO + chiave); } catch (e) { return null; }
  }
  function ricorda(chiave, valore) {
    try {
      if (valore === null) window.localStorage.removeItem(PREFISSO + chiave);
      else window.localStorage.setItem(PREFISSO + chiave, valore);
      return true;
    } catch (e) { return false; }
  }

  // Il tema si applica subito, prima che la pagina sia disegnata.
  var temaScelto = memoria('tema');
  if (temaScelto === 'chiaro' || temaScelto === 'scuro') document.documentElement.setAttribute('data-tema', temaScelto);

  // Gli errori si contano sulla pagina: li legge la prova automatica.
  var errori = 0;
  function segnaErrore() {
    errori += 1;
    if (document.body) document.body.setAttribute('data-errori', String(errori));
  }
  window.addEventListener('error', segnaErrore);
  window.addEventListener('unhandledrejection', segnaErrore);

  // --- piccoli aiuti --------------------------------------------------------------------------------
  function $(id) { return document.getElementById(id); }

  function el(tag, classe, testo) {
    var n = document.createElement(tag);
    if (classe) n.className = classe;
    if (testo !== undefined && testo !== null) n.textContent = String(testo);
    return n;
  }

  var SVG = 'http://www.w3.org/2000/svg';
  function icona(nome) {                      // nome: solo le costanti di questo file
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('class', 'icona');
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(SVG, 'use');
    u.setAttribute('href', '#i-' + nome);
    s.appendChild(u);
    return s;
  }

  function svuota(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function mostra(n, si) { n.hidden = !si; }
  function testo(v) { return typeof v === 'string' ? v : (v === null || v === undefined ? '' : String(v)); }
  function elenco(v) { return Array.isArray(v) ? v : []; }
  function numero(n) { return Number(n || 0).toLocaleString('it-IT'); }
  function piatto(t) { return testo(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function plurale(n, uno, tanti) { return numero(n) + ' ' + (n === 1 ? uno : tanti); }
  function ha(oggetto, chiave) { return !!oggetto && Object.prototype.hasOwnProperty.call(oggetto, chiave); }
  /** Il nome scritto in una mappa (categorie, paesi, lingue); se manca, la chiave così com'è. */
  function nomeDi(mappa, chiave) { return ha(mappa, chiave) && typeof mappa[chiave] === 'string' ? mappa[chiave] : testo(chiave); }

  /** L'indirizzo, solo se è http o https. Altrimenti stringa vuota: niente link. */
  function linkSicuro(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return '';
    try {
      var u = new URL(url);
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
    } catch (e) { return ''; }
  }

  function ancora(url, classe) {
    var a = el('a', classe);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function dataBreve(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(testo(iso));
    if (!m) return '';
    return Number(m[3]) + ' ' + MESI[Number(m[2]) - 1] + ' ' + m[1];
  }

  function dataOra(iso) {
    var d = new Date(testo(iso));
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit',
                                                minute: '2-digit', timeZone: 'Europe/Rome' }).format(d);
    } catch (e) { return d.toLocaleString('it-IT'); }
  }

  function giorniDa(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(testo(iso));
    if (!m) return null;
    var allora = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var ora = new Date();
    return Math.round((Date.UTC(ora.getFullYear(), ora.getMonth(), ora.getDate()) - allora) / 86400000);
  }

  function uscita(giorni) {
    if (giorni === null || giorni === undefined) return 'Data di uscita non indicata';
    if (giorni <= 0) return 'Uscita oggi';
    if (giorni === 1) return 'Uscita ieri';
    return 'Uscita da ' + numero(giorni) + ' giorni';
  }

  // --- avvisi ---------------------------------------------------------------------------------------
  var orologioAvviso = null;
  function avvisoBreve(messaggio, annulla) {
    var riquadro = $('avviso-breve'), bottone = $('avviso-breve-annulla');
    $('avviso-breve-testo').textContent = messaggio;
    mostra(bottone, !!annulla);
    bottone.onclick = annulla ? function () { mostra(riquadro, false); annulla(); } : null;
    mostra(riquadro, true);
    clearTimeout(orologioAvviso);
    orologioAvviso = setTimeout(function () { mostra(riquadro, false); }, annulla ? 7000 : 4500);
  }

  function mostraAvviso(titolo, messaggio) {
    mostra($('vista-accesso'), false);
    mostra($('vista-sito'), false);
    $('avviso-titolo').textContent = titolo;
    $('avviso-testo').textContent = messaggio;
    mostra($('vista-avviso'), true);
    document.body.setAttribute('data-stato', 'errore');
  }

  // --- tema -----------------------------------------------------------------------------------------
  function temaAttuale() {
    var forzato = document.documentElement.getAttribute('data-tema');
    if (forzato) return forzato;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro';
  }
  function cambiaTema() {
    var nuovo = temaAttuale() === 'scuro' ? 'chiaro' : 'scuro';
    document.documentElement.setAttribute('data-tema', nuovo);
    ricorda('tema', nuovo);
  }

  // --- dati cifrati ---------------------------------------------------------------------------------
  function daBase64(t) {
    var b = window.atob(t), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }

  function derivaChiave(busta, password) {
    var bytes = new TextEncoder().encode(password.normalize('NFC').trim());
    return window.crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return window.crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: daBase64(busta.kdf.sale), iterations: busta.kdf.giri },
        base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    });
  }

  function decifra(busta, chiave) {
    return window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: daBase64(busta.cifra.iv), additionalData: new TextEncoder().encode(CONTESTO_CIFRA) },
      chiave, daBase64(busta.testo)
    ).then(function (chiaro) { return JSON.parse(new TextDecoder().decode(chiaro)); });
  }

  // La chiave ricordata sta in IndexedDB come chiave non estraibile: si può usare, non leggere.
  function archivio(modo, azione) {
    return new Promise(function (ok, no) {
      var richiesta;
      try { richiesta = window.indexedDB.open('jobalert', 1); } catch (e) { no(e); return; }
      richiesta.onupgradeneeded = function () { richiesta.result.createObjectStore('chiavi'); };
      richiesta.onerror = function () { no(richiesta.error); };
      richiesta.onsuccess = function () {
        var db = richiesta.result, risposta;
        try {
          var tx = db.transaction('chiavi', modo);
          risposta = azione(tx.objectStore('chiavi'));
          tx.oncomplete = function () { db.close(); ok(risposta ? risposta.result : undefined); };
          tx.onerror = tx.onabort = function () { db.close(); no(tx.error); };
        } catch (e) { db.close(); no(e); }
      };
    });
  }
  function chiaveRicordata(sale) {
    return archivio('readonly', function (s) { return s.get('chiave'); })
      .then(function (v) { return v && v.sale === sale && v.chiave ? v.chiave : null; })
      .catch(function () { return null; });
  }
  function ricordaChiave(sale, chiave) {
    return archivio('readwrite', function (s) { return s.put({ sale: sale, chiave: chiave }, 'chiave'); })
      .then(function () { return true; }).catch(function () { return false; });
  }
  function dimenticaChiave() {
    return archivio('readwrite', function (s) { return s.delete('chiave'); }).catch(function () {});
  }

  function bustaValida(b) {
    return b && b.kdf && b.cifra && typeof b.testo === 'string' && typeof b.kdf.sale === 'string' &&
      typeof b.cifra.iv === 'string' && Number.isInteger(b.kdf.giri) && b.kdf.giri >= 100000 && b.kdf.giri <= 10000000;
  }

  function mostraAccesso() {
    mostra($('vista-sito'), false);
    mostra($('vista-avviso'), false);
    mostra($('vista-accesso'), true);
    document.body.setAttribute('data-stato', 'chiuso');
    try { $('password').focus({ preventScroll: true }); } catch (e) { /* non importa */ }
  }

  function preparaAccesso(busta) {
    var modulo = $('modulo-accesso'), campo = $('password'), bottone = $('apri'), errore = $('accesso-errore');
    modulo.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!campo.value) return;
      var vuoleRicordare = $('ricorda').checked;
      bottone.disabled = true;
      bottone.textContent = 'Apro i dati…';
      mostra(errore, false);
      var chiave;
      derivaChiave(busta, campo.value)
        .then(function (k) { chiave = k; return decifra(busta, k); })
        .then(function (dati) { return { dati: dati }; }, function () { return null; })
        .then(function (aperto) {
          bottone.disabled = false;
          bottone.textContent = 'Apri';
          if (!aperto) {                       // AES-GCM rifiuta tutto ciò che non è stato cifrato con questa chiave
            errore.textContent = 'Password non corretta.';
            mostra(errore, true);
            campo.select();
            return null;
          }
          campo.value = '';
          var poi = vuoleRicordare ? ricordaChiave(busta.kdf.sale, chiave) : dimenticaChiave();
          return poi.then(function (riuscito) {
            avvia(aperto.dati);
            if (vuoleRicordare && riuscito === false) avvisoBreve('Questo browser non permette di ricordare la chiave.');
          });
        });
    });
    $('chiudi').addEventListener('click', function () {
      dimenticaChiave().then(function () { window.location.reload(); });
    });
    chiaveRicordata(busta.kdf.sale).then(function (chiave) {
      if (!chiave) { mostraAccesso(); return; }
      decifra(busta, chiave).then(avvia, function () { dimenticaChiave(); mostraAccesso(); });
    });
  }

  // --- stato dato dalla persona ---------------------------------------------------------------------
  function leggiStati(profilo) {
    var stati = Object.create(null);
    try {
      var o = JSON.parse(memoria('stati.' + profilo) || '{}');
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        Object.keys(o).forEach(function (uid) { if (o[uid] && typeof o[uid] === 'object') stati[uid] = o[uid]; });
      }
    } catch (e) { /* memoria rotta: si riparte da zero */ }
    return stati;
  }
  function scriviStati() { return ricorda('stati.' + S.profilo, JSON.stringify(S.stati)); }

  function statoAnnuncio(a) {
    var locale = ha(S.stati, a.uid) ? S.stati[a.uid] : null;
    if (locale && typeof locale.s === 'string') return STATI.indexOf(locale.s) >= 0 ? locale.s : '';
    return STATI.indexOf(a.stato_persona) >= 0 ? a.stato_persona : '';
  }
  /** Lo stato di una scheda: candidata vince su salvata, salvata su scartata. */
  function statoScheda(c) {
    var visti = Object.create(null);
    elenco(c.annunci).forEach(function (a) { visti[statoAnnuncio(a)] = true; });
    if (visti.candidata) return 'candidata';
    if (visti.salvata) return 'salvata';
    if (visti.scartata) return 'scartata';
    return '';
  }

  function cambiaStato(c, voluto) {
    var prima = elenco(c.annunci).map(function (a) {
      return [a.uid, ha(S.stati, a.uid) ? S.stati[a.uid] : undefined];
    });
    var nuovo = statoScheda(c) === voluto ? '' : voluto;
    var adesso = new Date().toISOString();
    elenco(c.annunci).forEach(function (a) { S.stati[a.uid] = { s: nuovo, t: adesso }; });
    var salvato = scriviStati();
    disegna();
    if (!salvato) { avvisoBreve('Questo browser non permette di salvare: la scelta vale solo finché la pagina resta aperta.'); return; }
    var frasi = { salvata: 'Salvata. La trovi in «Salvate».', candidata: 'Segnata come candidatura.', scartata: 'Scartata.', '': 'Scelta tolta.' };
    avvisoBreve(frasi[nuovo], function () {
      prima.forEach(function (coppia) {
        if (coppia[1] === undefined) delete S.stati[coppia[0]]; else S.stati[coppia[0]] = coppia[1];
      });
      scriviStati();
      disegna();
    });
  }

  function esporta() {
    var p = profilo();
    var stati = {};
    Object.keys(S.stati).forEach(function (uid) {
      var v = S.stati[uid];
      if (v && typeof v.s === 'string') stati[uid] = { stato: v.s, quando: testo(v.t) };
    });
    var oggi = new Date().toISOString();
    var file = { tipo: 'job-alert-stato', versione: 1, profilo: p.id, esportato_il: oggi, stati: stati };
    var blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
    var a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'job-alert-stato-' + p.id + '-' + oggi.slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    avvisoBreve('Esportate ' + plurale(Object.keys(stati).length, 'scelta', 'scelte') + ' di ' + p.nome + '.');
  }

  function importa(contenuto) {
    var file;
    try { file = JSON.parse(contenuto); } catch (e) { file = null; }
    if (!file || file.tipo !== 'job-alert-stato' || !file.stati || typeof file.stati !== 'object' || Array.isArray(file.stati)) {
      avvisoBreve('Questo file non è un\'esportazione di questo sito.');
      return;
    }
    if (file.profilo !== S.profilo) {
      avvisoBreve('Questo file è di un altro profilo: scegli quel profilo in alto e riprova.');
      return;
    }
    var presi = 0;
    Object.keys(file.stati).forEach(function (uid) {
      var v = file.stati[uid];
      if (!/^[0-9a-f]{8,64}$/i.test(uid) || !v || typeof v !== 'object') return;
      if (v.stato !== '' && STATI.indexOf(v.stato) < 0) return;
      var quando = testo(v.quando);
      var qui = ha(S.stati, uid) ? S.stati[uid] : null;
      if (qui && testo(qui.t) >= quando) return;            // qui c'è una scelta più recente: resta quella
      S.stati[uid] = { s: v.stato, t: quando };
      presi += 1;
    });
    scriviStati();
    disegna();
    avvisoBreve('Importate ' + plurale(presi, 'scelta', 'scelte') + '.');
  }

  // --- profilo, viste e filtri ----------------------------------------------------------------------
  function profilo() {
    var trovati = S.dati.profili.filter(function (p) { return p.id === S.profilo; });
    return trovati[0] || S.dati.profili[0];
  }
  function schedeDi(p, gruppo) { return p.giro ? elenco((p.giro.gruppi || {})[gruppo]) : []; }
  function nuova(c) { return typeof c.giorni === 'number' && c.giorni <= GIORNI_NUOVA; }

  function conta(p) {
    var n = { da_vedere: 0, recenti: 0, salvate: 0, candidate: 0, scartate: 0 };
    GRUPPI.forEach(function (g) {
      schedeDi(p, g[0]).forEach(function (c) {
        var s = statoScheda(c);
        if (s === 'salvata') n.salvate += 1;
        else if (s === 'candidata') n.candidate += 1;
        else if (s === 'scartata') n.scartate += 1;
        else if (g[0] !== 'chiuse') { n.da_vedere += 1; if (nuova(c)) n.recenti += 1; }
      });
    });
    return n;
  }

  function nellaVista(c) {
    var s = statoScheda(c);
    if (S.vista === 'salvate') return s === 'salvata';
    if (S.vista === 'candidate') return s === 'candidata';
    if (S.vista === 'scartate') return s === 'scartata';
    return s === '';
  }

  function passaFiltri(c) {
    var f = S.filtri;
    if (f.paese && elenco(c.paesi).indexOf(f.paese) < 0) return false;
    if (f.categoria && c.categoria !== f.categoria) return false;
    if (f.nuove && !nuova(c)) return false;
    if (f.lette && !c.giudizio) return false;
    if (f.testo) {
      var parole = f.testo.split(/\s+/);
      for (var i = 0; i < parole.length; i++) if (parole[i] && c._cerca.indexOf(parole[i]) < 0) return false;
    }
    return true;
  }

  function ordina(lista) {
    var l = lista.slice();
    var priorita = function (c) { return typeof c.priorita === 'number' ? c.priorita : -1; };
    if (S.ordine === 'recenti') {
      var giorni = function (c) { return typeof c.giorni === 'number' ? c.giorni : 1e9; };
      l.sort(function (a, b) { return (giorni(a) - giorni(b)) || (priorita(b) - priorita(a)); });
    } else if (S.ordine === 'compatibilita') {
      var voto = function (c) { return c.giudizio && typeof c.giudizio.compatibilita === 'number' ? c.giudizio.compatibilita : -1; };
      l.sort(function (a, b) { return (voto(b) - voto(a)) || (priorita(b) - priorita(a)); });
    }
    return l;                                 // 'priorita': l'ordine dei dati, già per priorità
  }

  function filtriAttivi() {
    var f = S.filtri;
    return (f.paese ? 1 : 0) + (f.categoria ? 1 : 0) + (f.nuove ? 1 : 0) + (f.lette ? 1 : 0);
  }

  function azzeraFiltri() {
    S.filtri = { paese: '', categoria: '', nuove: false, lette: false, testo: '' };
    S.ordine = 'priorita';
    $('cerca').value = '';
    $('f-ordine').value = 'priorita';
  }

  /** Dopo un cambio di vista, gruppo o filtro: l'elenco riparte dalle prime schede. */
  function ridisegna() {
    S.quante = PASSO;
    disegna();
  }

  function cambiaProfilo(id) {
    S.profilo = id;
    ricorda('profilo', id);
    S.stati = leggiStati(id);
    S.vista = 'da_vedere';
    S.gruppo = 'novita';
    S.scegliGruppo = true;
    S.nascosteAperte = false;
    azzeraFiltri();
    disegnaFiltri();
    ridisegna();
  }

  // --- disegno: parti fisse -------------------------------------------------------------------------
  function disegnaProfili() {
    var barra = $('profili');
    svuota(barra);
    S.dati.profili.forEach(function (p) {
      var b = el('button', null, p.nome);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(p.id === S.profilo));
      b.addEventListener('click', function () { if (p.id !== S.profilo) { cambiaProfilo(p.id); disegnaProfili(); } });
      barra.appendChild(b);
    });
    mostra(barra, S.dati.profili.length > 1);
  }

  function disegnaFiltri() {
    var p = profilo(), paesi = Object.create(null), categorie = Object.create(null);
    GRUPPI.forEach(function (g) {
      schedeDi(p, g[0]).forEach(function (c) {
        elenco(c.paesi).forEach(function (x) { paesi[x] = true; });
        categorie[c.categoria] = (categorie[c.categoria] || 0) + 1;
      });
    });
    var nomiPaesi = S.dati.paesi || {}, nomiCategorie = S.dati.categorie || {};

    var scelte = $('f-paese');
    svuota(scelte);
    [''].concat(Object.keys(nomiPaesi).filter(function (x) { return paesi[x]; }),
                Object.keys(paesi).filter(function (x) { return !ha(nomiPaesi, x); }).sort()).forEach(function (codice) {
      var b = el('button', null, codice ? nomeDi(nomiPaesi, codice) : 'Tutti');
      b.type = 'button';
      b.setAttribute('data-paese', codice);
      b.addEventListener('click', function () { S.filtri.paese = codice; ridisegna(); });
      scelte.appendChild(b);
    });

    var tendina = $('f-categoria');
    svuota(tendina);
    var tutte = el('option', null, 'Tutte');
    tutte.value = '';
    tendina.appendChild(tutte);
    Object.keys(categorie).sort(function (a, b) { return categorie[b] - categorie[a]; }).forEach(function (codice) {
      var o = el('option', null, nomeDi(nomiCategorie, codice) + ' (' + numero(categorie[codice]) + ')');
      o.value = codice;
      tendina.appendChild(o);
    });
  }

  function disegnaTestata(p) {
    var giro = p.giro;
    mostra($('giro'), !!giro);
    if (!giro) return;
    var quando = $('giro-quando');
    quando.textContent = dataOra(giro.generato_il) || dataBreve(giro.data);
    quando.setAttribute('datetime', testo(giro.generato_il || giro.data));
    var eta = giorniDa(giro.data);
    var frase = eta === null ? '' : (eta <= 0 ? 'oggi' : (eta === 1 ? 'ieri' : numero(eta) + ' giorni fa'));
    $('giro-eta').textContent = frase ? '· ' + frase : '';
    $('giro-punto').className = 'punto' + (eta !== null && eta >= 2 ? ' vecchio' : '');
  }

  function disegnaPiede(p) {
    var parti = [];
    var giro = p.giro;
    if (giro) {
      var f = giro.fonti || {};
      var frase = 'Giro n. ' + numero(giro.numero) + ' del ' + dataBreve(giro.data);
      if (f.portali) {
        frase += ': ' + numero(f.portali.riusciti) + ' portali letti su ' + numero(f.portali.in_programma);
        var falliti = elenco(f.portali.falliti);
        if (falliti.length) frase += ' (non letti: ' + falliti.join(', ') + ')';
        frase += ', ' + numero(f.portali.annunci) + ' annunci, ' + numero(f.portali.nel_perimetro) + ' nel perimetro';
      }
      parti.push(frase + '.');
    }
    if (S.dati.costruito_il) parti.push('Sito costruito il ' + dataOra(S.dati.costruito_il) + '.');
    $('piede-giro').textContent = parti.join(' ');
  }

  // --- disegno: una scheda --------------------------------------------------------------------------
  function riga(lista, nomeIcona, contenuto, classe) {
    var li = el('li', classe || null);
    li.appendChild(icona(nomeIcona));
    if (typeof contenuto === 'string') li.appendChild(el('span', null, contenuto)); else li.appendChild(contenuto);
    lista.appendChild(li);
  }

  function avviso(colore, nomeIcona, grassetto, frase) {
    var p = el('p', 'avviso ' + colore);
    p.appendChild(icona(nomeIcona));
    var corpo = el('span');
    corpo.appendChild(el('b', null, grassetto));
    corpo.appendChild(document.createTextNode(' ' + frase));
    p.appendChild(corpo);
    return p;
  }

  function disegnaSedi(c) {
    var sedi = elenco(c.sedi), span = el('span');
    var dentro = sedi.filter(function (s) { return s.dentro; }).map(function (s) { return testo(s.testo); });
    var fuori = sedi.filter(function (s) { return !s.dentro; }).map(function (s) { return testo(s.testo); });
    if (!sedi.length) { span.textContent = 'Sede non indicata'; return span; }
    span.appendChild(document.createTextNode(dentro.length ? dentro.join(' · ') : fuori.slice(0, 4).join(' · ')));
    if (dentro.length && fuori.length) {
      var altre = fuori.length > 4 ? fuori.slice(0, 4).join(', ') + ' e altre ' + (fuori.length - 4) : fuori.join(', ');
      span.appendChild(el('span', 'sede-fuori', ' (anche: ' + altre + ')'));
    }
    return span;
  }

  function disegnaVoto(voto) {
    var v = Math.max(0, Math.min(100, Math.round(Number(voto) || 0)));
    var scatola = el('div', 'voto ' + (v >= 70 ? 'alto' : (v >= 50 ? 'medio' : 'basso')));
    scatola.setAttribute('role', 'img');
    scatola.setAttribute('aria-label', 'Compatibilità ' + v + ' su 100');
    var svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 62 62');
    var giro = 2 * Math.PI * 26;
    [['pista', giro], ['arco', giro * v / 100]].forEach(function (parte) {
      var cerchio = document.createElementNS(SVG, 'circle');
      cerchio.setAttribute('class', parte[0]);
      cerchio.setAttribute('cx', '31');
      cerchio.setAttribute('cy', '31');
      cerchio.setAttribute('r', '26');
      cerchio.setAttribute('stroke-dasharray', parte[1].toFixed(1) + ' ' + giro.toFixed(1));
      svg.appendChild(cerchio);
    });
    scatola.appendChild(svg);
    scatola.appendChild(el('span', 'voto-numero', v));
    return scatola;
  }

  function frasePriorita(c) {
    var pezzi = c.pezzi || {};
    if (typeof c.priorita !== 'number') return '';
    if (typeof pezzi.claude === 'number') {
      return 'Priorità ' + c.priorita + ' su 100: recenza ' + (pezzi.recenza || 0) + ' più il 70% del voto (' + pezzi.claude + ').';
    }
    if (typeof pezzi.stima_scontata === 'number') {
      return 'Priorità ' + c.priorita + ' su 100: recenza ' + (pezzi.recenza || 0) + ' più una stima dalle regole (' + pezzi.stima_scontata + ').';
    }
    return 'Priorità ' + c.priorita + ' su 100.';
  }

  function disegnaGiudizio(c) {
    var g = c.giudizio;
    if (!g) {
      var vuoto = el('p', 'non-letta');
      vuoto.appendChild(icona('claude'));
      vuoto.appendChild(el('span', null, 'Non ancora letta da Claude. ' + frasePriorita(c)));
      return vuoto;
    }
    var blocco = el('section', 'giudizio');
    blocco.appendChild(disegnaVoto(g.compatibilita));
    var testa = el('p', 'giudizio-testa');
    testa.appendChild(icona('claude'));
    testa.appendChild(el('span', null, 'Compatibilità con il CV, secondo Claude'));
    blocco.appendChild(testa);
    blocco.appendChild(el('p', 'giudizio-motivo', testo(g.motivo_it) || 'Claude non ha scritto un motivo.'));
    var favore = elenco(g.a_favore), contro = elenco(g.contro);
    if (favore.length || contro.length) {
      var punti = el('div', 'punti');
      [['favore', 'A favore', favore, 'piu'], ['contro', 'Contro', contro, 'meno']].forEach(function (parte) {
        if (!parte[2].length) return;
        var colonna = el('div', parte[0]);
        colonna.appendChild(el('h3', null, parte[1]));
        var lista = el('ul');
        parte[2].forEach(function (frase) {
          var li = el('li');
          li.appendChild(icona(parte[3]));
          li.appendChild(el('span', null, testo(frase)));
          lista.appendChild(li);
        });
        colonna.appendChild(lista);
        punti.appendChild(colonna);
      });
      blocco.appendChild(punti);
    }
    var nota = frasePriorita(c);
    if (nota) blocco.appendChild(el('p', 'giudizio-nota', nota));
    return blocco;
  }

  function disegnaAvvisi(c, giro) {
    var avvisi = el('div', 'avvisi');
    if (c.sede_tipo === 'a_scelta') {
      avvisi.appendChild(avviso('ambra', 'avviso', 'Sede a scelta.',
        'L\'annuncio elenca anche sedi fuori dai paesi del profilo: controlla dove è davvero il posto.'));
    }
    if (c.uk) {
      var coda = c.dubbio_sponsorship ? ' L\'annuncio non parla di visto.' : '';
      var sponsor = c.sponsor;
      if (sponsor && sponsor.tipo === 'esatto') {
        avvisi.appendChild(avviso('verde', 'scudo', 'Visto per il Regno Unito.',
          'Il datore ha la licenza di sponsor (nel registro: «' + testo(sponsor.nome_registro) +
          '»). Non è detto che la usi per questo ruolo.' + coda));
      } else if (sponsor) {
        avvisi.appendChild(avviso('ambra', 'scudo', 'Visto per il Regno Unito.',
          'Nel registro degli sponsor c\'è un nome simile, «' + testo(sponsor.nome_registro) +
          '»: va controllato che sia lo stesso datore.' + coda));
      } else if (giro.registro_sponsor) {
        avvisi.appendChild(avviso('grigio', 'scudo', 'Visto per il Regno Unito.',
          'Datore non trovato nel registro degli sponsor: il nome legale può essere diverso dal marchio.' + coda));
      } else if (coda) {
        avvisi.appendChild(avviso('grigio', 'scudo', 'Visto per il Regno Unito.', coda.trim()));
      }
    }
    var dubbi = elenco(c.dubbi);
    if (dubbi.length) avvisi.appendChild(avviso('grigio', 'info', 'Da controllare.', dubbi.map(testo).join('; ') + '.'));
    return avvisi.firstChild ? avvisi : null;
  }

  function disegnaScheda(c, gruppo, giro) {
    var stato = statoScheda(c);
    var scheda = el('article', 'scheda');
    scheda.setAttribute('data-id', testo(c.id));

    var testa = el('header', 'scheda-testa');
    var datore = el('div', 'scheda-datore');
    datore.appendChild(el('span', 'datore', testo(c.datore) || 'Datore non indicato'));
    datore.appendChild(el('span', 'etichetta', nomeDi(S.dati.categorie, c.categoria)));
    if (c.riaperta) datore.appendChild(el('span', 'etichetta ambra', 'Riaperta'));
    if (gruppo === 'chiuse') datore.appendChild(el('span', 'etichetta chiusa', c.chiusa_il ? 'Chiusa il ' + dataBreve(c.chiusa_il) : 'Chiusa'));
    if (stato) datore.appendChild(el('span', 'etichetta stato-' + stato, { salvata: 'Salvata', candidata: 'Candidatura', scartata: 'Scartata' }[stato]));
    testa.appendChild(datore);
    if (typeof c.priorita === 'number') {
      var priorita = el('span', 'priorita');
      priorita.title = frasePriorita(c);
      priorita.appendChild(document.createTextNode('Priorità '));
      priorita.appendChild(el('b', null, c.priorita));
      testa.appendChild(priorita);
    }
    scheda.appendChild(testa);

    scheda.appendChild(el('h2', 'scheda-titolo', testo(c.titolo) || 'Titolo non indicato'));

    var dati = el('ul', 'scheda-dati');
    riga(dati, 'luogo', disegnaSedi(c));
    riga(dati, 'calendario', uscita(c.giorni), nuova(c) ? 'fresca' : null);
    if (c.stipendio) riga(dati, 'stipendio', testo(c.stipendio));
    if (typeof c.anni === 'number') riga(dati, 'esperienza', c.anni === 1 ? '1 anno di esperienza chiesto' : c.anni + ' anni di esperienza chiesti');
    var lingue = elenco(c.lingue);
    if (lingue.length) riga(dati, 'lingua', 'Lingue chieste: ' + lingue.map(function (l) { return nomeDi(LINGUE, l); }).join(', '));
    scheda.appendChild(dati);

    var avvisi = disegnaAvvisi(c, giro);
    if (avvisi) scheda.appendChild(avvisi);

    scheda.appendChild(disegnaGiudizio(c));

    var annunci = elenco(c.annunci);
    if (annunci.length > 1) {
      var blocco = el('div', 'annunci');
      blocco.appendChild(el('p', 'annunci-titolo', annunci.length + ' annunci per questa posizione:'));
      var lista = el('ul');
      annunci.forEach(function (a) {
        var li = el('li', a.dentro ? null : 'fuori');
        var url = linkSicuro(a.url);
        var voce = url ? ancora(url) : el('span', 'senza-link');
        voce.appendChild(el('span', null, testo(a.sede) || 'Sede non indicata'));
        if (url) voce.appendChild(icona('esterno'));
        li.appendChild(voce);
        lista.appendChild(li);
      });
      blocco.appendChild(lista);
      scheda.appendChild(blocco);
    }

    var azioni = el('footer', 'scheda-azioni');
    [['salvata', 'salva', 'Salva', 'Salvata'], ['candidata', 'candidata', 'Candidata', 'Candidata'],
     ['scartata', 'scarta', 'Scarta', 'Scartata']].forEach(function (az) {
      var b = el('button', 'bottone ' + az[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(stato === az[0]));
      b.appendChild(icona(az[1]));
      b.appendChild(el('span', null, stato === az[0] ? az[3] : az[2]));
      b.addEventListener('click', function () { cambiaStato(c, az[0]); });
      azioni.appendChild(b);
    });
    azioni.appendChild(el('span', 'spazio'));
    var indirizzo = annunci.length ? linkSicuro(annunci[0].url) : '';
    if (indirizzo) {
      var apri = ancora(indirizzo, 'bottone primario apri');
      apri.appendChild(el('span', null, 'Apri l\'annuncio'));
      apri.appendChild(icona('esterno'));
      azioni.appendChild(apri);
    } else {
      azioni.appendChild(el('span', 'senza-annuncio', 'Link dell\'annuncio non disponibile'));
    }
    scheda.appendChild(azioni);
    return scheda;
  }

  // --- disegno: elenco e righe in fondo -------------------------------------------------------------
  function disegnaNascoste(p, numeri) {
    var giro = p.giro, sezione = $('nascoste'), rigaTesto = $('nascoste-riga'), lista = $('nascoste-elenco');
    var nascoste = elenco(giro.nascoste);
    var perTipo = (giro.conteggi || {}).nascoste || {};
    var totale = Object.keys(perTipo).reduce(function (s, k) { return s + (Number(perTipo[k]) || 0); }, 0);
    svuota(rigaTesto);
    svuota(lista);
    mostra(sezione, totale > 0 || numeri.scartate > 0 || S.vista === 'scartate');

    if (totale > 0) {
      var motivi = Object.keys(perTipo).map(function (tipo) {
        return numero(perTipo[tipo]) + ' ' + (ha(NASCOSTE, tipo) ? NASCOSTE[tipo][0] : 'per «' + tipo + '»');
      });
      rigaTesto.appendChild(el('span', null, plurale(totale, 'posizione non mostrata', 'posizioni non mostrate') + ': ' + motivi.join(', ') + '.'));
      var apri = el('button', 'bottone-testo', S.nascosteAperte ? 'Nascondile' : 'Mostrale');
      apri.type = 'button';
      apri.id = 'nascoste-apri';
      apri.setAttribute('aria-expanded', String(S.nascosteAperte));
      apri.addEventListener('click', function () { S.nascosteAperte = !S.nascosteAperte; disegna(); });
      rigaTesto.appendChild(apri);
    }
    if (numeri.scartate > 0 || S.vista === 'scartate') {
      rigaTesto.appendChild(el('span', null, 'Scartate da te: ' + numero(numeri.scartate) + '.'));
      var vedi = el('button', 'bottone-testo', S.vista === 'scartate' ? 'Torna a quelle da vedere' : 'Mostrale');
      vedi.type = 'button';
      vedi.id = 'scartate-apri';
      vedi.addEventListener('click', function () {
        S.vista = S.vista === 'scartate' ? 'da_vedere' : 'scartate';
        S.scegliGruppo = true;
        ridisegna();
        $('gruppi').scrollIntoView({ block: 'start' });
      });
      rigaTesto.appendChild(vedi);
    }

    mostra(lista, S.nascosteAperte && totale > 0);
    if (!S.nascosteAperte) return;
    Object.keys(perTipo).forEach(function (tipo) {
      var voci = nascoste.filter(function (v) { return v.tipo === tipo; });
      if (!voci.length) return;
      var blocco = el('div');
      blocco.appendChild(el('h3', null, (ha(NASCOSTE, tipo) ? NASCOSTE[tipo][1] : tipo) + ' · ' + numero(perTipo[tipo])));
      var ul = el('ul');
      voci.forEach(function (v) {
        var li = el('li');
        var nome = el('span');
        nome.appendChild(el('b', null, testo(v.datore)));
        nome.appendChild(document.createTextNode(' · ' + testo(v.titolo) + (v.annunci > 1 ? ' (' + v.annunci + ' annunci)' : '')));
        li.appendChild(nome);
        li.appendChild(el('span', 'perche', [testo(v.perche), testo(v.sede)].filter(Boolean).join(' · ')));
        var url = linkSicuro(v.url);
        if (url) { var a = ancora(url); a.textContent = 'Apri'; li.appendChild(a); }
        ul.appendChild(li);
      });
      blocco.appendChild(ul);
      lista.appendChild(blocco);
    });
  }

  function disegna() {
    var p = profilo(), giro = p.giro;
    disegnaTestata(p);
    disegnaPiede(p);
    document.title = S.dati.nome ? S.dati.nome + ' · ' + p.nome : document.title;

    mostra($('senza-giro'), !giro);
    mostra($('corpo'), !!giro);
    document.querySelector('.numeri').hidden = !giro;
    document.querySelector('.nota-dispositivo').hidden = !giro;
    if (!giro) {
      $('senza-giro-titolo').textContent = 'Nessun giro ancora per ' + p.nome;
      document.body.setAttribute('data-schede', '0');
      return;
    }

    var numeri = conta(p);
    Object.keys(numeri).forEach(function (nome) {
      var cella = document.querySelector('[data-numero="' + nome + '"]');
      if (cella) cella.textContent = numero(numeri[nome]);
    });
    var attiva = S.vista === 'da_vedere' ? (S.filtri.nuove ? 'recenti' : 'da_vedere') : S.vista;
    Array.prototype.forEach.call(document.querySelectorAll('.numero'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-vista') === attiva));
    });

    var perGruppo = {};
    GRUPPI.forEach(function (g) {
      perGruppo[g[0]] = schedeDi(p, g[0]).filter(function (c) { return nellaVista(c) && passaFiltri(c); });
    });
    if (S.scegliGruppo && !perGruppo[S.gruppo].length) {
      var pieni = GRUPPI.filter(function (g) { return perGruppo[g[0]].length; });
      if (pieni.length) S.gruppo = pieni[0][0];
    }
    S.scegliGruppo = false;

    var barra = $('gruppi');
    svuota(barra);
    GRUPPI.forEach(function (g) {
      var b = el('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-gruppo', g[0]);
      b.setAttribute('aria-selected', String(g[0] === S.gruppo));
      b.appendChild(el('span', null, g[1]));
      b.appendChild(el('span', 'conta', numero(perGruppo[g[0]].length)));
      b.addEventListener('click', function () { S.gruppo = g[0]; ridisegna(); });
      barra.appendChild(b);
    });

    var schede = ordina(perGruppo[S.gruppo]);
    var annunci = schede.reduce(function (s, c) { return s + elenco(c.annunci).length; }, 0);
    var ordini = { priorita: 'in ordine di priorità', recenti: 'dalla più recente', compatibilita: 'dal voto di compatibilità più alto' };
    var disegnate = schede.slice(0, S.quante);
    $('elenco-riga').textContent = VISTE[S.vista] + ': ' + plurale(schede.length, 'scheda', 'schede') + ', ' +
      plurale(annunci, 'annuncio', 'annunci') + ', ' + ordini[S.ordine] + '.' +
      (disegnate.length < schede.length ? ' Qui sotto le prime ' + numero(disegnate.length) + '.' : '');
    document.body.setAttribute('data-schede', String(schede.length));
    document.body.setAttribute('data-annunci', String(annunci));

    var contenitore = $('schede'), pezzo = document.createDocumentFragment();
    disegnate.forEach(function (c) { pezzo.appendChild(disegnaScheda(c, S.gruppo, giro)); });
    svuota(contenitore);
    contenitore.appendChild(pezzo);
    var restano = schede.length - disegnate.length;
    mostra($('altre'), restano > 0);
    if (restano > 0) {
      $('altre-bottone').textContent = 'Mostra altre ' + numero(Math.min(PASSO, restano)) + ' (ne restano ' + numero(restano) + ')';
    }

    var vuoto = !schede.length;
    mostra($('elenco-vuoto'), vuoto);
    if (vuoto) {
      var conFiltri = filtriAttivi() > 0 || !!S.filtri.testo;
      var nomeGruppo = GRUPPI.filter(function (g) { return g[0] === S.gruppo; })[0][1].toLowerCase();
      $('elenco-vuoto-titolo').textContent = conFiltri ? 'Nessuna posizione con questi filtri' :
        (S.vista === 'da_vedere' ? 'Niente da vedere in «' + nomeGruppo + '»' : 'Nessuna posizione in «' + VISTE[S.vista] + '»');
      $('elenco-vuoto-testo').textContent = conFiltri ? 'Prova a togliere un filtro o a cambiare la parola cercata.' :
        (S.vista === 'da_vedere' ? 'In questo gruppo non ci sono posizioni ancora da valutare.' :
          'Le posizioni che segni con i pulsanti delle schede compaiono qui.');
      mostra($('elenco-vuoto-azzera'), conFiltri);
    }

    Array.prototype.forEach.call($('f-paese').children, function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-paese') === S.filtri.paese));
    });
    $('f-categoria').value = S.filtri.categoria;
    $('f-nuove').checked = S.filtri.nuove;
    $('f-lette').checked = S.filtri.lette;
    var attivi = filtriAttivi();
    $('filtri-attivi').textContent = String(attivi);
    mostra($('filtri-attivi'), attivi > 0);

    disegnaNascoste(p, numeri);
  }

  // --- avvio ----------------------------------------------------------------------------------------
  function preparaRicerca(dati) {
    dati.profili.forEach(function (p) {
      GRUPPI.forEach(function (g) {
        schedeDi(p, g[0]).forEach(function (c) {
          var giudizio = c.giudizio || {};
          c._cerca = piatto([c.datore, c.titolo, elenco(c.sedi).map(function (s) { return s.testo; }).join(' '),
                             nomeDi(dati.categorie, c.categoria), c.stipendio, giudizio.motivo_it,
                             elenco(giudizio.a_favore).join(' '), elenco(giudizio.contro).join(' ')].map(testo).join(' '));
        });
      });
    });
  }

  function collegaComandi() {
    Array.prototype.forEach.call(document.querySelectorAll('.numero'), function (b) {
      b.addEventListener('click', function () {
        var vista = b.getAttribute('data-vista');
        S.vista = vista === 'recenti' ? 'da_vedere' : vista;
        S.filtri.nuove = vista === 'recenti';
        S.scegliGruppo = true;
        ridisegna();
      });
    });
    var attesa = null;
    $('cerca').addEventListener('input', function () {
      clearTimeout(attesa);
      attesa = setTimeout(function () { S.filtri.testo = piatto($('cerca').value).trim(); ridisegna(); }, 140);
    });
    $('f-categoria').addEventListener('change', function () { S.filtri.categoria = $('f-categoria').value; ridisegna(); });
    $('f-nuove').addEventListener('change', function () { S.filtri.nuove = $('f-nuove').checked; ridisegna(); });
    $('f-lette').addEventListener('change', function () { S.filtri.lette = $('f-lette').checked; ridisegna(); });
    $('f-ordine').addEventListener('change', function () { S.ordine = $('f-ordine').value; ridisegna(); });
    $('azzera').addEventListener('click', function () { azzeraFiltri(); ridisegna(); });
    $('elenco-vuoto-azzera').addEventListener('click', function () { azzeraFiltri(); ridisegna(); });
    $('altre-bottone').addEventListener('click', function () { S.quante += PASSO; disegna(); });
    $('apri-filtri').addEventListener('click', function () {
      var aperti = $('filtri').classList.toggle('aperti');
      $('apri-filtri').setAttribute('aria-expanded', String(aperti));
    });
    $('esporta').addEventListener('click', esporta);
    $('importa').addEventListener('click', function () { $('importa-file').click(); });
    $('importa-file').addEventListener('change', function () {
      var file = $('importa-file').files[0];
      if (!file) return;
      var lettore = new FileReader();
      lettore.onload = function () { importa(String(lettore.result || '')); };
      lettore.onerror = function () { avvisoBreve('Il file non si legge.'); };
      lettore.readAsText(file);
      $('importa-file').value = '';
    });
  }

  var comandiCollegati = false;
  function avvia(dati) {
    if (!dati || !Array.isArray(dati.profili) || !dati.profili.length) {
      mostraAvviso('Dati non validi', 'Il file dei dati non ha il formato atteso: il sito va ricostruito.');
      return;
    }
    S.dati = dati;
    preparaRicerca(dati);
    if (!comandiCollegati) { collegaComandi(); comandiCollegati = true; }
    var voluto = memoria('profilo');
    var id = dati.profili.some(function (p) { return p.id === voluto; }) ? voluto : dati.profili[0].id;
    mostra($('vista-accesso'), false);
    mostra($('vista-avviso'), false);
    mostra($('vista-sito'), true);
    mostra($('chiudi'), !!S.busta && !!S.busta.cifrato);
    S.profilo = id;
    disegnaProfili();
    cambiaProfilo(id);
    document.body.setAttribute('data-stato', 'pronto');
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('tema').addEventListener('click', cambiaTema);
    var busta = window.SITO_DATI;
    S.busta = busta;
    if (!busta || typeof busta !== 'object') {
      mostraAvviso('Dati non trovati', 'Il file dei dati manca o non si legge: il sito va ricostruito.');
      return;
    }
    if (!busta.cifrato) { avvia(busta.dati); return; }
    if (!bustaValida(busta)) {
      mostraAvviso('Dati non validi', 'Il file dei dati cifrati non ha il formato atteso: il sito va ricostruito.');
      return;
    }
    if (!window.crypto || !window.crypto.subtle) {
      mostraAvviso('Questo browser non può aprire i dati', 'I dati sono cifrati e si aprono solo da una pagina https, oppure da localhost.');
      return;
    }
    preparaAccesso(busta);
  });
})();
