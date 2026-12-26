/* Job alert: la pagina. Nessuna libreria esterna.
 *
 * Regole di sicurezza di questo file:
 *  - il testo di annunci e giudizi è un dato non fidato: entra nella pagina solo con textContent;
 *  - un link si crea solo se l'indirizzo inizia con http:// o https://;
 *  - i dati cifrati si aprono nel browser con WebCrypto (PBKDF2-SHA256 + AES-GCM): la password non esce da qui;
 *  - la pagina chiama la rete da un solo punto (chiamaGitHub), solo per il file delle scelte della persona.
 */
(function () {
  'use strict';

  var PREFISSO = 'jobalert.';
  var CONTESTO_CIFRA = 'job-alert-sito-v1';          // uguale a costruisci.py
  var STATI = ['salvata', 'candidata', 'scartata'];
  // Come il motore divide le posizioni: la pagina non mostra questi gruppi. «scartate» sono le posizioni che il
  // motore ha tolto dalla lista perché la persona le ha scartate, o perché sono uguali a una scartata.
  var GRUPPI = ['novita', 'ancora_aperte', 'chiuse', 'scartate'];
  // Le fasce che la pagina mostra: da quanti giorni è uscito l'annuncio, alla data dell'ultimo giro.
  var FASCE = [['oggi', 'Oggi'], ['settimana', 'Ultima settimana'], ['mese', 'Ultimo mese'], ['altre', 'Altre']];
  var VISTE = { da_vedere: 'Da vedere', salvate: 'Salvate', candidate: 'Candidature', scartate: 'Scartate da te' };
  var MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  var LINGUE = { english: 'inglese', italian: 'italiano', french: 'francese', spanish: 'spagnolo', german: 'tedesco',
                 portuguese: 'portoghese', dutch: 'olandese' };
  var NASCOSTE = {
    regole: ['scartate dalle regole', 'Scartate dalle regole (lingua, anni di esperienza, sponsorship)'],
    sede: ['con il posto fuori dai paesi del profilo', 'Posto fuori dai paesi del profilo'],
    eta: ['con l\'annuncio aperto da più di 6 mesi', 'Annuncio aperto da più di 6 mesi'],
    ral: ['con la RAL pubblicata sotto la soglia', 'RAL pubblicata sotto la soglia'],
    claude: ['nascoste da Claude dopo la lettura', 'Nascoste da Claude dopo la lettura']
  };
  var GIORNI_NUOVA = 7;
  var GIORNI_MESE = 30;
  var SOGLIE_RAL = [55000, 70000, 85000, 100000];    // le voci «da … €» del filtro RAL: euro lordi all'anno
  var PASSO = 30;                                    // schede disegnate per volta
  var CONTESTO_CHIAVE = 'job-alert-sito-v1-chiave-scelte';
  var API_GITHUB = 'https://api.github.com';
  var UID = /^[0-9a-f]{8,64}$/i;                     // l'identificativo di un annuncio
  var QUANDO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
  var CHIAVE = /^[A-Za-z0-9_]{20,255}$/;             // la forma di una chiave di GitHub

  var S = {
    busta: null, dati: null, chiaveSito: null, profilo: '', stati: Object.create(null),
    vista: 'da_vedere', fascia: 'oggi', scegliFascia: true,
    filtri: { paese: '', categoria: '', ral: '', nuove: false, lette: false, testo: '' },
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

  // Un link «…#collega=CHIAVE» collega questo dispositivo al salvataggio online. La chiave si toglie subito
  // dall'indirizzo, così non resta nella barra né nella cronologia; si usa dopo che i dati sono aperti.
  var chiaveArrivata = '';
  if ((window.location.hash || '').indexOf('#collega=') === 0) {
    var arrivo = /^#collega=([A-Za-z0-9_]{20,255})$/.exec(window.location.hash);
    if (arrivo) chiaveArrivata = arrivo[1];
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* resta com'è */ }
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

  /** «Uscita» se l'annuncio dice quando è uscito; altrimenti «Trovata»: i giorni partono da quando il giro l'ha vista.
   *  Il giro conta i giorni al suo giorno: qui si aggiungono quelli passati da allora, così «oggi» e «ieri» sono
   *  veri nel giorno in cui si legge la pagina. */
  function uscita(giorni, senzaData, giro) {
    if (giorni === null || giorni === undefined) return 'Data di uscita non indicata';
    var verbo = senzaData ? 'Trovata' : 'Uscita';
    var passati = giro ? giorniDa(giro.data) : null;
    var g = giorni + (passati !== null && passati > 0 ? passati : 0);
    if (g <= 0) return verbo + ' oggi';
    if (g === 1) return verbo + ' ieri';
    return verbo + ' da ' + numero(g) + ' giorni';
  }

  function fasciaDi(c) {
    var g = c.giorni;
    if (typeof g !== 'number') return 'altre';
    return g <= 0 ? 'oggi' : (g <= GIORNI_NUOVA ? 'settimana' : (g <= GIORNI_MESE ? 'mese' : 'altre'));
  }
  /** Il nome di una fascia. La prima si chiama «Oggi» solo se il giro è di oggi: altrimenti porta il giorno del giro. */
  function nomeFascia(f, giro) {
    if (f[0] !== 'oggi') return f[1];
    var eta = giorniDa(giro.data), m = /^\d{4}-(\d{2})-(\d{2})/.exec(testo(giro.data));
    return eta === null || eta <= 0 || !m ? f[1] : Number(m[2]) + ' ' + MESI[Number(m[1]) - 1];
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
  function aBase64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return window.btoa(s);
  }

  function derivaChiave(busta, password) {
    var bytes = new TextEncoder().encode(password.normalize('NFC').trim());
    return window.crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return window.crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: daBase64(busta.kdf.sale), iterations: busta.kdf.giri },
        base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);   // encrypt: per custodire la chiave delle scelte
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
            avvia(aperto.dati, chiave);
            if (vuoleRicordare && riuscito === false) avvisoBreve('Questo browser non permette di ricordare la chiave.');
          });
        });
    });
    $('chiudi').addEventListener('click', function () {
      dimenticaChiave().then(function () { window.location.reload(); });
    });
    chiaveRicordata(busta.kdf.sale).then(function (chiave) {
      if (!chiave) { mostraAccesso(); return; }
      // una chiave ricordata da una versione vecchia del sito sa solo decifrare: si richiede la password una volta
      if (elenco(chiave.usages).indexOf('encrypt') < 0) { dimenticaChiave().then(mostraAccesso); return; }
      decifra(busta, chiave).then(function (dati) { avvia(dati, chiave); }, function () { dimenticaChiave(); mostraAccesso(); });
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
    var era = statoScheda(c);
    var prima = elenco(c.annunci).map(function (a) { return [a.uid, statoAnnuncio(a)]; });
    var nuovo = era === voluto ? '' : voluto;
    var adesso = new Date().toISOString();
    elenco(c.annunci).forEach(function (a) { S.stati[a.uid] = { s: nuovo, t: adesso }; });
    // Una scheda può essere scartata perché è la copia (stesso datore, titolo e sede) di una posizione scartata che
    // non è tra i suoi annunci (il motore ne dà l'identificativo). Per farla tornare in lista si toglie anche
    // quello scarto: altrimenti il motore la toglierebbe di nuovo al prossimo giro.
    if (era === 'scartata' && nuovo !== 'scartata') {
      var suoi = Object.create(null);
      prima.forEach(function (coppia) { suoi[coppia[0]] = true; });
      elenco(c.scarto_di).forEach(function (uid) {
        if (typeof uid !== 'string' || !UID.test(uid) || suoi[uid]) return;
        var locale = ha(S.stati, uid) ? voceValida(S.stati[uid]) : null;
        suoi[uid] = true;
        prima.push([uid, locale ? locale.s : 'scartata']);
        S.stati[uid] = { s: '', t: adesso };
      });
    }
    var salvato = scriviStati();
    disegna();
    scelteCambiate();
    if (!salvato) { avvisoBreve('Questo browser non permette di salvare: la scelta vale solo finché la pagina resta aperta.'); return; }
    var frasi = { salvata: 'Salvata. La trovi in «Salvate».', candidata: 'Segnata come candidatura.', scartata: 'Scartata.', '': 'Scelta tolta.' };
    avvisoBreve(frasi[nuovo], function () {
      // annullare è una scelta nuova, con la sua ora: così vale anche sugli altri dispositivi
      var poi = new Date().toISOString();
      prima.forEach(function (coppia) { S.stati[coppia[0]] = { s: coppia[1], t: poi }; });
      scriviStati();
      disegna();
      scelteCambiate();
    });
  }

  // --- scelte salvate online -------------------------------------------------------------------------
  // Salvate, candidature e scartate si scrivono anche in un file per profilo, dentro un repository privato
  // di GitHub: così si ritrovano su ogni dispositivo. La chiave di GitHub si dà una volta per dispositivo
  // (incollata, o con un link #collega=) e resta in questo browser, cifrata con la chiave del sito.
  // Nel file ci sono solo identificativi, scelta e ora: nessun nome e nessun testo degli annunci.
  var Sinc = {
    dove: null,                       // { api, repo }; null se da questo indirizzo non si salva online
    chiave: '',                       // la chiave di GitHub, in chiaro solo qui in memoria
    stato: 'spento',                  // spento | avvio | scollegato | attivo | salvo | errore | scaduta
    sha: Object.create(null),         // per profilo: la versione del file che conosciamo
    remoto: Object.create(null),      // per profilo: le scelte che sappiamo essere online
    coda: Object.create(null),        // profili da allineare appena finisce il lavoro in corso
    inCorso: false, orologio: null, inAttesa: '', riprova: null, tentativi: 0, ultimo: null, allineate: 0
  };

  /** Dove si salvano le scelte: «utente/sito-scelte» su GitHub, ricavato dall'indirizzo del sito. */
  function doveSalvare(dati) {
    var scritto = dati.scelte;
    if (scritto && typeof scritto === 'object' && typeof scritto.repo === 'string' &&
        /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(scritto.repo)) {
      // un indirizzo diverso da GitHub è ammesso solo se è un percorso di questo stesso sito: serve alla prova
      var api = typeof scritto.api === 'string' && /^(\/[A-Za-z0-9_-]+)+$/.test(scritto.api) ? scritto.api : API_GITHUB;
      return { api: api, repo: scritto.repo };
    }
    var m = /^([A-Za-z0-9-]+)\.github\.io$/.exec(window.location.hostname);
    var cartella = window.location.pathname.split('/')[1] || '';
    if (m && /^[A-Za-z0-9_.-]+$/.test(cartella)) return { api: API_GITHUB, repo: m[1] + '/' + cartella + '-scelte' };
    return null;
  }

  /** L'unico punto da cui la pagina chiama la rete: GitHub, per il file delle scelte. */
  function chiamaGitHub(metodo, percorso, corpo, chiave, veloce) {
    var opzioni = { method: metodo, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
                    headers: { 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + chiave } };
    if (corpo) {
      opzioni.body = JSON.stringify(corpo);
      opzioni.headers['Content-Type'] = 'application/json';
      if (veloce && opzioni.body.length < 60000) opzioni.keepalive = true;     // parte anche se la pagina si chiude
    }
    return window.fetch(Sinc.dove.api + percorso, opzioni).then(function (r) {
      return r.json().then(function (d) { return { codice: r.status, dati: d }; },
                           function () { return { codice: r.status, dati: null }; });
    });
  }

  function custodisciChiave(chiave) {
    if (!S.chiaveSito) return Promise.resolve(ricorda('chiave-scelte', JSON.stringify({ chiaro: chiave })));
    var iv = window.crypto.getRandomValues(new Uint8Array(12));
    return window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv, additionalData: new TextEncoder().encode(CONTESTO_CHIAVE) },
      S.chiaveSito, new TextEncoder().encode(chiave)
    ).then(function (cifrata) {
      return ricorda('chiave-scelte', JSON.stringify({ iv: aBase64(iv), testo: aBase64(new Uint8Array(cifrata)) }));
    }, function () { return false; });
  }

  function chiaveCustodita() {
    var o = null;
    try { o = JSON.parse(memoria('chiave-scelte') || 'null'); } catch (e) { o = null; }
    var buona = function (c) { return typeof c === 'string' && CHIAVE.test(c) ? c : ''; };
    if (!o || typeof o !== 'object') return Promise.resolve('');
    if (!S.chiaveSito) return Promise.resolve(buona(o.chiaro));
    if (typeof o.iv !== 'string' || typeof o.testo !== 'string') return Promise.resolve('');
    try {
      return window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: daBase64(o.iv), additionalData: new TextEncoder().encode(CONTESTO_CHIAVE) },
        S.chiaveSito, daBase64(o.testo)
      ).then(function (chiaro) { return buona(new TextDecoder().decode(chiaro)); }, function () { return ''; });
    } catch (e) { return Promise.resolve(''); }
  }

  function voceValida(v) {
    if (!v || typeof v !== 'object' || typeof v.s !== 'string' || (v.s !== '' && STATI.indexOf(v.s) < 0)) return null;
    return { s: v.s, t: typeof v.t === 'string' && QUANDO.test(v.t) ? v.t : '1970-01-01T00:00:00.000Z' };
  }
  function statiValidi(o) {
    var puliti = Object.create(null);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return puliti;
    Object.keys(o).forEach(function (uid) {
      var v = UID.test(uid) ? voceValida(o[uid]) : null;
      if (v) puliti[uid] = v;
    });
    return puliti;
  }

  /** Unisce le scelte di questo dispositivo con quelle online: per ogni annuncio vince la più recente. */
  function unisci(qui, la) {
    var miei = statiValidi(qui), insieme = Object.create(null), quiCambia = false, laCambia = false;
    Object.keys(la).forEach(function (uid) { insieme[uid] = la[uid]; });
    Object.keys(miei).forEach(function (uid) {
      if (!ha(la, uid) || miei[uid].t > la[uid].t) { insieme[uid] = miei[uid]; laCambia = true; }
    });
    Object.keys(insieme).forEach(function (uid) {
      if (!ha(miei, uid) || miei[uid].s !== insieme[uid].s || miei[uid].t !== insieme[uid].t) quiCambia = true;
    });
    // una scelta con un identificativo fuori forma resta su questo dispositivo com'è, e non va online
    var locali = Object.create(null);
    Object.keys(qui).forEach(function (uid) { if (!ha(miei, uid)) locali[uid] = qui[uid]; });
    Object.keys(insieme).forEach(function (uid) { locali[uid] = insieme[uid]; });
    return { online: insieme, qui: locali, quiCambia: quiCambia, laCambia: laCambia };
  }

  function statiDi(id) { return id === S.profilo ? S.stati : leggiStati(id); }
  function tieniStati(id, stati) {
    if (id !== S.profilo) { ricorda('stati.' + id, JSON.stringify(stati)); return; }
    S.stati = stati;
    scriviStati();
    disegna();
  }

  function fileScelte(id, stati) {
    var ordinati = Object.create(null);
    Object.keys(stati).sort().forEach(function (uid) { ordinati[uid] = { s: stati[uid].s, t: stati[uid].t }; });
    return JSON.stringify({ tipo: 'job-alert-scelte', versione: 1, profilo: id, stati: ordinati }, null, 1) + '\n';
  }

  /** La riga che resta nella storia di GitHub: chi, e quante scelte di ogni tipo. Nessun nome di datore. */
  function messaggioDi(id, prima, dopo) {
    var n = { salvata: 0, candidata: 0, scartata: 0, '': 0 };
    Object.keys(dopo).forEach(function (uid) {
      var era = ha(prima, uid) ? prima[uid].s : '';
      if (era !== dopo[uid].s) n[dopo[uid].s] += 1;
    });
    var pezzi = [];
    if (n.salvata) pezzi.push(plurale(n.salvata, 'salvata', 'salvate'));
    if (n.candidata) pezzi.push(plurale(n.candidata, 'candidatura', 'candidature'));
    if (n.scartata) pezzi.push(plurale(n.scartata, 'scartata', 'scartate'));
    if (n['']) pezzi.push(plurale(n[''], 'scelta tolta', 'scelte tolte'));
    var chi = S.dati.profili.filter(function (p) { return p.id === id; })[0];
    return (chi ? testo(chi.nome) : id) + ': ' + (pezzi.length ? pezzi.join(', ') : 'scelte allineate');
  }

  function percorsoScelte(id) { return '/repos/' + Sinc.dove.repo + '/contents/scelte/' + id + '.json'; }

  function leggiOnline(id, chiave) {
    return chiamaGitHub('GET', percorsoScelte(id), null, chiave).then(function (r) {
      if (r.codice === 404) { Sinc.sha[id] = ''; Sinc.remoto[id] = Object.create(null); return; }   // ancora nessun file
      if (r.codice !== 200 || !r.dati || typeof r.dati.content !== 'string') throw r.codice;
      var file = null;
      try { file = JSON.parse(new TextDecoder().decode(daBase64(r.dati.content.replace(/\s+/g, '')))); } catch (e) { file = null; }
      Sinc.sha[id] = testo(r.dati.sha);
      Sinc.remoto[id] = statiValidi(file && file.stati);
    });
  }

  /** Scrive il file. Risponde false se nel frattempo l'ha cambiato un altro dispositivo: va riletto e unito. */
  function scriviOnline(id, stati, chiave, veloce) {
    var corpo = { message: messaggioDi(id, Sinc.remoto[id] || Object.create(null), stati),
                  content: aBase64(new TextEncoder().encode(fileScelte(id, stati))) };
    if (Sinc.sha[id]) corpo.sha = Sinc.sha[id];
    return chiamaGitHub('PUT', percorsoScelte(id), corpo, chiave, veloce).then(function (r) {
      if (r.codice === 409 || r.codice === 422) return false;
      if ((r.codice !== 200 && r.codice !== 201) || !r.dati || !r.dati.content) throw r.codice;
      Sinc.sha[id] = testo(r.dati.content.sha);
      Sinc.remoto[id] = stati;
      return true;
    });
  }

  /** Allinea un profilo: legge il file online (se serve), unisce, e scrive ciò che online manca. */
  function allinea(id, leggi, veloce) {
    if (!Sinc.dove || !Sinc.chiave || !/^[A-Za-z0-9_-]{1,60}$/.test(testo(id))) return;
    if (Sinc.inCorso) { Sinc.coda[id] = !!leggi || Sinc.coda[id] === true; return; }
    Sinc.inCorso = true;
    clearTimeout(Sinc.riprova);
    var chiave = Sinc.chiave, giri = 0;
    function passo(daLeggere) {
      giri += 1;
      var prima = daLeggere || !ha(Sinc.sha, id) ? leggiOnline(id, chiave) : Promise.resolve();
      return prima.then(function () {
        var u = unisci(statiDi(id), Sinc.remoto[id]);
        if (u.quiCambia) tieniStati(id, u.qui);
        if (!u.laCambia) return null;
        mostraScelte('salvo');
        return scriviOnline(id, u.online, chiave, veloce).then(function (scritto) {
          if (scritto) return null;
          if (giri >= 4) throw 409;
          return passo(true);
        });
      });
    }
    passo(!!leggi).then(function () {
      Sinc.tentativi = 0;
      Sinc.ultimo = new Date();
      Sinc.allineate += 1;
      finito('attivo');
    }, function (codice) {
      delete Sinc.sha[id];                               // alla prossima si rilegge
      if (codice === 401) { dimenticaCollegamento(); finito('scaduta'); return; }
      finito('errore');
      if (Sinc.tentativi < 5) {
        Sinc.tentativi += 1;
        Sinc.riprova = setTimeout(function () { allinea(id, true); }, Math.min(120000, 5000 * Math.pow(2, Sinc.tentativi - 1)));
      }
    });
  }

  function finito(stato) {
    Sinc.inCorso = false;
    if (stato === 'scaduta') mostraScelte(stato);
    else if (Sinc.chiave) mostraScelte(stato === 'attivo' && Sinc.orologio ? 'salvo' : stato);
    var prossimo = Object.keys(Sinc.coda)[0];
    if (prossimo === undefined || !Sinc.chiave) return;
    var leggi = Sinc.coda[prossimo];
    delete Sinc.coda[prossimo];
    allinea(prossimo, leggi);
  }

  /** Dopo una scelta: si aspetta un attimo (ne arrivano spesso più di una di fila) e poi si salva online. */
  function scelteCambiate() {
    if (!Sinc.dove || !Sinc.chiave) return;
    if (Sinc.orologio && Sinc.inAttesa !== S.profilo) inviaSubito();
    clearTimeout(Sinc.orologio);
    var id = Sinc.inAttesa = S.profilo;
    Sinc.orologio = setTimeout(function () { Sinc.orologio = null; allinea(id, false); }, 1200);
    mostraScelte('salvo');
  }
  function inviaSubito(veloce) {
    if (!Sinc.orologio) return;
    clearTimeout(Sinc.orologio);
    Sinc.orologio = null;
    allinea(Sinc.inAttesa, false, veloce);
  }

  /** Collega questo dispositivo con una chiave di GitHub. Risponde { errore } (vuoto se è andata) e { ricordata }. */
  function collega(chiave) {
    chiave = testo(chiave).trim();
    if (!CHIAVE.test(chiave)) return Promise.resolve({ errore: 'Questa non sembra una chiave di salvataggio: incollala intera, senza spazi.' });
    return chiamaGitHub('GET', '/repos/' + Sinc.dove.repo, null, chiave).then(function (r) {
      if (r.codice === 401) return { errore: 'GitHub non riconosce questa chiave: è sbagliata, scaduta o è stata tolta.' };
      if (r.codice === 403 || r.codice === 404) return { errore: 'Questa chiave non apre il posto dove si salvano le scelte di questo sito.' };
      if (r.codice !== 200) return { errore: 'GitHub ha risposto con un errore (' + r.codice + '). Riprova tra poco.' };
      return custodisciChiave(chiave).then(function (ricordata) {
        dimenticaCollegamento(true);
        Sinc.chiave = chiave;
        Sinc.tentativi = 0;
        mostraScelte('attivo');
        allinea(S.profilo, true);
        return { errore: '', ricordata: !!ricordata };
      });
    }, function () { return { errore: 'Non riesco a raggiungere GitHub. Controlla la connessione e riprova.' }; });
  }

  /** Toglie il collegamento da questo dispositivo. Le scelte già fatte restano qui. */
  function dimenticaCollegamento(tieniChiave) {
    if (!tieniChiave) ricorda('chiave-scelte', null);
    Sinc.chiave = '';
    clearTimeout(Sinc.orologio);
    clearTimeout(Sinc.riprova);
    Sinc.orologio = null;
    Sinc.sha = Object.create(null);
    Sinc.remoto = Object.create(null);
    Sinc.coda = Object.create(null);
  }

  function avviaScelte() {
    Sinc.dove = doveSalvare(S.dati);
    if (!Sinc.dove) { mostraScelte('spento'); return; }
    mostraScelte('avvio');
    var arrivata = chiaveArrivata;
    chiaveArrivata = '';
    chiaveCustodita().then(function (custodita) {
      if (!arrivata || arrivata === custodita) return custodita;
      return collega(arrivata).then(function (esito) {
        avvisoBreve(esito.errore ? 'Il link non ha collegato questo dispositivo. ' + esito.errore
                                 : 'Dispositivo collegato: da ora le scelte si salvano da sole.');
        return esito.errore ? custodita : null;          // null: collega() ha già avviato tutto
      });
    }).then(function (chiave) {
      if (chiave === null) return;
      if (!chiave) { mostraScelte('scollegato'); return; }
      Sinc.chiave = chiave;
      mostraScelte('attivo');
      allinea(S.profilo, true);
    });
  }

  function mostraScelte(stato) {
    Sinc.stato = stato;
    disegnaScelte();
  }

  function fraseSalvataggio() {
    if (Sinc.stato === 'errore') return 'Adesso non riesco a salvare online: riprovo da solo. Intanto le scelte restano su questo dispositivo.';
    if (Sinc.stato === 'salvo') return 'Sto salvando le ultime scelte.';
    if (!Sinc.ultimo) return 'Le scelte si salvano da sole.';
    var ora = '';
    try { ora = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }).format(Sinc.ultimo); } catch (e) { ora = ''; }
    return 'Scelte salvate online' + (ora ? ', ultimo controllo alle ' + ora : '') + '.';
  }

  /** La pillola in alto (dispositivo collegato) e la riga sotto i numeri (dispositivo non collegato, o guasto). */
  function disegnaScelte() {
    if (!S.dati) return;
    var stato = Sinc.stato, pillola = $('scelte-pillola'), nota = $('nota-scelte'), bottone = $('scelte-collega-apri');
    document.body.setAttribute('data-scelte', stato);
    document.body.setAttribute('data-scelte-allineate', String(Sinc.allineate));
    var collegato = stato === 'attivo' || stato === 'salvo' || stato === 'errore';
    mostra(pillola, collegato);
    if (collegato) {
      $('scelte-pillola-testo').textContent = { attivo: 'Salvato', salvo: 'Salvo…', errore: 'Non salvato' }[stato];
      pillola.setAttribute('data-stato', stato);
      pillola.title = fraseSalvataggio();
      pillola.setAttribute('aria-label', fraseSalvataggio() + ' Apri per collegare un altro dispositivo.');
    }
    var testi = {
      spento: ['Le tue scelte restano in questo browser, su questo dispositivo.', '', ''],
      scollegato: ['Le tue scelte sono solo su questo dispositivo.',
                   'Collegalo una volta: da lì in poi salvate, candidature e scartate si salvano da sole e le ritrovi ovunque.', 'Collega'],
      errore: ['Non riesco a salvare online.', 'Le scelte restano su questo dispositivo e riprovo da solo.', 'Riprova'],
      scaduta: ['Il collegamento non vale più.', 'La chiave è scaduta o è stata tolta: collega di nuovo questo dispositivo.', 'Collega di nuovo']
    };
    var t = ha(testi, stato) ? testi[stato] : null;
    mostra(nota, !!t && !!profilo().giro);
    if (!t) return;
    $('nota-scelte-titolo').textContent = t[0];
    $('nota-scelte-testo').textContent = t[1];
    bottone.textContent = t[2];
    mostra(bottone, !!t[2]);
  }

  function apriFinestra(modo) {
    var finestra = $('scelte-finestra');
    mostra($('scelte-collega'), modo === 'collega');
    mostra($('scelte-gestisci'), modo === 'gestisci');
    $('scelte-chiave').value = '';
    $('scelte-link').value = '';
    mostra($('scelte-link'), false);
    mostra($('scelte-errore'), false);
    $('scelte-esito').textContent = '';
    $('scelte-quando').textContent = fraseSalvataggio();
    if (typeof finestra.showModal !== 'function') finestra.setAttribute('open', '');
    else if (!finestra.open) finestra.showModal();
    if (modo === 'collega') { try { $('scelte-chiave').focus(); } catch (e) { /* non importa */ } }
  }

  function chiudiFinestra() {
    var finestra = $('scelte-finestra');
    $('scelte-chiave').value = '';
    $('scelte-link').value = '';
    if (typeof finestra.close === 'function') { if (finestra.open) finestra.close(); } else finestra.removeAttribute('open');
  }

  function confermaCollegamento() {
    var bottone = $('scelte-conferma'), errore = $('scelte-errore');
    if (bottone.disabled || !$('scelte-chiave').value) return;
    bottone.disabled = true;
    bottone.textContent = 'Controllo…';
    mostra(errore, false);
    collega($('scelte-chiave').value).then(function (esito) {
      bottone.disabled = false;
      bottone.textContent = 'Collega';
      if (esito.errore) { errore.textContent = esito.errore; mostra(errore, true); return; }
      chiudiFinestra();
      avvisoBreve(esito.ricordata ? 'Dispositivo collegato: da ora le scelte si salvano da sole.'
                                  : 'Collegato, ma questo browser non lo ricorda: vale finché la pagina resta aperta.');
    });
  }

  /** Il link che collega un altro dispositivo: l'indirizzo del sito con la chiave dopo il cancelletto. */
  function copiaLink() {
    var campo = $('scelte-link'), esito = $('scelte-esito');
    var link = window.location.origin + window.location.pathname + '#collega=' + Sinc.chiave;
    campo.value = link;
    var aMano = function () {
      mostra(campo, true);
      campo.focus();
      campo.select();
      esito.textContent = 'Copia il link scritto qui sopra e aprilo una volta sull\'altro dispositivo.';
    };
    if (!window.navigator.clipboard || !window.navigator.clipboard.writeText) { aMano(); return; }
    window.navigator.clipboard.writeText(link).then(function () {
      esito.textContent = 'Link copiato: aprilo una volta sull\'altro dispositivo.';
    }, aMano);
  }

  // --- profilo, viste e filtri ----------------------------------------------------------------------
  function profilo() {
    var trovati = S.dati.profili.filter(function (p) { return p.id === S.profilo; });
    return trovati[0] || S.dati.profili[0];
  }
  function schedeDi(p, gruppo) { return p.giro ? elenco((p.giro.gruppi || {})[gruppo]) : []; }
  function nuova(c) { return typeof c.giorni === 'number' && c.giorni <= GIORNI_NUOVA; }
  /** L'annuncio dice quanto paga: un testo, oppure la RAL in euro data dal motore. */
  function conStipendio(c) { return !!(c.stipendio || c.ral); }
  /** La RAL che il filtro e l'ordine guardano: il massimo pubblicato, in euro lordi all'anno. Se manca, il minimo. */
  function ralAlta(c) {
    var r = c.ral;
    if (!r || typeof r !== 'object') return null;
    return typeof r.max === 'number' ? r.max : (typeof r.min === 'number' ? r.min : null);
  }

  /** Le posizioni aperte: novità e ancora aperte insieme, più quelle che il motore tiene a parte perché scartate. */
  function aperte(p) { return schedeDi(p, 'novita').concat(schedeDi(p, 'ancora_aperte'), schedeDi(p, 'scartate')); }

  /** Le posizioni chiuse contano solo se la persona le aveva salvate o si era candidata. */
  function conta(p) {
    var n = { da_vedere: 0, recenti: 0, salvate: 0, candidate: 0, scartate: 0 };
    GRUPPI.forEach(function (g) {
      var chiuse = g === 'chiuse';
      schedeDi(p, g).forEach(function (c) {
        var s = statoScheda(c);
        if (s === 'salvata') n.salvate += 1;
        else if (s === 'candidata') n.candidate += 1;
        else if (chiuse) return;
        else if (s === 'scartata') n.scartate += 1;
        else { n.da_vedere += 1; if (nuova(c)) n.recenti += 1; }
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
    if (f.ral) {
      if (!conStipendio(c)) return false;
      if (f.ral !== 'con') { var alta = ralAlta(c); if (alta === null || alta < Number(f.ral)) return false; }
    }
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
    if (S.ordine === 'priorita') {            // novità e ancora aperte stanno insieme: si rimettono in fila
      l.sort(function (a, b) { return priorita(b) - priorita(a); });
    } else if (S.ordine === 'recenti') {
      var giorni = function (c) { return typeof c.giorni === 'number' ? c.giorni : 1e9; };
      l.sort(function (a, b) { return (giorni(a) - giorni(b)) || (priorita(b) - priorita(a)); });
    } else if (S.ordine === 'compatibilita') {
      var voto = function (c) { return c.giudizio && typeof c.giudizio.compatibilita === 'number' ? c.giudizio.compatibilita : -1; };
      l.sort(function (a, b) { return (voto(b) - voto(a)) || (priorita(b) - priorita(a)); });
    } else if (S.ordine === 'ral') {          // prima chi pubblica la RAL, dalla più alta; poi le altre per priorità
      var ral = function (c) { var alta = ralAlta(c); return alta === null ? -1 : alta; };
      l.sort(function (a, b) { return (ral(b) - ral(a)) || (priorita(b) - priorita(a)); });
    }
    return l;
  }

  function filtriAttivi() {
    var f = S.filtri;
    return (f.paese ? 1 : 0) + (f.categoria ? 1 : 0) + (f.ral ? 1 : 0) + (f.nuove ? 1 : 0) + (f.lette ? 1 : 0);
  }

  function azzeraFiltri() {
    S.filtri = { paese: '', categoria: '', ral: '', nuove: false, lette: false, testo: '' };
    S.ordine = 'priorita';
    $('cerca').value = '';
    $('f-ordine').value = 'priorita';
  }

  /** Dopo un cambio di vista, fascia o filtro: l'elenco riparte dalle prime schede. */
  function ridisegna() {
    S.quante = PASSO;
    disegna();
  }
  /** Dopo un cambio di vista o di filtro: se la fascia aperta resta vuota, si passa alla prima che ha schede. */
  function filtra() {
    S.scegliFascia = true;
    ridisegna();
  }

  function cambiaProfilo(id) {
    inviaSubito();                             // le scelte del profilo che si lascia vanno online subito
    S.profilo = id;
    ricorda('profilo', id);
    S.stati = leggiStati(id);
    S.vista = 'da_vedere';
    S.fascia = 'oggi';
    S.scegliFascia = true;
    S.nascosteAperte = false;
    azzeraFiltri();
    disegnaFiltri();
    ridisegna();
    allinea(id, true);                         // e si prendono quelle fatte altrove per questo profilo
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
    var conRal = 0, sopra = SOGLIE_RAL.map(function () { return 0; });
    aperte(p).forEach(function (c) {             // i filtri contano le posizioni aperte
      elenco(c.paesi).forEach(function (x) { paesi[x] = true; });
      categorie[c.categoria] = (categorie[c.categoria] || 0) + 1;
      if (!conStipendio(c)) return;
      conRal += 1;
      var alta = ralAlta(c);
      SOGLIE_RAL.forEach(function (soglia, i) { if (alta !== null && alta >= soglia) sopra[i] += 1; });
    });
    var ral = $('f-ral');
    svuota(ral);
    [['', 'Tutte le posizioni'], ['con', 'Solo con RAL pubblicata (' + numero(conRal) + ')']].concat(
      SOGLIE_RAL.map(function (soglia, i) { return [String(soglia), 'Da ' + numero(soglia) + ' € (' + numero(sopra[i]) + ')']; })
    ).forEach(function (voce) {
      var o = el('option', null, voce[1]);
      o.value = voce[0];
      ral.appendChild(o);
    });
    var nomiPaesi = S.dati.paesi || {}, nomiCategorie = S.dati.categorie || {};

    var scelte = $('f-paese');
    svuota(scelte);
    [''].concat(Object.keys(nomiPaesi).filter(function (x) { return paesi[x]; }),
                Object.keys(paesi).filter(function (x) { return !ha(nomiPaesi, x); }).sort()).forEach(function (codice) {
      var b = el('button', null, codice ? nomeDi(nomiPaesi, codice) : 'Tutti');
      b.type = 'button';
      b.setAttribute('data-paese', codice);
      b.addEventListener('click', function () { S.filtri.paese = codice; filtra(); });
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
    // il motore toglie punti quando l'annuncio pubblica solo un minimo, e quel minimo è sotto la sua soglia
    var tolti = typeof pezzi.ral === 'number' && pezzi.ral < 0 ?
      ' Tolti ' + (-pezzi.ral) + ' punti: la RAL pubblicata parte sotto la soglia.' : '';
    // e quando il datore non è tra quelli da mettere sopra (la lista "prima" del profilo)
    if (typeof pezzi.fuori_prima === 'number' && pezzi.fuori_prima < 0) {
      tolti += ' Tolti ' + (-pezzi.fuori_prima) + ' punti: il datore non è tra le aziende scelte.';
    }
    if (typeof pezzi.claude === 'number') {
      return 'Priorità ' + c.priorita + ' su 100: recenza ' + (pezzi.recenza || 0) + ' più il 70% del voto (' + pezzi.claude + ').' + tolti;
    }
    if (typeof pezzi.stima_scontata === 'number') {
      return 'Priorità ' + c.priorita + ' su 100: recenza ' + (pezzi.recenza || 0) + ' più una stima dalle regole (' + pezzi.stima_scontata + ').' + tolti;
    }
    return 'Priorità ' + c.priorita + ' su 100.' + tolti;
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

  /** Il riquadro dello stipendio: sta da solo sotto il titolo, così si vede subito se l'annuncio lo pubblica. */
  function disegnaRal(c) {
    var r = c.ral && typeof c.ral === 'object' ? c.ral : null;
    var riquadro = el('p', 'scheda-ral');
    riquadro.appendChild(icona('stipendio'));
    riquadro.appendChild(el('b', null, r ? 'RAL' : 'Stipendio'));     // «RAL» solo se è un lordo all'anno
    var pubblicato = testo(c.stipendio), inEuro = r ? testo(r.testo) : '';
    if (pubblicato) riquadro.appendChild(el('span', 'ral-valore', pubblicato));
    if (inEuro) riquadro.appendChild(el('span', pubblicato ? 'ral-euro' : 'ral-valore', inEuro));
    if (c.stipendio_note) riquadro.appendChild(el('span', 'ral-note', testo(c.stipendio_note)));
    return riquadro;
  }

  function disegnaScheda(c, giro) {
    var stato = statoScheda(c);
    var scheda = el('article', 'scheda');
    scheda.setAttribute('data-id', testo(c.id));

    var testa = el('header', 'scheda-testa');
    var datore = el('div', 'scheda-datore');
    datore.appendChild(el('span', 'datore', testo(c.datore) || 'Datore non indicato'));
    datore.appendChild(el('span', 'etichetta', nomeDi(S.dati.categorie, c.categoria)));
    if (c.riaperta) datore.appendChild(el('span', 'etichetta ambra', 'Riaperta'));
    if (c._chiusa) datore.appendChild(el('span', 'etichetta chiusa', c.chiusa_il ? 'Chiusa il ' + dataBreve(c.chiusa_il) : 'Chiusa'));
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
    // Tolta dal motore perché uguale a una che la persona ha scartato: lo si dice, con le parole del motore.
    // Se poi la persona ha scelto qualcosa su questa scheda, vale la sua scelta e il motivo non serve più.
    var sceltaQui = elenco(c.annunci).some(function (a) { return ha(S.stati, a.uid); });
    if (stato === 'scartata' && testo(c.scartata_perche) && !sceltaQui) {
      scheda.appendChild(el('p', 'scheda-scarto', 'Tolta dalla lista: ' + testo(c.scartata_perche) + '. Per riaverla premi «Scartata».'));
    }
    if (conStipendio(c)) scheda.appendChild(disegnaRal(c));

    var dati = el('ul', 'scheda-dati');
    riga(dati, 'luogo', disegnaSedi(c));
    riga(dati, 'calendario', uscita(c.giorni, !testo(c.pubblicata_il), giro), nuova(c) ? 'fresca' : null);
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
        filtra();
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
    disegnaScelte();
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

    // Le schede si dividono per data di uscita, non per i gruppi del motore. Dentro «Salvate» e «Candidature»
    // ci sono anche le posizioni chiuse: una posizione segnata non sparisce il giorno in cui l'annuncio viene tolto.
    var tutte = aperte(p);
    if (S.vista === 'salvate' || S.vista === 'candidate') tutte = tutte.concat(schedeDi(p, 'chiuse'));
    var perFascia = {};
    FASCE.forEach(function (f) { perFascia[f[0]] = []; });
    tutte.forEach(function (c) { if (nellaVista(c) && passaFiltri(c)) perFascia[fasciaDi(c)].push(c); });
    if (S.scegliFascia && !perFascia[S.fascia].length) {
      var piene = FASCE.filter(function (f) { return perFascia[f[0]].length; });
      if (piene.length) S.fascia = piene[0][0];
    }
    S.scegliFascia = false;

    var barra = $('gruppi');
    svuota(barra);
    FASCE.forEach(function (f) {
      var b = el('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-gruppo', f[0]);
      b.setAttribute('aria-selected', String(f[0] === S.fascia));
      b.appendChild(el('span', null, nomeFascia(f, giro)));
      b.appendChild(el('span', 'conta', numero(perFascia[f[0]].length)));
      b.addEventListener('click', function () { S.fascia = f[0]; ridisegna(); });
      barra.appendChild(b);
    });

    var schede = ordina(perFascia[S.fascia]);
    var annunci = schede.reduce(function (s, c) { return s + elenco(c.annunci).length; }, 0);
    var ordini = { priorita: 'in ordine di priorità', recenti: 'dalla più recente', compatibilita: 'dal voto di compatibilità più alto',
                   ral: 'dalla RAL più alta' };
    var disegnate = schede.slice(0, S.quante);
    $('elenco-riga').textContent = VISTE[S.vista] + ': ' + plurale(schede.length, 'scheda', 'schede') + ', ' +
      plurale(annunci, 'annuncio', 'annunci') + ', ' + ordini[S.ordine] + '.' +
      (disegnate.length < schede.length ? ' Qui sotto le prime ' + numero(disegnate.length) + '.' : '');
    document.body.setAttribute('data-schede', String(schede.length));
    document.body.setAttribute('data-annunci', String(annunci));

    var contenitore = $('schede'), pezzo = document.createDocumentFragment();
    disegnate.forEach(function (c) { pezzo.appendChild(disegnaScheda(c, giro)); });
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
      var nomeQui = nomeFascia(FASCE.filter(function (f) { return f[0] === S.fascia; })[0], giro);
      $('elenco-vuoto-titolo').textContent = conFiltri ? 'Nessuna posizione con questi filtri' :
        (S.vista === 'da_vedere' ? 'Niente da vedere in «' + nomeQui + '»' : 'Nessuna posizione in «' + VISTE[S.vista] + '»');
      $('elenco-vuoto-testo').textContent = conFiltri ? 'Prova a togliere un filtro o a cambiare la parola cercata.' :
        (S.vista === 'da_vedere' ? 'Qui non ci sono posizioni ancora da valutare. Guarda le altre date.' :
          'Le posizioni che segni con i pulsanti delle schede compaiono qui.');
      mostra($('elenco-vuoto-azzera'), conFiltri);
    }

    Array.prototype.forEach.call($('f-paese').children, function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-paese') === S.filtri.paese));
    });
    $('f-categoria').value = S.filtri.categoria;
    $('f-ral').value = S.filtri.ral;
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
        schedeDi(p, g).forEach(function (c) {
          var giudizio = c.giudizio || {};
          c._chiusa = g === 'chiuse';
          c._cerca = piatto([c.datore, c.titolo, elenco(c.sedi).map(function (s) { return s.testo; }).join(' '),
                             nomeDi(dati.categorie, c.categoria), c.stipendio, c.stipendio_note, giudizio.motivo_it,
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
        filtra();
      });
    });
    var attesa = null;
    $('cerca').addEventListener('input', function () {
      clearTimeout(attesa);
      attesa = setTimeout(function () { S.filtri.testo = piatto($('cerca').value).trim(); filtra(); }, 140);
    });
    $('f-categoria').addEventListener('change', function () { S.filtri.categoria = $('f-categoria').value; filtra(); });
    $('f-ral').addEventListener('change', function () { S.filtri.ral = $('f-ral').value; filtra(); });
    $('f-nuove').addEventListener('change', function () { S.filtri.nuove = $('f-nuove').checked; filtra(); });
    $('f-lette').addEventListener('change', function () { S.filtri.lette = $('f-lette').checked; filtra(); });
    $('f-ordine').addEventListener('change', function () { S.ordine = $('f-ordine').value; ridisegna(); });
    $('azzera').addEventListener('click', function () { azzeraFiltri(); filtra(); });
    $('elenco-vuoto-azzera').addEventListener('click', function () { azzeraFiltri(); filtra(); });
    $('altre-bottone').addEventListener('click', function () { S.quante += PASSO; disegna(); });
    $('apri-filtri').addEventListener('click', function () {
      var aperti = $('filtri').classList.toggle('aperti');
      $('apri-filtri').setAttribute('aria-expanded', String(aperti));
    });
    $('scelte-collega-apri').addEventListener('click', function () {
      if (Sinc.stato === 'errore') allinea(S.profilo, true); else apriFinestra('collega');
    });
    $('scelte-pillola').addEventListener('click', function () { apriFinestra('gestisci'); });
    $('scelte-annulla').addEventListener('click', chiudiFinestra);
    $('scelte-chiudi').addEventListener('click', chiudiFinestra);
    $('scelte-conferma').addEventListener('click', confermaCollegamento);
    $('scelte-chiave').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); confermaCollegamento(); } });
    $('scelte-copia').addEventListener('click', copiaLink);
    $('scelte-scollega').addEventListener('click', function () {
      dimenticaCollegamento();
      mostraScelte('scollegato');
      chiudiFinestra();
      avvisoBreve('Dispositivo scollegato. Le scelte già fatte restano qui, ma non si salvano più online.');
    });
    $('scelte-finestra').addEventListener('close', function () { $('scelte-chiave').value = ''; $('scelte-link').value = ''; });
    // Quando si lascia la pagina le scelte in attesa partono subito; quando ci si torna si prendono quelle fatte altrove.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') { inviaSubito(true); return; }
      if (Sinc.chiave && (!Sinc.ultimo || Date.now() - Sinc.ultimo.getTime() > 30000)) allinea(S.profilo, true);
    });
    window.addEventListener('online', function () { if (Sinc.chiave) allinea(S.profilo, true); });
  }

  var comandiCollegati = false;
  function avvia(dati, chiave) {
    if (!dati || !Array.isArray(dati.profili) || !dati.profili.length) {
      mostraAvviso('Dati non validi', 'Il file dei dati non ha il formato atteso: il sito va ricostruito.');
      return;
    }
    S.dati = dati;
    S.chiaveSito = chiave || null;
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
    avviaScelte();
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
