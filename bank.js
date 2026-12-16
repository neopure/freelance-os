/* Freelance OS · relevé bancaire : import du CSV ligne par ligne, et bilan mensuel des dépenses.
   Rien n'est deviné en silence : chaque ligne est classée par une règle retenue, reconnue comme une
   charge fixe au centime près, ou choisie à la main. L'import n'a lieu que si le solde tombe juste
   et que toutes les lignes sont classées. */
(function () {
  'use strict';

  /* Catégories perso (ta consommation) et pro (dépenses de l'activité) : chaque classement propose la bonne liste. */
  var CATEGORIES = ['Courses', 'Restaurants & sorties', 'Shopping & vêtements', 'Beauté & soins', 'Cadeaux', 'Loisirs & voyages',
    'Carburant (essence, gasoil)', 'Transport', 'Santé', 'Abonnements & téléphone', 'Maison', 'Banque & frais', 'Impôts & taxes', 'Autre'];
  var PRO_CATEGORIES = ['Pro · Logiciels & abonnements', 'Pro · Matériel & équipement', 'Pro · Carburant (essence, gasoil)', 'Pro · Déplacements', 'Pro · Repas & réception',
    'Pro · Communication & publicité', 'Pro · Formation', 'Pro · Sous-traitance', 'Pro · Banque & assurance pro', 'Pro · Téléphone & internet', 'Pro · Autre'];
  /* Argent qui rentre hors activité : compté dans ta poche, jamais dans ton CA ni l'URSSAF. */
  var INCOME_CATEGORIES = ['Rentrée · Vente d’objets (Leboncoin, Vinted…)', 'Rentrée · Remboursement d’un proche', 'Rentrée · Cadeau reçu',
    'Rentrée · Remboursement santé (CPAM, mutuelle)', 'Rentrée · Aides & allocations (CAF…)', 'Rentrée · Impôts remboursés', 'Rentrée · Autre'];
  function isPro(action) { return /pro$/.test(action || ''); }
  function categoriesFor(action) { return action === 'income' ? INCOME_CATEGORIES : isPro(action) ? PRO_CATEGORIES : CATEGORIES; }
  /* Première idée de catégorie d'après des enseignes courantes ; modifiable, et retenue ensuite par la règle. */
  var GUESS = [
    [/SUPER U|HYPER U|CARREFOUR|LIDL|AUCHAN|LECLERC|INTERMARCHE|MONOPRIX|FRANPRIX|CASINO|PICARD|BIOCOOP|GRAND FRAIS/, 'Courses'],
    [/TACOS|MCDO|MC DONALD|BURGER|KFC|SUSHI|PIZZA|RESTAU|BRASSERIE|CAFE|BAR |UBER ?EATS|DELIVEROO/, 'Restaurants & sorties'],
    [/AMAZON|VINTED|UNIQLO|ZARA|H&M|PRIMARK|DECATHLON|FNAC|IKEA|LEBONCOIN/, 'Shopping & vêtements'],
    [/RITUALS|SEPHORA|NOCIBE|BARBE|COIFF/, 'Beauté & soins'],
    [/TOTAL|ESSO|SHELL|\bBP\b|AVIA|AGIP|CARBU|STATION|DYNEFF/, 'Carburant (essence, gasoil)'],
    [/TAM |SNCF|RATP|AUTOROUTE|PARK|UBER(?! ?EATS)|BLABLA|PEAGE/, 'Transport'],
    [/PHARMA|MUTUELLE|SANTE|MEDECIN|DOCTOLIB/, 'Santé'],
    [/BOUYGUES|ORANGE|SFR|FREE MOBILE|NETFLIX|SPOTIFY|DEEZER|APPLE\.COM|GOOGLE|ANTHROPIC|OPENAI|ADOBE|CANAL/, 'Abonnements & téléphone'],
    [/DIRECTION GENERALE|DGFIP|IMPOT|TRESOR PUBLIC/, 'Impôts & taxes'],
    [/COTISATION|FORFAIT|FRAIS|AGIOS|COMMISSION/, 'Banque & frais'],
    [/BOOKING|AIRBNB|ONEBOOKING|CINEMA|FNAC SPECTACLE|TICKET/, 'Loisirs & voyages']
  ];
  var GUESS_PRO = [
    [/ANTHROPIC|OPENAI|ADOBE|CANVA|NOTION|GOOGLE|APPLE\.COM|MICROSOFT|DROPBOX|FIGMA|SPOTIFY/, 'Pro · Logiciels & abonnements'],
    [/TOTAL|ESSO|SHELL|\bBP\b|AVIA|AGIP|CARBU|STATION|DYNEFF/, 'Pro · Carburant (essence, gasoil)'],
    [/AUTOROUTE|PEAGE|SNCF|PARK|UBER(?! ?EATS)|TAM /, 'Pro · Déplacements'],
    [/BOUYGUES|ORANGE|SFR|FREE/, 'Pro · Téléphone & internet'],
    [/THOMANN|BOULANGER|DARTY|LDLC|FNAC/, 'Pro · Matériel & équipement']
  ];
  var GUESS_INCOME = [
    [/LEBONCOIN|LE BON COIN|VINTED|BACK ?MARKET|EBAY/, 'Rentrée · Vente d’objets (Leboncoin, Vinted…)'],
    [/CPAM|AMELI|MUTUELLE|MSP|HARMONIE|ALAN/, 'Rentrée · Remboursement santé (CPAM, mutuelle)'],
    [/\bCAF\b|ALLOCATION|FRANCE TRAVAIL|POLE EMPLOI/, 'Rentrée · Aides & allocations (CAF…)'],
    [/DIRECTION GENERALE|DGFIP|TRESOR PUBLIC/, 'Rentrée · Impôts remboursés']
  ];
  function guessCategory(key, action) {
    var list = action === 'income' ? GUESS_INCOME : isPro(action) ? GUESS_PRO : GUESS;
    for (var i = 0; i < list.length; i++) if (list[i][0].test(key + ' ')) return list[i][1];
    return '';
  }
  var ACTION_NEEDS_CATEGORY = { income: 1, perso: 1, pro: 1, 'debit-perso': 1, 'debit-pro': 1, 'refund-perso': 1, 'refund-pro': 1 };

  function fixedLabel(id) { var f = state.fixed.find(function (x) { return x.id === id; }); return f ? f.label : ''; }
  function shortDate(d) { return d.slice(8, 10) + '/' + d.slice(5, 7); }

  /* ---------- Classement automatique ---------- */
  function classify(parsed, draft) {
    var used = {};
    draft = draft || {};
    return parsed.lines.map(function (l) {
      /* Virements émis (vers un autre compte, un proche…) : à redemander chaque mois, donc pas retenus par défaut. */
      /* Virements reçus (d'une personne, d'une vente…) : ponctuels, pas retenus par défaut non plus. */
      var transfer = (l.amount < 0 && /^VIR(EMENT)?\b/.test(l.key) && !/PERMANENT/.test(l.key)) || l.amount > 0;
      var line = Object.assign({}, l, { action: '', category: '', fixedId: '', debitLabel: '', origin: '', retain: !transfer, done: state.bankSeen.indexOf(l.id) !== -1 });
      if (line.done) return line;
      /* Choix déjà faits sur cette ligne lors d'une séance précédente : ils priment. */
      var d = draft[l.id];
      if (d && d.action && (d.action !== 'fixed' || fixedLabel(d.fixedId))) {
        Object.assign(line, { action: d.action, category: d.category || '', fixedId: d.fixedId || '', debitLabel: d.debitLabel || '', retain: d.retain !== false, origin: 'draft' });
        line.near = line.action ? [] : C.fixedNear(state, line);
        if (line.action === 'fixed') used[line.month + line.fixedId] = true;
        return line;
      }
      var rule = C.matchBankRule(state.bankRules, line);
      /* Lien vers une charge supprimée ou terminée ce mois-là : on redemande plutôt que de se tromper. */
      if (rule && rule.action === 'fixed' && !state.fixed.some(function (f) { return f.id === rule.fixedId && C.fixedActive(f, line.month); })) rule = null;
      if (rule) {
        line.action = rule.action; line.category = rule.category || '';
        line.fixedId = rule.fixedId || ''; line.debitLabel = rule.label || ''; line.origin = 'rule';
      } else {
        /* Charge fixe au centime près, et une seule possible ce mois-là : reconnue d'office. */
        var hits = C.fixedMatches(state, line).filter(function (f) { return !used[line.month + f.id]; });
        if (hits.length === 1) { line.action = 'fixed'; line.fixedId = hits[0].id; line.origin = 'fixed'; }
      }
      if (line.action === 'fixed') used[line.month + line.fixedId] = true;
      /* URSSAF : l'app la calcule déjà d'après tes recettes, le prélèvement ne doit jamais être compté en plus. */
      if (!line.action && line.amount < 0 && /URSSAF/.test(line.key)) { line.action = 'ignore'; line.origin = 'urssaf'; line.retain = false; }
      if (!line.category) line.category = guessCategory(line.key, line.action);
      line.near = line.action ? [] : C.fixedNear(state, line);
      return line;
    });
  }
  function lineReady(l) {
    if (l.done) return true;
    if (!l.action) return false;
    if (l.action === 'fixed') return !!fixedLabel(l.fixedId);
    if (ACTION_NEEDS_CATEGORY[l.action] && categoriesFor(l.action).indexOf(l.category) === -1) return false;
    if (l.action.indexOf('debit') === 0 && !String(l.debitLabel || l.label).trim()) return false;
    return true;
  }

  /* ---------- Écran d'import ---------- */
  function rowHtml(l, i) {
    var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    var badge = l.done ? '<span class="bk-badge done">Déjà importée</span>'
      : l.action === 'indy' ? '<span class="bk-badge indy">Virement Indy · non compté</span>'
      : l.origin === 'rule' ? '<span class="bk-badge rule">Règle</span>'
      : l.origin === 'fixed' ? '<span class="bk-badge fixed">Charge fixe reconnue</span>'
      : l.origin === 'urssaf' ? '<span class="bk-badge fixed">URSSAF · déjà calculée par l’app</span>'
      : !l.action ? '<span class="bk-badge todo">À classer</span>' : '';
    var hint = !l.action && l.near && l.near.length ? '<small class="bk-hint">Proche de : ' + l.near.map(function (f) { return esc(f.label) + ' (' + money(C.monthlyAmount(f)) + ')'; }).join(', ') + '</small>' : '';
    var controls = '';
    if (!l.done) {
      /* Un seul menu : le classement, ou directement la charge fixe à laquelle lier ce prélèvement. */
      var cur = l.action === 'fixed' ? 'fixed:' + l.fixedId : l.action;
      var actions = C.bankActionsFor(l).filter(function (a) { return a !== 'fixed'; });
      var charges = '';
      if (l.amount < 0) {
        var near = (l.near || []).map(function (f) { return f.id; });
        var list = state.fixed.filter(function (f) { return C.fixedActive(f, l.month); })
          .sort(function (a, b) { return (near.indexOf(b.id) !== -1) - (near.indexOf(a.id) !== -1) || a.label.localeCompare(b.label); });
        charges = '<optgroup label="Lier à une charge fixe (déjà comptée)">' + list.map(function (f) {
          return opt('fixed:' + f.id, (near.indexOf(f.id) !== -1 ? '≈ ' : '') + f.label + ' · ' + money(C.monthlyAmount(f)), cur);
        }).join('') + '</optgroup>';
      }
      controls = '<select data-bk="action" aria-label="Classement">' + opt('', 'Choisir…', cur) + actions.map(function (a) { return opt(a, C.BANK_ACTIONS[a], cur); }).join('') + charges + '</select>';
      if (l.action === 'fixed') {
        var f0 = state.fixed.find(function (f) { return f.id === l.fixedId; });
        var planned = f0 ? C.monthlyAmount(f0) : 0;
        if (f0 && Math.abs(planned - Math.abs(l.amount)) >= 0.005) controls += '<small class="bk-gap">Prévu ' + money(planned) + ' · prélevé ' + money(Math.abs(l.amount)) + '</small>';
      }
      if (ACTION_NEEDS_CATEGORY[l.action]) controls += '<select data-bk="category" aria-label="Catégorie">' + opt('', isPro(l.action) ? 'Catégorie pro…' : 'Catégorie…', l.category) + categoriesFor(l.action).map(function (c) { return opt(c, c.replace(/^(Pro|Rentrée) · /, ''), l.category); }).join('') + '</select>';
      if (l.action && l.action.indexOf('debit') === 0) controls += '<input type="text" data-bk="debitLabel" value="' + esc(l.debitLabel) + '" placeholder="Nom du débit (ex. ' + esc(l.label.slice(0, 24)) + ')">';
      if (l.action) controls += '<label class="bk-retain"><input type="checkbox" data-bk="retain"' + (l.retain ? ' checked' : '') + '> Retenir pour les prochains relevés</label>';
    }
    return '<div class="bk-row' + (l.done ? ' is-done' : !lineReady(l) ? ' is-todo' : '') + '" data-i="' + i + '">' +
      '<div class="bk-main"><span class="bk-date">' + shortDate(l.date) + '</span><span class="bk-label">' + esc(l.label) + badge + hint + '</span><b class="bk-amt ' + (l.amount < 0 ? 'neg' : 'pos') + '">' + money(l.amount) + '</b></div>' +
      (controls ? '<div class="bk-controls">' + controls + '</div>' : '') + '</div>';
  }
  function summary(lines) {
    var todo = lines.filter(function (l) { return !lineReady(l); }).length;
    var rules = lines.filter(function (l) { return !l.done && l.origin === 'rule'; }).length;
    var fixed = lines.filter(function (l) { return !l.done && l.origin === 'fixed'; }).length;
    var done = lines.filter(function (l) { return l.done; }).length;
    var indy = lines.filter(function (l) { return !l.done && l.action === 'indy'; });
    var indyTotal = indy.reduce(function (s, l) { return s + l.amount; }, 0);
    return '<span class="chip">' + lines.length + ' lignes</span>' + (rules ? '<span class="chip">' + rules + ' par tes règles</span>' : '') +
      (fixed ? '<span class="chip">' + fixed + ' charge' + (fixed > 1 ? 's' : '') + ' fixe' + (fixed > 1 ? 's' : '') + ' reconnue' + (fixed > 1 ? 's' : '') + '</span>' : '') +
      (indy.length ? '<span class="chip">' + indy.length + ' virement' + (indy.length > 1 ? 's' : '') + ' Indy · ' + money0(indyTotal) + ', non compté' + (indy.length > 1 ? 's' : '') + '</span>' : '') +
      (done ? '<span class="chip">' + done + ' déjà importée' + (done > 1 ? 's' : '') + '</span>' : '') +
      '<span class="chip ' + (todo ? 'warn' : 'ok') + '">' + (todo ? todo + ' à classer' : 'Tout est classé') + '</span>';
  }

  function pendingId(parsed) { return parsed.open && parsed.close ? parsed.open.date + '/' + parsed.close.date + '/' + parsed.lines.length : ''; }
  function findPending(id) { return (state.bankPending || []).find(function (p) { return p.id === id; }); }
  /* Garde le relevé et les choix des lignes pas encore importées ; le retire quand tout est importé. */
  function keepPending(parsed, text, fileName, lines) {
    var id = pendingId(parsed), left = lines.filter(function (l) { return !l.done; });
    state.bankPending = (state.bankPending || []).filter(function (p) { return p.id !== id; });
    if (!left.length) return 0;
    var draft = {};
    left.forEach(function (l) { if (l.action && l.origin !== 'rule' && l.origin !== 'fixed' && l.origin !== 'urssaf') draft[l.id] = { action: l.action, category: l.category, fixedId: l.fixedId, debitLabel: l.debitLabel, retain: l.retain }; });
    var months = left.map(function (l) { return l.month; }).filter(function (m, i, a) { return a.indexOf(m) === i; });
    state.bankPending.push({ id: id, fileName: fileName || 'Relevé', text: text, draft: draft, left: left.filter(function (l) { return !lineReady(l); }).length, months: months, saved: new Date().toISOString() });
    return left.length;
  }
  function openImport(text, fileName) {
    var parsed = C.parseBankCsv(text);
    if (parsed.errors.length || !parsed.lines.length) { toast(parsed.errors[0] || 'Aucun mouvement trouvé dans ce fichier.'); return; }
    var prior = findPending(pendingId(parsed));
    var lines = classify(parsed, prior && prior.draft);
    var onlyTodo = false;
    var balance = parsed.balanceOk
      ? '<div class="bk-check ok">Solde vérifié : ' + money(parsed.open.balance) + ' au ' + shortDate(parsed.open.date) + ' → ' + money(parsed.close.balance) + ' au ' + shortDate(parsed.close.date) + '</div>'
      : '<div class="bk-check bad">' + (parsed.diff === null ? 'Soldes de début et de fin introuvables dans le fichier' : 'Le solde ne tombe pas juste (écart de ' + money(parsed.diff) + ')') + ' : import impossible. Vérifie que le fichier est complet.</div>';
    var body = '<p class="import-note">' + esc(fileName || 'Relevé') + ' · tes recettes ne sont pas touchées : seules les dépenses et débits sont ajoutés au mois.</p>' + balance +
      '<div class="chips bk-sum" data-bk-sum></div><label class="bk-filter"><input type="checkbox" data-bk-filter> Afficher seulement les lignes à classer</label><div class="bk-list" data-bk-list></div>';
    openSheet('Importer un relevé', body, '<span class="preview" data-bk-left></span><button type="button" class="btn quiet" data-close>Annuler</button><button type="button" class="btn quiet" data-bk-later>Garder pour plus tard</button><button class="btn" type="submit" data-bk-go>Importer</button>', function (form, modal) {
      q('[data-bk-later]', form).onclick = function () {
        if (!parsed.balanceOk) { toast('Le solde ne tombe pas juste : ce fichier ne peut pas être gardé.'); return; }
        var left = keepPending(parsed, text, fileName, lines);
        save(); closeSheet(); render();
        toast(left ? 'Relevé gardé : tes choix sont enregistrés, rien n’est encore importé' : 'Rien à garder : tout est déjà importé');
      };
      modal.classList.add('wide');
      var list = q('[data-bk-list]', form);
      var paint = function () {
        list.innerHTML = lines.map(function (l, i) { return onlyTodo && lineReady(l) ? '' : rowHtml(l, i); }).join('') || '<p class="note">Toutes les lignes sont classées.</p>';
        refresh();
      };
      var refresh = function () {
        q('[data-bk-sum]', form).innerHTML = summary(lines);
        var todo = lines.filter(function (l) { return !lineReady(l); }).length;
        var go = q('[data-bk-go]', form);
        var ready = lines.filter(function (l) { return !l.done && lineReady(l); }).length;
        go.disabled = !parsed.balanceOk || !ready;
        go.textContent = todo && ready ? 'Importer les ' + ready + ' classées' : 'Importer';
        q('[data-bk-left]', form).textContent = !parsed.balanceOk ? 'Solde incorrect' : todo ? todo + ' ligne' + (todo > 1 ? 's' : '') + ' à classer, gardée' + (todo > 1 ? 's' : '') + ' pour plus tard' : 'Prêt à importer';
      };
      var update = function (el) {
        var row = el.closest('[data-i]'), l = lines[Number(row.dataset.i)], k = el.dataset.bk;
        if (k === 'retain') l.retain = el.checked;
        else {
          l[k] = el.value;
          if (k === 'action') {
            l.origin = '';
            if (/^fixed:/.test(l.action)) { l.fixedId = l.action.slice(6); l.action = 'fixed'; l.retain = true; }
            /* Passer de perso à pro (ou l'inverse) : la catégorie doit venir de la bonne liste. */
            if (categoriesFor(l.action).indexOf(l.category) === -1) l.category = guessCategory(l.key, l.action);
          }
        }
        if (k === 'action') { row.outerHTML = rowHtml(l, Number(row.dataset.i)); }
        else row.classList.toggle('is-todo', !lineReady(l));
        refresh();
      };
      form.addEventListener('change', function (e) {
        if (e.target.matches('[data-bk-filter]')) { onlyTodo = e.target.checked; paint(); return; }
        if (e.target.dataset.bk) update(e.target);
      });
      form.addEventListener('input', function (e) { if (e.target.dataset.bk === 'debitLabel') update(e.target); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!parsed.balanceOk) return;
        /* Import partiel : seules les lignes entièrement classées sont importées, le reste est gardé avec tes choix. */
        var todo = lines.filter(function (l) { return !l.done && lineReady(l); });
        if (!todo.length) return;
        var r = C.applyBankImport(state, todo, 'releve:' + parsed.open.date + '/' + parsed.close.date);
        if (r.error) { toast(r.error); return; }
        todo.forEach(function (l) { if (l.retain) C.rememberBankRule(state, l); l.done = true; });
        var left = keepPending(parsed, text, fileName, lines);
        save(); closeSheet();
        if (r.months.length) { state.dashboardMonth = r.months[r.months.length - 1]; ui.view = 'dashboard'; }
        ui.animate = true; render();
        toast(left ? todo.length + ' lignes importées · ' + left + ' gardée' + (left > 1 ? 's' : '') + ' pour plus tard' : r.months.length ? 'Relevé importé : ' + r.months.map(monthName).join(', ') : 'Rien de nouveau dans ce relevé');
      });
      paint();
    });
  }
  function pick() {
    var input = document.createElement('input');
    input.type = 'file'; input.accept = '.csv,text/csv';
    input.onchange = function () {
      var file = input.files[0]; if (!file) return;
      file.arrayBuffer().then(function (buf) {
        var text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { text = new TextDecoder('windows-1252').decode(buf); }
        openImport(text, file.name);
      });
    };
    input.click();
  }

  /* ---------- Bilan mensuel ---------- */
  /* Dépenses d'un mois d'après les lignes du relevé : remboursements déduits, charges fixes à part. */
  function monthSpending(m) {
    var lines = (m && m.bankLines) || [], cats = {}, fixed = 0, merchants = {}, indy = 0, income = {}, incomeTotal = 0, fromSavings = 0, toSavings = 0;
    lines.forEach(function (l) {
      var a = Math.abs(l.amount);
      if (l.action === 'fixed') { fixed += a; return; }
      if (l.action === 'ignore') return;
      if (l.action === 'indy') { indy += l.amount; return; }
      if (l.action === 'from-savings') { fromSavings += Math.abs(l.amount); return; }
      if (l.action === 'to-savings') { toSavings += Math.abs(l.amount); return; }
      if (l.action === 'income') { var ic = (l.category || 'Rentrée · Autre').replace(/^Rentrée · /, ''); income[ic] = (income[ic] || 0) + Math.abs(l.amount); incomeTotal += Math.abs(l.amount); return; }
      var sign = l.action.indexOf('refund') === 0 ? -1 : 1, c = l.category || 'Autre';
      cats[c] = (cats[c] || 0) + sign * a;
      if (sign > 0) { var key = C.bankKey(l.label).replace(/^(CB|PRLV SEPA|VIR INST|VIR SEPA|VIREMENT) /, ''); merchants[key] = merchants[key] || { label: key, total: 0, count: 0 }; merchants[key].total += a; merchants[key].count++; }
    });
    var total = Object.keys(cats).reduce(function (s, k) { return s + cats[k]; }, 0);
    return { cats: cats, total: total, fixed: fixed, merchants: merchants, count: lines.length, indy: indy, income: income, incomeTotal: incomeTotal, fromSavings: fromSavings, toSavings: toSavings };
  }
  function resumeButton(monthKey) {
    var p = (state.bankPending || []).find(function (x) { return !monthKey || (x.months || []).indexOf(monthKey) !== -1; });
    if (!p) return '';
    var n = Object.keys(p.draft || {}).length;
    return '<div class="bk-resume"><span>Relevé en cours : <b>' + esc(p.fileName) + '</b>' + (p.left ? ' · ' + p.left + ' ligne' + (p.left > 1 ? 's' : '') + ' à classer' : '') + (n ? ' · ' + n + ' choix gardé' + (n > 1 ? 's' : '') : '') + '. Le bilan ci-dessous est incomplet.</span>' +
      '<button type="button" class="btn" data-bank-resume="' + esc(p.id) + '" data-demo-lock>Reprendre</button></div>';
  }
  function reportCard(monthKey) {
    var m = state.months.find(function (x) { return x.month === monthKey; });
    var resume = resumeButton(monthKey);
    if (resume && (!m || !(m.bankLines || []).length)) return '<section class="card bk-report"><div class="card-head"><h3>Où va ton argent</h3></div>' + resume + '</section>';
    if (!m || !(m.bankLines || []).length) {
      return '<section class="card bk-report"><div class="card-head"><h3>Où va ton argent</h3></div><p class="note">Importe le relevé de ' + esc(monthOnly(monthKey)) + ' pour voir tes dépenses par catégorie.</p>' +
        '<button type="button" class="btn quiet" data-bank-import data-demo-lock>' + icon('plus') + 'Importer un relevé (CSV)</button></section>';
    }
    var cur = monthSpending(m);
    var prev = state.months.filter(function (x) { return x.month < monthKey && (x.bankLines || []).length; }).slice(0, 3).map(monthSpending);
    var avg = function (c) { return prev.length ? prev.reduce(function (s, p) { return s + (p.cats[c] || 0); }, 0) / prev.length : null; };
    var avgTotal = prev.length ? prev.reduce(function (s, p) { return s + p.total; }, 0) / prev.length : null;
    var list = Object.keys(cur.cats).map(function (c) { return { label: c, value: cur.cats[c], avg: avg(c) }; }).filter(function (x) { return Math.abs(x.value) >= 0.005; }).sort(function (a, b) { return b.value - a.value; });
    var max = Math.max.apply(null, list.map(function (x) { return x.value; }).concat([1]));
    var delta = function (v, a) {
      if (a === null) return '';
      if (!a) return v > 0 ? '<em class="up">nouveau</em>' : '';
      var p = (v / a - 1) * 100;
      return Math.abs(p) < 5 ? '<em>stable</em>' : '<em class="' + (p > 0 ? 'up' : 'down') + '">' + (p > 0 ? '+' : '') + Math.round(p) + ' %</em>';
    };
    /* Pistes d'effort : catégories en nette hausse, achats répétés chez le même commerçant, petites dépenses qui s'additionnent. */
    var tips = [];
    list.forEach(function (x) { if (x.avg !== null && x.value - x.avg >= 20 && x.value > x.avg * 1.2) tips.push('<b>' + esc(x.label) + '</b> : ' + money0(x.value) + ', soit ' + money0(x.value - x.avg) + ' de plus que ta moyenne (' + money0(x.avg) + ').'); });
    Object.keys(cur.merchants).map(function (k) { return cur.merchants[k]; }).filter(function (x) { return x.count >= 2 && x.total >= 30; }).sort(function (a, b) { return b.total - a.total; }).slice(0, 2)
      .forEach(function (x) { tips.push('<b>' + esc(x.label) + '</b> : ' + x.count + ' fois ce mois-ci, ' + money0(x.total) + ' au total.'); });
    var small = (m.bankLines || []).filter(function (l) { return (l.action === 'perso' || l.action === 'debit-perso') && Math.abs(l.amount) < 20; });
    var smallTotal = small.reduce(function (s, l) { return s + Math.abs(l.amount); }, 0);
    if (small.length >= 5) tips.push('<b>Petites dépenses</b> (moins de 20 €) : ' + small.length + ' achats pour ' + money0(smallTotal) + '.');
    if (list[0] && list[0].label !== 'Autre' && list[0].value > cur.total * 0.3) tips.push('<b>' + esc(list[0].label) + '</b> pèse ' + Math.round(list[0].value / cur.total * 100) + ' % de tes dépenses courantes.');
    var top = (m.bankLines || []).filter(function (l) { return l.action !== 'ignore' && l.action !== 'fixed' && l.amount < 0; }).sort(function (a, b) { return a.amount - b.amount; }).slice(0, 5);
    return '<section class="card bk-report"><div class="card-head"><h3>Où va ton argent · ' + esc(monthOnly(monthKey)) + '</h3><button type="button" class="link" data-bank-import data-demo-lock>Importer un relevé</button></div>' + resume +
      '<div class="year-figs"><div><span class="label">Dépenses courantes</span><b>' + money0(cur.total) + '</b>' + (avgTotal !== null ? '<small>' + delta(cur.total, avgTotal) + ' vs moyenne</small>' : '') + '</div>' +
      '<div><span class="label">Charges fixes prélevées</span><b>' + money0(cur.fixed) + '</b></div><div><span class="label">Total sorti</span><b>' + money0(cur.total + cur.fixed) + '</b></div>' +
      (cur.indy ? '<div><span class="label">Versé par Indy</span><b>' + money0(cur.indy) + '</b><small>pour info, non compté</small></div>' : '') + '</div>' +
      (cur.incomeTotal || cur.fromSavings || cur.toSavings ? '<div class="bk-money">' +
        (cur.incomeTotal ? '<div><span>Autres rentrées</span><b>+ ' + money0(cur.incomeTotal) + '</b><small>' + Object.keys(cur.income).map(function (k) { return esc(k) + ' ' + money0(cur.income[k]); }).join(' · ') + '</small></div>' : '') +
        (cur.fromSavings ? '<div><span>Pris sur l’épargne</span><b>' + money0(cur.fromSavings) + '</b><small>non compté</small></div>' : '') +
        (cur.toSavings ? '<div><span>Mis de côté</span><b>' + money0(cur.toSavings) + '</b><small>non compté</small></div>' : '') + '</div>' : '') +
      '<div class="hbars bk-bars">' + list.map(function (x) {
        return '<div class="hbar"><span>' + esc(x.label) + '</span><i><b data-w="' + Math.max(3, x.value / max * 100) + '"></b></i><strong>' + money0(x.value) + ' ' + delta(x.value, x.avg) + '</strong></div>';
      }).join('') + '</div>' +
      (prev.length ? '' : '<p class="note">La comparaison avec ta moyenne apparaîtra dès le prochain relevé importé.</p>') +
      (tips.length ? '<div class="bk-tips"><h4>Où faire des efforts</h4><ul>' + tips.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul></div>' : '') +
      (top.length ? '<div class="bk-top"><h4>Plus grosses dépenses</h4>' + top.map(function (l) { return '<div><span>' + shortDate(l.date) + ' · ' + esc(l.label) + '</span><b>' + money(Math.abs(l.amount)) + '</b></div>'; }).join('') + '</div>' : '') +
      '</section>';
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-bank-import]')) { e.preventDefault(); if (state.demoMode) { toast('Indisponible en mode démo'); return; } pick(); }
    var res = e.target.closest('[data-bank-resume]');
    if (res) { e.preventDefault(); resume(res.dataset.bankResume); }
  });

  /* Reprend un relevé gardé, avec les choix déjà faits. */
  function resume(id) {
    var p = id ? findPending(id) : (state.bankPending || [])[0];
    if (!p) { toast('Aucun relevé en cours.'); return; }
    openImport(p.text, p.fileName);
  }
  window.FOSBank = { pending: function () { return state.bankPending || []; }, resume: resume, pick: pick, open: openImport, reportCard: reportCard, monthSpending: monthSpending, CATEGORIES: CATEGORIES, PRO_CATEGORIES: PRO_CATEGORIES };
}());
