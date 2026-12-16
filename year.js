/* Freelance OS · bilan de fin d'année et cap de l'année suivante.
   Proposé sur l'accueil de décembre à février (et toujours depuis « Mon compte ») : l'app montre le bilan
   de l'année écoulée, pose quelques questions, puis règle l'objectif de l'année, sa répartition par mois,
   le versement visé, l'épargne, les budgets, les charges fixes et l'accueil. La TVA n'est jamais activée
   d'office : la réponse sert seulement de rappel. */
(function () {
  'use strict';
  var C = window.FOSCore;
  var MONTHS = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];

  function pad(n) { return String(n).padStart(2, '0'); }
  /* Année à préparer : la suivante dès décembre, sinon l'année en cours. */
  function planYear(now) { now = now || new Date(); return String(now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear()); }
  /* Le bilan n'a de sens qu'avec l'année complète : en décembre, il attend que décembre soit saisi ; dès janvier, il est proposé. */
  function inSeason(now, year) {
    now = now || new Date(); var m = now.getMonth();
    if (m <= 1) return true;
    return m === 11 && state.months.some(function (x) { return x.month === (Number(year) - 1) + '-12'; });
  }
  function missingMonths(base) {
    var have = {}; state.months.forEach(function (x) { have[x.month] = true; });
    var out = []; for (var i = 1; i <= 12; i++) if (!have[base + '-' + pad(i)]) out.push(monthOnly(base + '-' + pad(i)));
    return out;
  }
  function parse(v) { var n = C.parseAmount(String(v || '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; }
  function plan(year) { return C.planFor(state, year) || {}; }

  /* Dépenses courantes de l'année d'après les relevés importés. */
  function spendingOf(year) {
    if (!window.FOSBank) return { months: 0, average: 0, cats: [] };
    var list = state.months.filter(function (m) { return m.month.slice(0, 4) === String(year) && (m.bankLines || []).length; }).map(window.FOSBank.monthSpending);
    var cats = {};
    list.forEach(function (s) { Object.keys(s.cats).forEach(function (c) { cats[c] = (cats[c] || 0) + s.cats[c]; }); });
    var total = list.reduce(function (s, x) { return s + x.total; }, 0);
    return {
      months: list.length, average: list.length ? total / list.length : 0,
      cats: Object.keys(cats).map(function (c) { return { label: c, total: cats[c], average: cats[c] / list.length }; }).sort(function (a, b) { return b.total - a.total; })
    };
  }

  function open(year) {
    year = String(year || planYear());
    var base = String(Number(year) - 1);
    var review = C.yearReview(state, base), p = plan(year), spend = spendingOf(base);
    var baseGoal = C.goalFor(state, base), missing = missingMonths(base);
    var vat = C.threshold(state, base, state.vatThreshold);
    var charges = state.fixed.filter(function (f) { return C.fixedActive(f, year + '-01') || C.fixedActive(f, base + '-12'); })
      .filter(function (f) { return C.fixedActive(f, year + '-01'); });
    var cats = (window.FOSBank ? window.FOSBank.CATEGORIES : []).filter(function (c) { return c !== 'Autre'; });
    var catBudgets = p.catBudgets || {};
    var catRows = Object.keys(catBudgets).length ? Object.keys(catBudgets).map(function (c) { return [c, catBudgets[c]]; }) : spend.cats.filter(function (c) { return c.label !== 'Autre' && !/^Pro · /.test(c.label); }).slice(0, 3).map(function (c) { return [c.label, '']; });
    while (catRows.length < 3) catRows.push(['', '']);
    var off = (p.offMonths || []).map(Number);
    var follow = p.follow !== false;

    var tile = function (label, value, note) { return '<div class="fy-tile"><span>' + label + '</span><b>' + value + '</b>' + (note ? '<small>' + note + '</small>' : '') + '</div>'; };
    var step = function (title, sub, body) { return '<section class="fy-step"><h2>' + title + '</h2>' + (sub ? '<p class="fy-sub">' + sub + '</p>' : '') + body + '</section>'; };
    var choice = function (name, value, label, note, checked) {
      return '<label class="fy-choice"><input type="radio" name="' + name + '" value="' + value + '"' + (checked ? ' checked' : '') + '><span><b>' + label + '</b>' + (note ? '<small>' + note + '</small>' : '') + '</span></label>';
    };
    var input = function (name, label, value, ph) { return '<label class="fy-field"><span>' + label + '</span><input name="' + name + '" inputmode="decimal" autocomplete="off" placeholder="' + esc(ph || '0 €') + '" value="' + (value ? esc(String(value).replace('.', ',')) : '') + '"></label>'; };

    var steps = [
      step('Ton bilan ' + base, review.count ? review.count + ' mois saisis. Voici ton année en quelques chiffres.' : 'Aucun mois saisi en ' + base + '.',
        '<div class="fy-tiles">' +
          tile('Chiffre d’affaires', money0(review.revenue), review.goal ? Math.round(review.goalPercent) + ' % de ton objectif de ' + money0(review.goal) : '') +
          tile('Dans ta poche', money0(review.pocket), review.count ? 'soit ' + money0(review.pocket / review.count) + ' par mois' : '') +
          tile('URSSAF', money0(review.urssaf), 'sur ' + money0(review.micro) + ' déclarés') +
          (review.best ? tile('Meilleur mois', esc(monthOnly(review.best.month)), money0(review.best.revenue)) : '') +
          (review.worst ? tile('Mois le plus calme', esc(monthOnly(review.worst.month)), money0(review.worst.revenue)) : '') +
          (spend.months ? tile('Dépenses courantes', money0(spend.average) + ' / mois', spend.cats.slice(0, 2).map(function (c) { return esc(c.label); }).join(', ') + ' en tête') : '') +
        '</div>' +
        (missing.length ? '<p class="fy-warn">' + (missing.length === 1 ? missing[0].charAt(0).toUpperCase() + missing[0].slice(1) + ' pas encore saisi' : missing.length + ' mois pas encore saisis (' + missing.join(', ') + ')') + ' : le bilan porte sur ' + review.count + ' mois, et les objectifs proposés partent de ce CA. Mieux vaut le faire une fois l’année complète.</p>' : '') +
        (review.goal && review.goalPercent >= 100 ? '<p class="fy-win">Objectif ' + base + ' atteint. Bravo.</p>' : '') +
        '<p class="fy-sub">Quelques questions maintenant pour régler l’app sur ' + year + '. Tout reste modifiable ensuite.</p>'),
      step('Combien veux-tu te verser ?', 'Par mois, en ' + year + ', une fois l’URSSAF et tes charges pro payées.',
        input('pay', 'Versement visé par mois', p.pay, 'Ex. 2 000 €') + '<p class="fy-calc" data-fy-pay></p>'),
      step('Ton objectif de CA ' + year, '',
        choice('goal', 'pay', 'Pour ton versement', '<span data-fy-goal-pay>—</span>', p.goalChoice ? p.goalChoice === 'pay' : !!p.pay) +
        choice('goal', 'same', 'Refaire ' + base, money0(Math.round(review.revenue / 100) * 100), p.goalChoice === 'same') +
        choice('goal', 'up10', 'Faire 10 % de plus', money0(Math.round(review.revenue * 1.1 / 100) * 100), p.goalChoice ? p.goalChoice === 'up10' : !p.pay) +
        choice('goal', 'custom', 'Un autre montant', '', p.goalChoice === 'custom') +
        '<div class="fy-custom">' + input('goalCustom', 'Objectif annuel', p.goalChoice === 'custom' ? C.goalFor(state, year) : '', 'Ex. 45 000 €') + '</div>' +
        (baseGoal ? '<p class="fy-sub">Pour mémoire, ton objectif ' + base + ' était de ' + money0(baseGoal) + '.</p>' : '')),
      step('Ton rythme sur l’année', 'L’objectif de chaque mois suit ta saison, pour ne pas te sentir en retard en janvier.',
        choice('follow', 'yes', 'Suivre mon rythme de ' + base, 'Les mois forts de ' + base + ' visent plus haut, les calmes plus bas', follow) +
        choice('follow', 'no', 'Pareil chaque mois', '', !follow) +
        '<p class="fy-label">Mois de pause ou de vacances (rien à viser) :</p><div class="fy-months">' + MONTHS.map(function (m, i) {
          return '<label><input type="checkbox" name="off" value="' + (i + 1) + '"' + (off.indexOf(i + 1) !== -1 ? ' checked' : '') + '><span>' + m + '</span></label>';
        }).join('') + '</div><div class="fy-season" data-fy-season></div>'),
      step('Épargne et dépenses', spend.months ? 'Tes dépenses courantes ont été en moyenne de ' + money0(spend.average) + ' par mois sur tes relevés ' + base + '.' : 'Ces repères s’afficheront dans « Où va ton argent ».',
        input('savings', 'Mettre de côté chaque mois', p.savings, 'Ex. 300 €') +
        input('budget', 'Budget de dépenses courantes par mois', p.budget, spend.average ? 'Ex. ' + money0(Math.round(spend.average / 10) * 10) : 'Ex. 900 €') +
        '<p class="fy-label">Une limite pour certaines catégories (facultatif) :</p>' + catRows.map(function (r, i) {
          return '<div class="fy-cat"><select name="cat' + i + '"><option value="">Catégorie…</option>' + cats.map(function (c) { return '<option' + (c === r[0] ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select><input name="catv' + i + '" inputmode="decimal" placeholder="€ / mois" value="' + (r[1] ? esc(String(r[1]).replace('.', ',')) : '') + '"></div>';
        }).join('')),
      step('Tes charges fixes en ' + year, charges.length ? 'Corrige un montant qui change en janvier, ou coche celles qui s’arrêtent. ' + base + ' garde ses montants.' : 'Aucune charge fixe pour l’instant : ajoute-les dans l’onglet Charges.',
        '<div class="fy-charges">' + charges.map(function (f) {
          var freq = f.frequency === 'annual' ? 'par an' : f.frequency === 'total' ? 'au total' : 'par mois';
          return '<div class="fy-charge" data-id="' + esc(f.id) + '"><span><b>' + esc(f.label) + '</b><small>' + (f.scope === 'pro' ? 'Pro' : 'Perso') + ' · ' + freq + (f.to ? ' · jusqu’à ' + esc(monthOnly(f.to)) : '') + '</small></span>' +
            '<input name="amt-' + esc(f.id) + '" inputmode="decimal" value="' + esc(String(f.amount).replace('.', ',')) + '"><label class="fy-stop"><input type="checkbox" name="stop-' + esc(f.id) + '"> S’arrête</label></div>';
        }).join('') + '</div>' + '<p class="fy-sub">Une nouvelle charge s’ajoute dans l’onglet Charges.</p>'),
      step('Dernières questions', '',
        '<p class="fy-label">TVA en ' + year + '</p>' +
        (vat.crossed ? '<p class="fy-warn">Ton CA ' + base + ' (' + money0(vat.micro) + ') a dépassé le seuil de franchise (' + money0(vat.limit) + '). À vérifier avec ton comptable ou ton service des impôts : la TVA peut s’appliquer dès le dépassement.</p>' : '') +
        choice('vat', 'yes', 'Je facture la TVA en ' + year, 'L’app te rappellera de l’activer dans Fiscalité → Réglages', p.vat === 'yes') +
        choice('vat', 'no', 'Je reste en franchise', '', p.vat === 'no' || (!p.vat && !vat.crossed)) +
        choice('vat', 'unsure', 'Je ne sais pas encore', 'Rappel sur l’accueil jusqu’à ta réponse', p.vat === 'unsure' || (!p.vat && vat.crossed)) +
        '<p class="fy-label">Ce qui compte le plus sur ton accueil</p>' +
        choice('priority', 'pocket', 'Ce qui me reste', 'Le reste dans ta poche en premier (comme aujourd’hui)', !p.priority || p.priority === 'pocket') +
        choice('priority', 'goal', 'Mon objectif de CA', 'L’objectif passe en tête des cartes', p.priority === 'goal') +
        choice('priority', 'spend', 'Mes dépenses', '« Où va ton argent » remonte juste sous le chiffre du mois', p.priority === 'spend') +
        '<label class="fy-check"><input type="checkbox" name="reminder"' + (p.reminder !== false ? ' checked' : '') + '><span>Me rappeler chaque début de mois de saisir le mois et d’importer mon relevé</span></label>')
    ];

    var overlay = document.createElement('div');
    overlay.className = 'fy-overlay';
    overlay.innerHTML = '<form class="fy-card" novalidate><div class="fy-top"><span class="fy-kicker">Bilan ' + base + ' → Cap ' + year + '</span><button type="button" class="fy-close" data-fy-close aria-label="Fermer">×</button></div>' +
      '<div class="fy-dots">' + steps.map(function () { return '<i></i>'; }).join('') + '</div>' + steps.join('') +
      '<div class="fy-nav"><button type="button" data-fy-back>Retour</button><button type="button" class="primary" data-fy-next>Commencer</button></div></form>';
    document.body.appendChild(overlay);
    var form = overlay.querySelector('form'), els = form.querySelectorAll('.fy-step'), dots = form.querySelectorAll('.fy-dots i');
    var back = form.querySelector('[data-fy-back]'), next = form.querySelector('[data-fy-next]'), index = 0;

    function payGoal() { var pay = parse(form.pay.value); return pay ? Math.round(C.revenueForPay(state, pay, year + '-01') * 12 / 100) * 100 : 0; }
    function chosenGoal() {
      var c = (form.querySelector('[name=goal]:checked') || {}).value;
      if (c === 'pay') return payGoal();
      if (c === 'same') return Math.round(review.revenue / 100) * 100;
      if (c === 'up10') return Math.round(review.revenue * 1.1 / 100) * 100;
      return parse(form.goalCustom.value);
    }
    function offMonths() { return Array.prototype.slice.call(form.querySelectorAll('[name=off]:checked')).map(function (x) { return Number(x.value); }); }
    function weights() { return C.seasonWeights(state, base, offMonths(), (form.querySelector('[name=follow]:checked') || {}).value !== 'no'); }
    function refresh() {
      var pay = parse(form.pay.value), g = payGoal();
      form.querySelector('[data-fy-pay]').innerHTML = pay ? 'Il te faut environ <b>' + money0(g / 12) + '</b> de CA par mois, soit <b>' + money0(g) + '</b> sur l’année (URSSAF et charges pro comprises).' : '';
      form.querySelector('[data-fy-goal-pay]').textContent = pay ? money0(g) + ' pour te verser ' + money0(pay) + ' par mois' : 'Indique un versement à l’étape précédente';
      form.querySelector('[name=goal][value=pay]').disabled = !pay;
      if (!pay && form.querySelector('[name=goal][value=pay]').checked) form.querySelector('[name=goal][value=up10]').checked = true;
      form.querySelector('.fy-custom').hidden = (form.querySelector('[name=goal]:checked') || {}).value !== 'custom';
      var goal = chosenGoal(), w = weights(), max = Math.max.apply(null, w.concat([0.0001]));
      form.querySelector('[data-fy-season]').innerHTML = goal ? '<div class="fy-bars">' + w.map(function (x, i) {
        return '<div title="' + MONTHS[i] + ' · ' + money0(goal * x) + '"><i style="height:' + Math.max(2, x / max * 100) + '%"></i><span>' + MONTHS[i].charAt(0) + '</span></div>';
      }).join('') + '</div><p class="fy-sub">Objectif ' + money0(goal) + ' · de ' + money0(goal * Math.min.apply(null, w.filter(function (x) { return x > 0; }).concat([1]))) + ' à ' + money0(goal * max) + ' selon le mois.</p>' : '<p class="fy-sub">Choisis d’abord un objectif.</p>';
    }
    function show(i) {
      index = i;
      els.forEach(function (s, n) { s.classList.toggle('on', n === i); });
      dots.forEach(function (d, n) { d.classList.toggle('on', n <= i); });
      back.style.visibility = i ? 'visible' : 'hidden';
      next.textContent = i === 0 ? 'Commencer' : i === els.length - 1 ? 'Valider mon cap ' + year : 'Suivant';
      form.scrollTop = 0;
      refresh();
    }
    /* Un versement saisi propose d'office l'objectif qui va avec, tant que tu n'as pas choisi toi-même. */
    var goalTouched = !!p.goalChoice;
    form.addEventListener('change', function (e) { if (e.target.name === 'goal') goalTouched = true; });
    form.pay.addEventListener('input', function () { if (!goalTouched && parse(form.pay.value)) form.querySelector('[name=goal][value=pay]').checked = true; });
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    back.onclick = function () { show(Math.max(0, index - 1)); };
    next.onclick = function () {
      if (index === 2 && !chosenGoal()) { toast('Choisis un objectif pour ' + year + '.'); return; }
      if (index < els.length - 1) return show(index + 1);
      apply();
      overlay.remove();
    };
    form.querySelector('[data-fy-close]').onclick = function () { overlay.remove(); };
    show(0);

    function apply() {
      var goal = chosenGoal(), catB = {};
      for (var i = 0; i < 3; i++) { var c = form['cat' + i].value, v = parse(form['catv' + i].value); if (c && v) catB[c] = v; }
      state.goals[year] = goal;
      state.yearPlans[year] = {
        pay: parse(form.pay.value), goalChoice: (form.querySelector('[name=goal]:checked') || {}).value, follow: (form.querySelector('[name=follow]:checked') || {}).value !== 'no',
        offMonths: offMonths(), weights: weights(), savings: parse(form.savings.value), budget: parse(form.budget.value), catBudgets: catB,
        vat: (form.querySelector('[name=vat]:checked') || {}).value || 'unsure', priority: (form.querySelector('[name=priority]:checked') || {}).value || 'pocket',
        reminder: form.reminder.checked, done: new Date().toISOString()
      };
      /* Charges : un montant qui change en janvier ferme l'ancienne fin d'année et en ouvre une nouvelle, pour que l'année passée garde ses chiffres. */
      var last = base + '-12', first = year + '-01', changed = 0;
      charges.forEach(function (f) {
        var stop = form['stop-' + f.id].checked, amount = parse(form['amt-' + f.id].value);
        if (stop) { f.to = f.from && f.from > last ? f.from : last; changed++; return; }
        if (!amount || Math.abs(amount - f.amount) < 0.005) return;
        changed++;
        if (f.from && f.from >= first) { f.amount = amount; return; }
        var copy = Object.assign({}, f, { id: C.uid(), amount: amount, from: first });
        f.to = last;
        state.fixed.push(copy);
        (state.bankRules || []).forEach(function (r) { if (r.action === 'fixed' && r.fixedId === f.id) r.fixedId = copy.id; });
      });
      save(); render();
      toast('Cap ' + year + ' enregistré · objectif ' + money0(goal) + (changed ? ' · ' + changed + ' charge' + (changed > 1 ? 's' : '') + ' mise' + (changed > 1 ? 's' : '') + ' à jour' : ''));
    }
  }

  /* Bandeaux de l'accueil : bilan de fin d'année, rappel TVA, rappel du début de mois. */
  function banners(now) {
    now = now || new Date();
    var out = [], year = planYear(now), p = plan(year);
    if (inSeason(now, year) && !p.done && !p.dismissed) {
      out.push('<div class="fy-banner season"><span class="fy-b-ico">✦</span><span><b>Ton bilan ' + (Number(year) - 1) + ' et ton cap ' + year + '</b><small>5 minutes pour faire le point et régler l’app sur ta nouvelle année.</small></span>' +
        '<button type="button" class="btn" data-fy-open="' + year + '" data-demo-lock>Commencer</button><button type="button" class="fy-x" data-fy-dismiss="' + year + '" aria-label="Plus tard" title="Plus tard (toujours dans Mon compte)">×</button></div>');
    }
    var cur = plan(String(now.getFullYear()));
    if (cur.vat === 'unsure' || (cur.vat === 'yes' && !state.vatEnabled)) {
      out.push('<div class="fy-banner vat"><span class="fy-b-ico">%</span><span><b>' + (cur.vat === 'yes' ? 'TVA ' + now.getFullYear() + ' : pense à l’activer' : 'TVA ' + now.getFullYear() + ' : à confirmer') + '</b><small>' + (cur.vat === 'yes' ? 'Fiscalité → Réglages, pour que l’app calcule tes recettes HT et tes échéances.' : 'Vérifie avec ton comptable si tu factures la TVA cette année, puis réponds dans le bilan.') + '</small></span>' +
        (cur.vat === 'yes' ? '<button type="button" class="btn quiet" data-view="fiscal">Fiscalité</button>' : '<button type="button" class="btn quiet" data-fy-open="' + now.getFullYear() + '">Répondre</button>') + '</div>');
    }
    if (cur.reminder && now.getDate() <= 10) {
      var prev = C.monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      var m = state.months.find(function (x) { return x.month === prev; });
      var todo = [];
      if (!m) todo.push('saisir ' + monthOnly(prev));
      if (!m || !(m.bankLines || []).length) todo.push('importer le relevé de ' + monthOnly(prev));
      if (todo.length) out.push('<div class="fy-banner month"><span class="fy-b-ico">✓</span><span><b>Nouveau mois</b><small>Pense à ' + todo.join(' et à ') + '.</small></span>' +
        (!m ? '<button type="button" class="btn quiet" data-action="new-month" data-demo-lock>Saisir</button>' : '<button type="button" class="btn quiet" data-bank-import data-demo-lock>Importer</button>') + '</div>');
    }
    return out.length ? '<div class="fy-banners">' + out.join('') + '</div>' : '';
  }

  document.addEventListener('click', function (e) {
    var o = e.target.closest('[data-fy-open]');
    if (o) { e.preventDefault(); if (state.demoMode) { toast('Indisponible en mode démo'); return; } open(o.dataset.fyOpen); return; }
    var d = e.target.closest('[data-fy-dismiss]');
    if (d) { e.preventDefault(); var y = d.dataset.fyDismiss; state.yearPlans[y] = Object.assign({}, state.yearPlans[y], { dismissed: true }); save(); render(); toast('D’accord : le bilan reste dans Mon compte'); }
  });

  window.FOSYear = { open: open, banners: banners, planYear: planYear, plan: plan, MONTHS: MONTHS };
}());
