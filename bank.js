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
      /* Virement vers un compte joint (« M X OU MME Y ») : proposé comme virement compte commun, et retenu. */
      if (!line.action && line.amount < 0 && /^VIR/.test(line.key) && /\bOU (MME|MLLE|M|MR)\b/.test(line.key)) { line.action = 'joint'; line.origin = 'joint'; line.retain = true; }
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
      : l.action === 'salary' ? '<span class="bk-badge indy">Salaire · déjà saisi, non compté</span>'
      : l.origin === 'rule' ? '<span class="bk-badge rule">Règle</span>'
      : l.origin === 'fixed' ? '<span class="bk-badge fixed">Charge fixe reconnue</span>'
      : l.origin === 'urssaf' ? '<span class="bk-badge fixed">URSSAF · déjà calculée par l’app</span>'
      : l.origin === 'joint' ? '<span class="bk-badge joint">Compte commun reconnu</span>'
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
            /* Une paie revient chaque mois : retenue d'office (le montant peut varier, la règle porte sur le libellé). */
            if (l.action === 'salary' || l.action === 'indy') l.retain = true;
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
    var lines = (m && m.bankLines) || [], cats = {}, fixed = 0, merchants = {}, indy = 0, salary = 0, joint = 0, income = {}, incomeTotal = 0, fromSavings = 0, toSavings = 0;
    lines.forEach(function (l) {
      var a = Math.abs(l.amount);
      if (l.action === 'fixed') { fixed += a; return; }
      if (l.action === 'ignore') return;
      if (l.action === 'indy') { indy += l.amount; return; }
      /* Paie d'un employeur (CDD…) : tu la saisis toi-même dans le mois, le relevé ne fait que la montrer. */
      if (l.action === 'salary') { salary += l.amount; return; }
      if (l.action === 'joint') { joint += a; return; }
      if (l.action === 'from-savings') { fromSavings += Math.abs(l.amount); return; }
      if (l.action === 'to-savings') { toSavings += Math.abs(l.amount); return; }
      if (l.action === 'income') { var ic = (l.category || 'Rentrée · Autre').replace(/^Rentrée · /, ''); income[ic] = (income[ic] || 0) + Math.abs(l.amount); incomeTotal += Math.abs(l.amount); return; }
      var sign = l.action.indexOf('refund') === 0 ? -1 : 1, c = l.category || 'Autre';
      cats[c] = (cats[c] || 0) + sign * a;
      if (sign > 0) { var key = C.bankKey(l.label).replace(/^(CB|PRLV SEPA|VIR INST|VIR SEPA|VIREMENT) /, ''); merchants[key] = merchants[key] || { label: key, total: 0, count: 0 }; merchants[key].total += a; merchants[key].count++; }
    });
    var total = Object.keys(cats).reduce(function (s, k) { return s + cats[k]; }, 0);
    return { cats: cats, total: total, fixed: fixed, merchants: merchants, count: lines.length, joint: joint, indy: indy, salary: salary, income: income, incomeTotal: incomeTotal, fromSavings: fromSavings, toSavings: toSavings };
  }
  function resumeButton(monthKey) {
    var p = (state.bankPending || []).find(function (x) { return !monthKey || (x.months || []).indexOf(monthKey) !== -1; });
    if (!p) return '';
    var n = Object.keys(p.draft || {}).length;
    return '<button type="button" class="bk-pill" data-bank-resume="' + esc(p.id) + '" data-demo-lock title="' + esc(p.fileName) + (n ? ' · ' + n + ' choix gardé' + (n > 1 ? 's' : '') : '') + ' · bilan incomplet">' +
      '<i></i>' + (p.left ? p.left + ' à classer' : 'Relevé en cours') + ' · <b>Reprendre</b></button>';
  }

  /* Couleur et pictogramme de chaque catégorie (traits 24×24, même style que le reste de l'app). */
  var CAT_STYLE = {
    'Courses': ['#16a34a', '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.4a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.6L21 7H6"/>'],
    'Restaurants & sorties': ['#f97316', '<path d="M4 3v8a3 3 0 0 0 6 0V3M7 3v18M17 3c-2 2-3 5-3 8h4v10"/>'],
    'Shopping & vêtements': ['#db2777', '<path d="M6 7h12l1 14H5L6 7z"/><path d="M9 7a3 3 0 0 1 6 0"/>'],
    'Beauté & soins': ['#c026d3', '<path d="M12 3l2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5z"/>'],
    'Cadeaux': ['#e11d48', '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13M12 8c-2-4-6-4-6-1.5S10 8 12 8zm0 0c2-4 6-4 6-1.5S14 8 12 8z"/>'],
    'Loisirs & voyages': ['#0ea5e9', '<path d="M3 13l7-2 5-7 2 1-3 7 5 1 2-2 1 1-2 4-4 1-9 2z"/>'],
    'Carburant (essence, gasoil)': ['#ea580c', '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 8l3 3v6a1.5 1.5 0 0 0 3 0V9l-3-3"/>'],
    'Transport': ['#2563eb', '<rect x="4" y="4" width="16" height="13" rx="3"/><path d="M4 11h16M8 21l1-4M16 21l-1-4"/><circle cx="8" cy="14" r=".5"/><circle cx="16" cy="14" r=".5"/>'],
    'Santé': ['#059669', '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 6-8 11-8 11z"/>'],
    'Abonnements & téléphone': ['#7c3aed', '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'],
    'Maison': ['#a16207', '<path d="M3 11l9-8 9 8M5 10v11h14V10"/>'],
    'Banque & frais': ['#475569', '<path d="M3 10h18L12 4zM5 10v8M9 10v8M15 10v8M19 10v8M3 21h18"/>'],
    'Impôts & taxes': ['#b91c1c', '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>'],
    'Autre': ['#8b8598', '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>']
  };
  function catStyle(c) {
    var base = String(c || 'Autre').replace(/^Pro · /, ''), st = CAT_STYLE[base];
    if (!st) st = /Carburant/.test(base) ? CAT_STYLE['Carburant (essence, gasoil)'] : /Déplacements/.test(base) ? CAT_STYLE['Transport'] : /Repas/.test(base) ? CAT_STYLE['Restaurants & sorties'] : /Téléphone|Logiciels/.test(base) ? CAT_STYLE['Abonnements & téléphone'] : /Banque/.test(base) ? CAT_STYLE['Banque & frais'] : ['#6d5bd0', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'];
    return { color: st[0], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + st[1] + '</svg>' };
  }
  function catBadge(c) { var st = catStyle(c); return '<span class="bk-ico" style="--c:' + st.color + '">' + st.icon + '</span>'; }
  /* « CB ONEBOOKING* ONEB 01/11/26 » → « Onebooking » */
  function merchantName(label) {
    var k = C.bankKey(label).replace(/^(CB|PRLV SEPA|PRLV|VIR INST|VIR SEPA|VIREMENT|VIR)\s+/, '').split('*')[0].replace(/\s+/g, ' ').trim();
    k = k.toLowerCase().replace(/(^|[\s\-'’])\S/g, function (x) { return x.toUpperCase(); });
    return k || label;
  }

  function reportCard(monthKey) {
    var m = state.months.find(function (x) { return x.month === monthKey; });
    var resume = resumeButton(monthKey);
    if (!m || !(m.bankLines || []).length) {
      return '<section class="card bk-report"><div class="card-head"><h3>Où va ton argent</h3>' + resume + '</div>' +
        (resume ? '<p class="note">Termine le classement du relevé pour voir le bilan de ' + esc(monthOnly(monthKey)) + '.</p>' :
          '<p class="note">Importe le relevé de ' + esc(monthOnly(monthKey)) + ' pour voir tes dépenses par catégorie.</p><button type="button" class="btn quiet" data-bank-import data-demo-lock>' + icon('plus') + 'Importer un relevé (CSV)</button>') + '</section>';
    }
    var cur = monthSpending(m);
    var prev = state.months.filter(function (x) { return x.month < monthKey && (x.bankLines || []).length; }).slice(-3).map(monthSpending);
    var avg = function (c) { return prev.length ? prev.reduce(function (s, p) { return s + (p.cats[c] || 0); }, 0) / prev.length : null; };
    var avgTotal = prev.length ? prev.reduce(function (s, p) { return s + p.total; }, 0) / prev.length : null;
    var list = Object.keys(cur.cats).map(function (c) { return { label: c, value: cur.cats[c], avg: avg(c) }; }).filter(function (x) { return Math.abs(x.value) >= 0.005; }).sort(function (a, b) { return b.value - a.value; });
    var max = Math.max.apply(null, list.map(function (x) { return x.value; }).concat([1]));
    var delta = function (v, a) {
      if (a === null) return '';
      if (!a) return v > 0 ? '<em class="up">nouveau</em>' : '';
      var p = (v / a - 1) * 100;
      return Math.abs(p) < 5 ? '<em>stable</em>' : '<em class="' + (p > 0 ? 'up' : 'down') + '">' + (p > 0 ? '↑ ' : '↓ ') + Math.abs(Math.round(p)) + ' %</em>';
    };
    /* Pistes d'effort : catégories en nette hausse, achats répétés chez le même commerçant, petites dépenses qui s'additionnent. */
    var tips = [];
    list.forEach(function (x) { if (x.avg !== null && x.value - x.avg >= 20 && x.value > x.avg * 1.2) tips.push({ c: x.label, title: x.label, amount: x.value, text: money0(x.value - x.avg) + ' de plus que ta moyenne (' + money0(x.avg) + ')' }); });
    Object.keys(cur.merchants).map(function (k) { return cur.merchants[k]; }).filter(function (x) { return x.count >= 2 && x.total >= 30; }).sort(function (a, b) { return b.total - a.total; }).slice(0, 2)
      .forEach(function (x) { tips.push({ c: 'Shopping & vêtements', title: merchantName(x.label), amount: x.total, text: x.count + ' fois ce mois-ci' }); });
    var small = (m.bankLines || []).filter(function (l) { return (l.action === 'perso' || l.action === 'debit-perso') && Math.abs(l.amount) < 20; });
    var smallTotal = small.reduce(function (s, l) { return s + Math.abs(l.amount); }, 0);
    if (small.length >= 5) tips.push({ c: 'Courses', title: 'Petites dépenses', amount: smallTotal, text: small.length + ' achats de moins de 20 €' });
    if (list[0] && list[0].label !== 'Autre' && list[0].value > cur.total * 0.3) tips.push({ c: list[0].label, title: list[0].label, amount: list[0].value, text: Math.round(list[0].value / cur.total * 100) + ' % de tes dépenses courantes' });
    /* Limites fixées dans le bilan de fin d'année : un dépassement passe en tête. */
    var planLimits = (C.planFor(state, monthKey.slice(0, 4)) || {}).catBudgets || {};
    list.forEach(function (x) { if (planLimits[x.label] && x.value > planLimits[x.label]) tips.unshift({ c: x.label, title: x.label, amount: x.value, text: money0(x.value - planLimits[x.label]) + ' au-dessus de ta limite de ' + money0(planLimits[x.label]) }); });
    var seenTip = {};
    tips = tips.filter(function (t) { if (seenTip[t.title]) return false; seenTip[t.title] = true; return true; });
    var top = (m.bankLines || []).filter(function (l) { return l.action !== 'ignore' && l.action !== 'fixed' && l.action !== 'to-savings' && l.action !== 'joint' && l.amount < 0; }).sort(function (a, b) { return a.amount - b.amount; }).slice(0, 5);

    var out = cur.total + cur.fixed + cur.joint, inn = cur.indy + cur.salary + cur.incomeTotal, rest = inn - out;
    var flowMax = Math.max(out, inn, 1);
    var pct = function (v, of) { return Math.max(0, Math.min(100, v / of * 100)); };
    var catRow = function (x) {
      var st = catStyle(x.label), lim = limits[x.label], over = lim && x.value > lim;
      var scale = lim ? Math.max(max, lim) : max;
      return '<div class="bk-cat' + (over ? ' over' : '') + '" style="--c:' + st.color + '">' + catBadge(x.label) + '<span class="bk-cat-name">' + esc(x.label.replace(/ \(essence, gasoil\)/, '')) + '</span>' +
        '<i>' + (lim ? '<u style="left:' + Math.min(100, lim / scale * 100) + '%" title="Limite ' + money0(lim) + '"></u>' : '') + '<b data-w="' + Math.max(3, x.value / scale * 100) + '"></b></i><strong>' + money0(x.value) + (lim ? '<small> / ' + money0(lim) + '</small>' : '') + delta(x.value, x.avg) + '</strong></div>';
    };
    /* Repères du bilan de fin d'année : budget du mois, limites par catégorie, épargne visée. */
    var plan = C.planFor(state, monthKey.slice(0, 4)) || {}, limits = plan.catBudgets || {};
    var notes = [];
    if (cur.fromSavings) notes.push('dont ' + money0(cur.fromSavings) + ' pris sur l’épargne');
    if (cur.toSavings && !plan.savings) notes.push(money0(cur.toSavings) + ' mis de côté');
    var saved = cur.toSavings - cur.fromSavings;

    /* L'addition du mois, la même que le chiffre de l'accueil : toutes les charges fixes comptent, y compris celles payées par Indy. */
    var t = C.calc(state, m), by = C.fixedByPayer(state, monthKey);
    var payerNote = [['indy', 'sur Indy'], ['bank', 'sur ton compte'], ['other', 'ailleurs'], ['unknown', 'compte à préciser']].filter(function (p) { return by[p[0]] > 0.005; }).map(function (p) { return money0(by[p[0]]) + ' ' + p[1]; }).join(' · ') +
      (by.joint > 0.005 ? ' · hors ' + money0(by.joint) + ' payés par le compte commun' : '');
    /* Charges payées par le compte courant mais absentes du relevé de ce mois. */
    var missingFixed = by.list.filter(function (x) { return x.payer === 'bank' && x.fixed.frequency === 'monthly' && !(m.bankLines || []).some(function (l) { return l.action === 'fixed' && l.fixedId === x.fixed.id; }); });
    /* L'addition en image : ce qui est entré d'un côté, ce qui est parti de l'autre, le reste (ou le manque) au bout. */
    var inTotal = t.revenue + t.extra + t.vatDeduct;
    /* Total versé sur le compte commun depuis janvier (jusqu'à ce mois). */
    var jointYear = state.months.filter(function (x) { return x.month.slice(0, 4) === monthKey.slice(0, 4) && x.month <= monthKey; }).reduce(function (s, x) { return s + monthSpending(x).joint; }, 0);
    var parts = [
      { k: 'urssaf', label: 'URSSAF', value: t.urssaf, color: '#f59e0b', note: '' },
      { k: 'fixed', label: 'Charges fixes', value: t.fixed, color: '#139c93', note: payerNote },
      { k: 'joint', label: 'Compte commun', value: cur.joint, color: '#2563eb', note: jointYear > cur.joint + 0.005 ? money0(jointYear) + ' versés depuis janvier' : 'loyer, courses du foyer' },
      { k: 'spent', label: 'Dépenses courantes', value: t.spent - cur.joint, color: '#9b45e0', note: 'relevé et saisies' },
      { k: 'debits', label: 'Débits du mois', value: t.debits, color: '#e0457b', note: '' }
    ].filter(function (x) { return x.value > 0.005; });
    var outTotal = parts.reduce(function (s, x) { return s + x.value; }, 0);
    var scale = Math.max(inTotal, outTotal, 1);
    var bar = '<div class="bk-wf">' +
      '<div class="bk-wf-in" style="width:' + (inTotal / scale * 100) + '%"><span>Entré · ' + money0(inTotal) + '</span></div>' +
      '<div class="bk-wf-out">' + parts.map(function (x) { return '<i style="width:' + (x.value / scale * 100) + '%;background:' + x.color + '" title="' + esc(x.label) + ' · ' + money0(x.value) + '"></i>'; }).join('') +
        (t.pocket > 0 ? '<i class="rest" style="width:' + (t.pocket / scale * 100) + '%" title="Dans ta poche · ' + money0(t.pocket) + '"></i>' : '') + '</div>' +
      (t.pocket < 0 ? '<div class="bk-wf-mark" style="left:' + (inTotal / scale * 100) + '%"><span>manque ' + money0(-t.pocket) + '</span></div>' : '') +
      '</div>';
    var tiles = '<div class="bk-wf-tiles">' + parts.map(function (x) {
      var extra = x.k === 'fixed' && missingFixed.length ? '<em class="up" title="' + esc(missingFixed.map(function (y) { return y.fixed.label; }).join(', ')) + '">' + missingFixed.length + ' pas vue' + (missingFixed.length > 1 ? 's' : '') + ' sur le relevé : ' + esc(missingFixed.map(function (y) { return y.fixed.label; }).join(', ')) + '</em>' : '';
      return '<div class="bk-wf-tile" style="--c:' + x.color + '"><span><i></i>' + esc(x.label) + '</span><b>' + money0(x.value) + '</b>' + (x.note ? '<small>' + x.note + '</small>' : '') + extra + '</div>';
    }).join('') + '</div>';
    var addition = '<div class="bk-pocket ' + (t.pocket >= 0 ? 'pos' : 'neg') + '"><b class="bk-big">' + (t.pocket < 0 ? '−' : '') + money(Math.abs(t.pocket)) + '</b>' +
      '<small>dans ta poche · ' + money0(inTotal) + ' entrés' + (t.extra ? ' (dont ' + money0(t.extra) + ' d’autres rentrées)' : '') + ' − ' + money0(outTotal) + ' partis</small></div>' + bar;

    return '<section class="card bk-report">' +
      '<div class="card-head"><h3>Où va ton argent · ' + esc(monthOnly(monthKey)) + '</h3><div class="bk-head-actions">' + resume + '<button type="button" class="link" data-bank-import data-demo-lock>Importer un relevé</button></div></div>' +
      '<div class="bk-hero">' +
        '<div class="bk-out"><span class="bk-kicker">Ton mois en ' + esc(monthOnly(monthKey)) + '</span>' + addition +
          (plan.budget ? '<div class="bk-budget' + (cur.total > plan.budget ? ' over' : '') + '"><span>Budget dépenses courantes</span><i><b style="width:' + pct(cur.total, plan.budget) + '%"></b></i><small>' + (cur.total > plan.budget ? money0(cur.total - plan.budget) + ' au-dessus de ' + money0(plan.budget) : 'reste ' + money0(plan.budget - cur.total) + ' sur ' + money0(plan.budget)) + '</small></div>' : '') +
        '</div>' +
        '<div class="bk-flow"><span class="bk-kicker">Sur ton compte courant</span>' +
          (avgTotal !== null ? '<small class="bk-vs">Dépenses courantes du relevé ' + delta(cur.total, avgTotal) + ' vs ta moyenne</small>' : '') +
          '<div class="bk-flow-row in"><span>Entré</span><i><b style="width:' + pct(inn, flowMax) + '%"></b></i><strong>' + money0(inn) + '</strong></div>' +
          '<div class="bk-flow-row out"><span>Sorti</span><i><b style="width:' + pct(out, flowMax) + '%"></b></i><strong>' + money0(out) + '</strong></div>' +
          '<div class="bk-rest ' + (rest >= 0 ? 'pos' : 'neg') + '"><span>Solde du mois</span><b>' + (rest >= 0 ? '+ ' : '− ') + money0(Math.abs(rest)) + '</b></div>' +
          (plan.savings ? '<div class="bk-save' + (saved >= plan.savings ? ' ok' : '') + '"><span>Épargne du mois</span><b>' + (saved < 0 ? '− ' : '') + money0(Math.abs(saved)) + ' <small>/ ' + money0(plan.savings) + '</small></b></div>' : '') +
          '<small>' + [cur.indy ? 'Indy ' + money0(cur.indy) : '', cur.salary ? 'salaires ' + money0(cur.salary) : '', cur.incomeTotal ? 'autres rentrées ' + money0(cur.incomeTotal) : ''].filter(Boolean).join(' + ') + (notes.length ? ' · ' + notes.join(' · ') : '') + '</small>' +
        '</div>' +
        tiles +
      '</div>' +
      '<div class="bk-cols">' +
        '<div><h4>Par catégorie</h4><div class="bk-cats">' + list.slice(0, 5).map(catRow).join('') + '</div>' +
          (list.length > 5 ? '<details class="bk-more"><summary>Voir les ' + (list.length - 5) + ' autres</summary><div class="bk-cats">' + list.slice(5).map(catRow).join('') + '</div></details>' : '') +
          (prev.length ? '' : '<p class="note">La comparaison avec ta moyenne apparaîtra dès le prochain relevé importé.</p>') +
        '</div>' +
        '<div>' +
          (tips.length ? '<h4>Où faire des efforts</h4><div class="bk-tips">' + tips.slice(0, 3).map(function (t) {
            return '<div class="bk-tip">' + catBadge(t.c) + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.text) + '</small></span><strong>' + money0(t.amount) + '</strong></div>';
          }).join('') + '</div>' : '') +
          (top.length ? '<h4>Plus grosses dépenses</h4><div class="bk-top">' + top.map(function (l) {
            var name = merchantName(l.label);
            return '<div><span class="bk-init" style="--c:' + catStyle(l.category).color + '">' + esc(name.charAt(0)) + '</span><span class="bk-top-name"><b>' + esc(name) + '</b><small>' + shortDate(l.date) + (l.category ? ' · ' + esc(l.category.replace(/^(Pro|Rentrée) · /, '').replace(/ \(essence, gasoil\)/, '')) : '') + '</small></span><strong>' + money(Math.abs(l.amount)) + '</strong></div>';
          }).join('') + '</div>' : '') +
        '</div>' +
      '</div>' +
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
