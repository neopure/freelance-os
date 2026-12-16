/* Freelance OS · noyau : état, migrations et calculs.
   Aucune manipulation du DOM ici : tout ce qui est calculé est testable seul. */
(function (global) {
  'use strict';

  var KEY = 'neopure-finance-v1';
  /* extraIncome : rentrées perso hors activité (vente d'un objet, remboursement d'un proche…) : dans la poche, jamais dans le CA. */
  var MONTH_FIELDS = ['bnc', 'bic', 'other', 'cdd', 'sacem', 'pocket', 'variable', 'personal', 'invest', 'vatCollected', 'vatDeduct', 'lastYear', 'extraIncome'];
  /* Chaque activité déclarée alimente une case de la déclaration. */
  var KINDS = { bnc: 'BNC', bic: 'BIC', cdd: 'CDD / CDI', sacem: 'SACEM' };
  var DEFAULT_SHORTCUTS = [
    { label: 'URSSAF', url: 'https://www.autoentrepreneur.urssaf.fr/portail/accueil.html', icon: '↗' },
    { label: 'Indy', url: 'https://www.indy.fr/', icon: '↗' },
    { label: 'Ajouter un lien', url: '', icon: '+' }
  ];

  function num(value) { var n = Number(value); return Number.isFinite(n) ? n : 0; }
  function finite(value, fallback) { return Number.isFinite(value) ? value : fallback; }
  function monthKey(date) { date = date || new Date(); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'); }
  function emptyMonth(id) {
    var m = { id: id, month: id };
    MONTH_FIELDS.forEach(function (k) { m[k] = 0; });
    return m;
  }

  /* Remet toute sauvegarde, même ancienne ou partielle, dans la forme attendue.
     Les champs inconnus sont conservés pour ne rien perdre. */
  function normalize(raw) {
    var s = raw && typeof raw === 'object' ? raw : {};
    s.goal = finite(s.goal, 0);
    /* Un seul objectif : l'annuel. Le mensuel en découle toujours. */
    s.monthlyGoal = finite(s.monthlyGoal, 0);
    if (s.goal <= 0 && s.monthlyGoal > 0) s.goal = s.monthlyGoal * 12;
    s.monthlyGoal = s.goal > 0 ? s.goal / 12 : 0;
    /* Objectifs par année (« 2026 » → 42 500) et plan de l'année tiré du bilan de fin d'année. */
    s.goals = s.goals && typeof s.goals === 'object' ? s.goals : null;
    s.yearPlans = s.yearPlans && typeof s.yearPlans === 'object' ? s.yearPlans : {};
    s.n1AnnualRevenue = finite(s.n1AnnualRevenue, 0);
    s.annualHistory = s.annualHistory && typeof s.annualHistory === 'object' ? s.annualHistory : {};
    s.vatThreshold = finite(s.vatThreshold, 37500);
    s.vatActivity = s.vatActivity || 'services';
    s.vatEnabled = typeof s.vatEnabled === 'boolean' ? s.vatEnabled : false;
    s.vatRate = finite(s.vatRate, 20);
    s.vatRegime = s.vatRegime === 'monthly' ? 'monthly' : 'simplified';
    s.microThreshold = finite(s.microThreshold, 83600);
    s.bncTaxRate = finite(s.bncTaxRate, 0);
    s.bicTaxRate = finite(s.bicTaxRate, 0);
    s.cfpRate = finite(s.cfpRate, 0.1);
    s.cciRate = finite(s.cciRate, 0.044);
    /* Taxe CCI : 0,044 % du CA (prestations de services). */
    if (!s.cciMigrated) { if (s.cciRate === 0.04) s.cciRate = 0.044; s.cciMigrated = true; }
    s.activities = (Array.isArray(s.activities) ? s.activities : []).filter(function (a) { return a && KINDS[a.kind]; }).map(function (a) {
      return { id: a.id || uid(), label: String(a.label || 'Activité'), kind: a.kind };
    });
    s.urssafLagMonths = finite(s.urssafLagMonths, 2);
    /* Versement libératoire de l'impôt : prélevé avec les cotisations quand il est choisi. */
    s.vlEnabled = s.vlEnabled === true;
    s.vlBncRate = finite(s.vlBncRate, 2.2);
    s.vlBicRate = finite(s.vlBicRate, 1.7);
    s.fixed = (Array.isArray(s.fixed) ? s.fixed : []).map(function (f) {
      /* Période facultative (mois de début et de fin inclus) : une taxe foncière qui change chaque année, un abonnement résilié… */
      var period = function (v) { return /^\d{4}-\d{2}$/.test(v || '') ? v : ''; };
      return Object.assign({}, f, { id: f.id || uid(), label: f.label || 'Charge', amount: num(f.amount), category: f.category || 'Autre charge fixe', scope: f.scope || 'pro', frequency: f.frequency || 'monthly', from: period(f.from), to: period(f.to), paidFrom: ['bank', 'indy', 'joint', 'other'].indexOf(f.paidFrom) !== -1 ? f.paidFrom : '' });
    });
    var months = Array.isArray(s.months) ? s.months : [];
    s.months = months.filter(function (m) { return m && /^\d{4}-\d{2}$/.test(m.month || m.id); }).map(function (m) {
      var out = Object.assign({}, m);
      out.month = m.month || m.id;
      out.id = out.month;
      MONTH_FIELDS.forEach(function (k) { out[k] = num(m[k]); });
      out.split = {};
      if (m.split && typeof m.split === 'object') Object.keys(m.split).forEach(function (k) { if (num(m.split[k])) out.split[k] = num(m.split[k]); });
      /* Case réellement déclarée ce mois-là, quand elle diffère du type habituel de l'activité. */
      /* Débits ponctuels du mois, nommés (prélèvement à la source, régularisation…). */
      out.debits = (Array.isArray(m.debits) ? m.debits : []).map(function (d) {
        return { label: String(d && d.label || '').trim(), amount: num(d && d.amount), scope: d && d.scope === 'pro' ? 'pro' : 'perso' };
      }).filter(function (d) { return d.amount; });
      out.kinds = {};
      if (m.kinds && typeof m.kinds === 'object') Object.keys(m.kinds).forEach(function (k) { if (KINDS[m.kinds[k]]) out.kinds[k] = m.kinds[k]; });
      return out;
    });
    /* Ancien objectif unique : il devient celui de l'année du dernier mois saisi. */
    if (!s.goals) {
      s.goals = {};
      if (s.goal > 0) {
        var lastMonth = s.months.map(function (m) { return m.month; }).sort().pop();
        s.goals[lastMonth ? lastMonth.slice(0, 4) : String(new Date().getFullYear())] = s.goal;
      }
    }
    Object.keys(s.goals).forEach(function (y) { s.goals[y] = finite(s.goals[y], 0); if (!/^\d{4}$/.test(y) || s.goals[y] <= 0) delete s.goals[y]; });
    /* Ancienne saisie : « autres recettes » a été fusionné dans le CDD. */
    if (!s.cddRevenueMigrated) {
      s.months.forEach(function (m) { m.cdd += m.other; m.other = 0; });
      s.cddRevenueMigrated = true;
    }
    /* Un même mois saisi deux fois : on garde la dernière saisie. */
    var seen = {};
    s.months = s.months.slice().reverse().filter(function (m) { if (seen[m.id]) return false; seen[m.id] = true; return true; }).reverse();
    sortMonths(s);
    /* Relevé bancaire : règles retenues (libellé → classement) et lignes déjà importées. */
    s.bankRules = (Array.isArray(s.bankRules) ? s.bankRules : []).filter(function (r) { return r && r.key && BANK_ACTIONS[r.action]; }).map(function (r) {
      return { key: bankKey(r.key), amount: r.amount == null || r.amount === '' ? null : Math.abs(num(r.amount)), lastAmount: r.lastAmount == null ? null : num(r.lastAmount), action: r.action, label: String(r.label || ''), category: String(r.category || ''), fixedId: r.fixedId ? String(r.fixedId) : '', note: String(r.note || '') };
    });
    /* Versements de salaire venant d'Indy : visibles, jamais comptés (Axel saisit lui-même ses recettes). */
    if (!s.bankHideSeeded) {
      if (!s.bankRules.some(function (r) { return r.key === 'VIR INST NEOPURE SOUNDS'; })) s.bankRules.push({ key: 'VIR INST NEOPURE SOUNDS', amount: null, lastAmount: null, action: 'indy', label: '', category: '', fixedId: '', note: 'Salaire Indy, saisi à la main' });
      s.bankHideSeeded = true;
    }
    /* Relevés commencés : le fichier et les choix en cours, pour reprendre le classement plus tard. */
    s.bankPending = (Array.isArray(s.bankPending) ? s.bankPending : []).filter(function (p) { return p && p.id && typeof p.text === 'string'; });
    s.bankSeen = Array.isArray(s.bankSeen) ? s.bankSeen.filter(function (x) { return typeof x === 'string'; }) : [];
    if (!Array.isArray(s.shortcuts) || s.shortcuts.length !== 3) s.shortcuts = DEFAULT_SHORTCUTS.map(function (x) { return Object.assign({}, x); });
    if (s.bricks && typeof s.bricks === 'object') {
      s.bricks.projects = Array.isArray(s.bricks.projects) ? s.bricks.projects : [];
      s.bricks.expectedRate = finite(Number(s.bricks.expectedRate), 8.5);
    }
    return s;
  }
  function monthIndex(key) { return Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1; }
  function sortMonths(s) { s.months.sort(function (a, b) { return b.month.localeCompare(a.month); }); }
  function uid() { return global.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2); }

  function load(storage) {
    var raw = null;
    try { raw = JSON.parse(storage.getItem(KEY) || 'null'); } catch (_) { raw = null; }
    return normalize(raw);
  }
  function persist(storage, state) {
    try { storage.setItem(KEY, JSON.stringify(state)); return true; } catch (_) { return false; }
  }

  /* ---------- Calculs ---------- */
  /* Nombre de mois d'une période, bornes comprises (1 si elle est incomplète). */
  function periodMonths(f) { return f.from && f.to && f.to >= f.from ? monthIndex(f.to) - monthIndex(f.from) + 1 : 1; }
  /* Montant compté chaque mois :
     mensuelle = le montant ; annuelle = un douzième ;
     « total » = une somme à régler en plusieurs fois (avis d'impôt, échéancier…), répartie sur les mois de sa période. */
  function monthlyAmount(item) {
    if (item.frequency === 'annual') return num(item.amount) / 12;
    if (item.frequency === 'total') return num(item.amount) / periodMonths(item);
    return num(item.amount);
  }
  /* Charges réellement comptées sur une année civile, mois par mois. */
  function fixedYear(state, year, scope) {
    var total = 0;
    for (var i = 1; i <= 12; i++) total += fixedTotal(state, scope, year + '-' + String(i).padStart(2, '0'));
    return total;
  }
  /* Une charge compte pour un mois donné seulement si ce mois est dans sa période. */
  function fixedActive(f, key) { key = key || monthKey(); return (!f.from || key >= f.from) && (!f.to || key <= f.to); }
  /* Charges du mois « key » (par défaut le mois en cours). */
  /* Compte qui paie une charge : choisi dans sa fiche, sinon « compte courant » dès qu'elle a été retrouvée sur un relevé. */
  function fixedPayer(state, f) {
    if (f.paidFrom) return f.paidFrom;
    var seen = (state.bankRules || []).some(function (r) { return r.action === 'fixed' && r.fixedId === f.id; }) ||
      (state.months || []).some(function (m) { return (m.bankLines || []).some(function (l) { return l.action === 'fixed' && l.fixedId === f.id; }); });
    return seen ? 'bank' : '';
  }
  /* Charges du mois réparties par compte payeur (montants ramenés au mois). */
  function fixedByPayer(state, key) {
    var out = { bank: 0, indy: 0, joint: 0, other: 0, unknown: 0, list: [] };
    state.fixed.forEach(function (f) {
      if (!fixedActive(f, key)) return;
      var p = fixedPayer(state, f), a = monthlyAmount(f);
      out[p || 'unknown'] += a;
      out.list.push({ fixed: f, payer: p, amount: a });
    });
    return out;
  }
  /* Une charge payée par le compte commun n'est pas déduite : tes virements vers le compte commun la couvrent déjà. */
  function fixedCounted(f) { return f.paidFrom !== 'joint'; }
  function fixedTotal(state, scope, key) {
    return state.fixed.reduce(function (sum, f) { return (!scope || f.scope === scope) && fixedCounted(f) && fixedActive(f, key) ? sum + monthlyAmount(f) : sum; }, 0);
  }
  /* Même calcul que l'app d'origine : cotisations arrondies à l'euro, ligne par ligne. */
  function calc(state, m) {
    var micro = m.bnc + m.bic;
    var bncContribution = Math.round(m.bnc * state.bncTaxRate / 100);
    var bicContribution = Math.round(m.bic * state.bicTaxRate / 100);
    var cfpContribution = Math.round(micro * state.cfpRate / 100);
    /* Taxe CCI/CMA : calculée globalement sur tout le CA déclaré, comme sur les récapitulatifs URSSAF. */
    var cciContribution = Math.round(micro * state.cciRate / 100);
    var vlContribution = state.vlEnabled ? Math.round(m.bnc * state.vlBncRate / 100) + Math.round(m.bic * state.vlBicRate / 100) : 0;
    var urssaf = bncContribution + bicContribution + cfpContribution + cciContribution + vlContribution;
    var revenue = m.bnc + m.bic + m.other + m.cdd + m.sacem;
    var fixedPro = fixedTotal(state, 'pro', m.month), fixedPerso = fixedTotal(state, 'perso', m.month);
    var debits = Array.isArray(m.debits) ? m.debits : [];
    var debitsPro = sum(debits, function (d) { return d.scope === 'pro' ? num(d.amount) : 0; });
    var debitsPerso = sum(debits, function (d) { return d.scope === 'pro' ? 0 : num(d.amount); });
    var expenses = fixedPro + m.variable + m.invest + debitsPro;
    var personal = fixedPerso + m.personal + debitsPerso;
    /* Recettes saisies HT : la TVA collectée est encaissée en plus puis reversée, elle ne touche pas « dans ta poche ».
       Dépenses saisies TTC : la TVA déductible récupérée allège leur coût réel. */
    var vat = m.vatCollected - m.vatDeduct;
    var proCost = expenses - m.vatDeduct;
    var net = revenue - proCost - urssaf;
    return {
      revenue: revenue, micro: micro, expenses: expenses, proCost: proCost, personal: personal, vat: vat, vatCollected: m.vatCollected, vatDeduct: m.vatDeduct,
      bncContribution: bncContribution, bicContribution: bicContribution, cfpContribution: cfpContribution, cciContribution: cciContribution, vlContribution: vlContribution,
      urssaf: urssaf, net: net, pocket: net - personal + num(m.extraIncome), extra: num(m.extraIncome),
      /* Détail pour expliquer « dans ta poche ». */
      fixed: fixedPro + fixedPerso, debits: debitsPro + debitsPerso, spent: m.variable + m.invest + m.personal
    };
  }
  /* Montant saisi par activité ; « ~bnc » garde la part d'une case non rattachée à une activité. */
  function splitTotals(state, split, kinds) {
    var t = {}; Object.keys(KINDS).forEach(function (k) { t[k] = num(split['~' + k]); });
    state.activities.forEach(function (a) { t[(kinds && kinds[a.id]) || a.kind] += num(split[a.id]); });
    return t;
  }
  function activityTotals(state, months) {
    return state.activities.map(function (a) {
      return { activity: a, total: sum(months, function (m) { return num(m.split && m.split[a.id]); }) };
    });
  }
  /* ---------- Relevé bancaire (CSV LCL) ---------- */
  var BANK_ACTIONS = {
    perso: 'Dépense perso', pro: 'Dépense pro', 'debit-perso': 'Débit perso', 'debit-pro': 'Débit pro',
    fixed: 'Charge fixe déjà comptée', ignore: 'Ne pas compter', joint: 'Virement compte commun (loyer, courses…)',
    income: 'Rentrée d’argent perso (vente, remboursement d’un proche…)', 'from-savings': 'Vient de mon épargne (non compté)', 'to-savings': 'Mis de côté sur mon épargne (non compté)', indy: 'Virement Indy (non compté)', salary: 'Salaire / paie (déjà saisi dans le mois, non compté)', 'refund-perso': 'Remboursement perso', 'refund-pro': 'Remboursement pro'
  };
  /* Libellé ramené à sa partie stable : sans accents, dates, références numériques ni espaces doubles. */
  function bankKey(label) {
    return String(label || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
      .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ').replace(/\b\d{4,}\b/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function bankAmount(text) { var v = Number(String(text || '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(v) ? v : NaN; }
  /* Lit l'export CSV du compte : soldes de début et de fin, mouvements, contrôle du solde au centime. */
  function parseBankCsv(text) {
    var rows = String(text || '').replace(/^\ufeff/, '').split(/\r?\n/).filter(function (l) { return l.trim(); }).map(function (l) { return l.split(';'); });
    var balances = [], lines = [], seen = {}, errors = [];
    rows.forEach(function (c, i) {
      var d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((c[0] || '').trim());
      if (!d) { errors.push('Ligne ' + (i + 1) + ' : date illisible'); return; }
      var date = d[3] + '-' + d[2] + '-' + d[1], amount = bankAmount(c[1]);
      if (!Number.isFinite(amount)) { errors.push('Ligne ' + (i + 1) + ' : montant illisible'); return; }
      var label = String(c[4] || c[5] || '').trim();
      if (!label && (c[3] || '').trim()) { balances.push({ date: date, balance: amount }); return; }
      if (!label) label = String(c[2] || 'Opération').trim();
      var base = date + '|' + amount.toFixed(2) + '|' + bankKey(label);
      seen[base] = (seen[base] || 0) + 1;
      lines.push({ id: base + '#' + seen[base], date: date, month: date.slice(0, 7), amount: amount, type: String(c[2] || '').trim(), label: label.replace(/\s+/g, ' '), key: bankKey(label) });
    });
    var open = balances.length >= 2 ? balances[0] : null, close = balances.length >= 2 ? balances[balances.length - 1] : null;
    var total = Math.round(sum(lines, function (l) { return l.amount; }) * 100);
    var diff = open && close ? (Math.round(close.balance * 100) - Math.round(open.balance * 100) - total) / 100 : null;
    return { open: open, close: close, lines: lines, errors: errors, balanceOk: diff === 0, diff: diff };
  }
  /* Règle applicable à une ligne : la plus précise (montant exact, puis libellé le plus long).
     Deux règles aussi précises mais contradictoires, ou une règle « à montant » qui ne correspond pas : rien, on demande. */
  function matchBankRule(rules, line) {
    var abs = Math.round(Math.abs(line.amount) * 100) / 100;
    var hits = rules.filter(function (r) { return r.key && line.key.indexOf(r.key) !== -1; });
    var exact = hits.filter(function (r) { return r.amount != null && Math.abs(r.amount - abs) < 0.005; });
    var loose = hits.filter(function (r) { return r.amount == null; });
    var pool = exact.length ? exact : loose;
    if (!pool.length) return null;
    var longest = Math.max.apply(null, pool.map(function (r) { return r.key.length; }));
    pool = pool.filter(function (r) { return r.key.length === longest; });
    var first = pool[0];
    return pool.every(function (r) { return r.action === first.action && r.label === first.label && r.fixedId === first.fixedId && r.category === first.category; }) ? first : null;
  }
  /* Actions possibles selon le sens de la ligne. */
  function bankActionsFor(line) { return line.amount < 0 ? ['perso', 'joint', 'pro', 'debit-perso', 'debit-pro', 'fixed', 'to-savings', 'ignore'] : ['income', 'salary', 'from-savings', 'indy', 'refund-perso', 'refund-pro', 'ignore']; }
  /* Montants qu'une charge fixe peut réellement prélever : mensuelle = son montant ;
     annuelle = en une fois ou par douzièmes ; « total à étaler » = une échéance. */
  function fixedPayments(f) {
    if (f.frequency === 'annual') return [num(f.amount), num(f.amount) / 12];
    if (f.frequency === 'total') return [num(f.amount) / periodMonths(f)];
    return [num(f.amount)];
  }
  /* Charges fixes actives ce mois-là dont une échéance tombe pile sur le montant de la ligne (au centime). */
  function fixedMatches(state, line) {
    var abs = Math.abs(line.amount);
    if (line.amount >= 0) return [];
    return state.fixed.filter(function (f) {
      return fixedCounted(f) && fixedActive(f, line.month) && fixedPayments(f).some(function (p) { return Math.abs(Math.round(p * 100) / 100 - abs) < 0.005; });
    });
  }
  /* Charges fixes au montant proche (écart ≤ 10 %), proposées sans être choisies d'office. */
  function fixedNear(state, line) {
    var abs = Math.abs(line.amount);
    if (line.amount >= 0) return [];
    return state.fixed.filter(function (f) {
      return fixedCounted(f) && fixedActive(f, line.month) && fixedPayments(f).some(function (p) { return p > 0 && Math.abs(p - abs) <= p * 0.1; });
    });
  }
  /* Applique les lignes classées : un ajout par mois, jamais un remplacement. Tout ou rien. */
  function applyBankImport(state, lines, source) {
    var byMonth = {};
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (bankActionsFor(l).indexOf(l.action) === -1) return { error: 'Une ligne n’est pas classée : rien n’a été importé.' };
      if (state.bankSeen.indexOf(l.id) !== -1) continue;
      var g = byMonth[l.month] = byMonth[l.month] || { personal: 0, variable: 0, extra: 0, debits: [], lines: [] };
      var a = Math.abs(l.amount);
      /* Virement vers le compte commun (loyer, courses du foyer) : ta part des dépenses communes, déduite comme une dépense perso. */
      if (l.action === 'perso' || l.action === 'joint') g.personal += a;
      else if (l.action === 'pro') g.variable += a;
      else if (l.action === 'refund-perso') g.personal -= a;
      else if (l.action === 'refund-pro') g.variable -= a;
      else if (l.action === 'income') g.extra += a;
      else if (l.action === 'fixed' && !state.fixed.some(function (f) { return f.id === l.fixedId; })) return { error: 'Une ligne est rattachée à une charge fixe qui n’existe plus : rien n’a été importé.' };
      else if (l.action === 'debit-perso' || l.action === 'debit-pro') g.debits.push({ label: l.debitLabel || l.label, amount: a, scope: l.action === 'debit-pro' ? 'pro' : 'perso' });
      g.lines.push({ date: l.date, label: l.label, amount: l.amount, action: l.action, category: l.category || '', fixedId: l.action === 'fixed' ? l.fixedId : undefined });
    }
    var months = Object.keys(byMonth).sort();
    /* Vérification avant d'écrire quoi que ce soit. */
    for (var j = 0; j < months.length; j++) {
      var key = months[j], m0 = state.months.find(function (x) { return x.month === key; }), g0 = byMonth[key];
      if ((m0 ? num(m0.personal) : 0) + g0.personal < -0.005 || (m0 ? num(m0.variable) : 0) + g0.variable < -0.005)
        return { error: 'En ' + key + ', les remboursements dépassent les dépenses : rien n’a été importé.' };
    }
    months.forEach(function (key) {
      var g = byMonth[key], m = state.months.find(function (x) { return x.month === key; });
      if (!m) { m = normalize({ months: [emptyMonth(key)] }).months[0]; state.months.push(m); }
      m.personal = Math.round((num(m.personal) + g.personal) * 100) / 100;
      m.variable = Math.round((num(m.variable) + g.variable) * 100) / 100;
      m.extraIncome = Math.round((num(m.extraIncome) + g.extra) * 100) / 100;
      m.debits = (m.debits || []).concat(g.debits);
      m.bankLines = (Array.isArray(m.bankLines) ? m.bankLines : []).concat(g.lines);
      if (source) m.imports = (Array.isArray(m.imports) ? m.imports : []).concat([source]);
    });
    lines.forEach(function (l) { if (state.bankSeen.indexOf(l.id) === -1) state.bankSeen.push(l.id); });
    sortMonths(state);
    return { months: months, totals: byMonth };
  }
  /* Retient le choix fait sur une ligne. Si une règle du même libellé existe déjà avec un autre classement,
     les deux deviennent des règles « à ce montant » pour ne jamais se contredire. */
  function rememberBankRule(state, line) {
    var key = line.key, abs = Math.round(Math.abs(line.amount) * 100) / 100, label = line.action.indexOf('debit') === 0 ? (line.debitLabel || line.label) : '';
    var same = state.bankRules.filter(function (r) { return r.key === key; });
    var conflict = same.some(function (r) { return r.amount == null && (r.action !== line.action || r.label !== label); });
    if (conflict) state.bankRules.forEach(function (r) { if (r.key === key && r.amount == null && r.lastAmount != null) r.amount = r.lastAmount; });
    state.bankRules = state.bankRules.filter(function (r) { return !(r.key === key && (r.amount == null || Math.abs(r.amount - abs) < 0.005)); });
    var precise = conflict || same.some(function (r) { return r.amount != null; });
    state.bankRules.push({ key: key, amount: precise ? abs : null, lastAmount: abs, action: line.action, label: label, category: line.action === 'fixed' || line.action === 'ignore' ? '' : String(line.category || ''), fixedId: line.action === 'fixed' ? line.fixedId : '', note: '' });
  }

  /* Fichier « mois » préparé à partir d'un relevé bancaire : il ne fait qu'ajouter à un mois, jamais remplacer.
     Renvoie le contenu vérifié, ou une erreur en clair. */
  var PATCH_FIELDS = ['personal', 'variable', 'invest'];
  function checkMonthPatch(p) {
    if (!p || p.type !== 'freelance-os-month' || p.version !== 1) return { error: 'Ce fichier n’est pas un import de mois Freelance OS.' };
    if (!/^\d{4}-\d{2}$/.test(p.month || '')) return { error: 'Mois manquant ou invalide dans le fichier.' };
    if (!p.id || typeof p.id !== 'string') return { error: 'Identifiant d’import manquant.' };
    var add = {}, bad = false;
    PATCH_FIELDS.forEach(function (k) { var v = p.add && p.add[k] != null ? Number(p.add[k]) : 0; if (!Number.isFinite(v) || v < 0) bad = true; add[k] = Math.round((v || 0) * 100) / 100; });
    var debits = (Array.isArray(p.debits) ? p.debits : []).map(function (d) {
      var a = Number(d && d.amount);
      if (!Number.isFinite(a) || a <= 0 || !d.label) bad = true;
      return { label: String(d && d.label || '').trim(), amount: Math.round(a * 100) / 100, scope: d && d.scope === 'pro' ? 'pro' : 'perso' };
    });
    if (bad) return { error: 'Un montant du fichier est invalide : rien n’a été importé.' };
    return { month: p.month, id: p.id, source: String(p.source || ''), add: add, debits: debits };
  }
  /* Applique un import vérifié ; refuse le même import deux fois. */
  function applyMonthPatch(state, patch) {
    var m = state.months.find(function (x) { return x.month === patch.month; });
    if (m && Array.isArray(m.imports) && m.imports.indexOf(patch.id) !== -1) return { error: 'Ce relevé a déjà été importé dans ce mois.' };
    if (!m) { m = normalize({ months: [emptyMonth(patch.month)] }).months[0]; state.months.push(m); }
    PATCH_FIELDS.forEach(function (k) { m[k] = Math.round((num(m[k]) + patch.add[k]) * 100) / 100; });
    m.debits = (m.debits || []).concat(patch.debits);
    m.imports = (Array.isArray(m.imports) ? m.imports : []).concat([patch.id]);
    sortMonths(state);
    return { month: m };
  }
  /* Recettes du même mois l'année d'avant : la saisie manuelle si elle existe, sinon le mois N-1 déjà dans l'app. */
  function lastYearRevenue(state, m) {
    if (num(m.lastYear) > 0) return num(m.lastYear);
    var key = (Number(m.month.slice(0, 4)) - 1) + m.month.slice(4);
    var prev = state.months.find(function (x) { return x.month === key; });
    return prev ? calc(state, prev).revenue : 0;
  }
  /* Calcul simple tapé dans un champ : « 300+248 », « 1 200,50 - 30 ». Rien d'autre n'est évalué. */
  function parseAmount(text) {
    var s = String(text == null ? '' : text).replace(/[\s\u00a0€]/g, '').replace(/,/g, '.');
    if (!s) return 0;
    if (!/^[-+]?\d*\.?\d+([-+]\d*\.?\d+)*$/.test(s)) return NaN;
    return Math.round((s.match(/[-+]?\d*\.?\d+/g) || []).reduce(function (t, x) { return t + Number(x); }, 0) * 100) / 100;
  }
  function monthsOfYear(state, year) { return state.months.filter(function (m) { return m.month.slice(0, 4) === String(year); }); }
  function years(state) {
    var list = [];
    state.months.forEach(function (m) { var y = m.month.slice(0, 4); if (list.indexOf(y) === -1) list.push(y); });
    return list.length ? list : [String(new Date().getFullYear())];
  }
  function sum(list, fn) { return list.reduce(function (total, item) { return total + fn(item); }, 0); }

  function yearSummary(state, year) {
    var list = monthsOfYear(state, year);
    var c = list.map(function (m) { return calc(state, m); });
    var count = list.length;
    var revenue = sum(c, function (x) { return x.revenue; });
    return {
      year: String(year), months: list, count: count,
      revenue: revenue,
      micro: sum(list, function (m) { return m.bnc + m.bic; }),
      cdd: sum(list, function (m) { return m.cdd; }),
      sacem: sum(list, function (m) { return m.sacem; }),
      other: sum(list, function (m) { return m.other; }),
      expenses: sum(c, function (x) { return x.expenses; }),
      personal: sum(c, function (x) { return x.personal; }),
      vat: sum(c, function (x) { return x.vat; }),
      urssaf: sum(c, function (x) { return x.urssaf; }),
      net: sum(c, function (x) { return x.net; }),
      pocket: sum(c, function (x) { return x.pocket; }),
      average: count ? revenue / count : 0,
      best: list.reduce(function (best, m) { var r = calc(state, m).revenue; return !best || r > best.revenue ? { month: m.month, revenue: r } : best; }, null)
    };
  }

  /* Seuil annuel (franchise TVA ou sortie du régime micro) : cumul de l'année civile seulement. */
  function threshold(state, year, limit) {
    var y = yearSummary(state, year);
    var remaining = Math.max(0, limit - y.micro);
    var percent = limit ? y.micro / limit * 100 : 0;
    /* Moyenne sur toute la période couverte (du premier au dernier mois saisi) :
       un mois sauté compte pour zéro au lieu de gonfler la moyenne. */
    var span = y.count ? monthIndex(y.months[0].month) - monthIndex(y.months[y.count - 1].month) + 1 : 0;
    var avg = span ? y.micro / span : 0;
    var crossing = null, crossed = remaining === 0 && y.micro > 0, thisYear = false;
    if (!crossed && avg > 0 && y.months.length) {
      var last = y.months[0].month;
      var monthsUntil = Math.ceil(remaining / avg);
      var d = new Date(Number(last.slice(0, 4)), Number(last.slice(5, 7)) - 1 + monthsUntil, 1);
      crossing = monthKey(d);
      thisYear = crossing.slice(0, 4) === String(year);
    }
    return { limit: limit, micro: y.micro, remaining: remaining, percent: percent, crossed: crossed, crossing: crossing, crossingThisYear: thisYear };
  }

  /* Prochain prélèvement URSSAF : le 1er du mois suivant, calculé sur le CA d'il y a « décalage » mois. */
  function urssafUpcoming(state, now) {
    now = now || new Date();
    var paymentDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    var period = monthKey(new Date(paymentDate.getFullYear(), paymentDate.getMonth() - state.urssafLagMonths, 1));
    var item = state.months.find(function (m) { return m.month === period; }) || null;
    var details = item ? calc(state, item) : null;
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var days = Math.round((paymentDate - today) / 86400000);
    /* Prélèvement déjà passé ce mois-ci (début du mois courant, sur le CA d'il y a « décalage » mois). */
    var lastDate = new Date(now.getFullYear(), now.getMonth(), 1);
    var lastPeriod = monthKey(new Date(lastDate.getFullYear(), lastDate.getMonth() - state.urssafLagMonths, 1));
    var lastItem = state.months.find(function (m) { return m.month === lastPeriod; }) || null;
    var last = { paymentMonth: monthKey(lastDate), period: lastPeriod, item: lastItem, total: lastItem ? calc(state, lastItem).urssaf : 0 };
    return { paymentDate: paymentDate, paymentMonth: monthKey(paymentDate), period: period, item: item, details: details, total: details ? details.urssaf : 0, days: days, msLeft: Math.max(0, paymentDate - now), last: last };
  }

  /* Échéances de TVA.
     Réel simplifié : acomptes mi-juillet (55 %) et mi-décembre (40 %) de la TVA de l'an passé, s'il y en a eu au moins 1 000 € ;
     solde avec la déclaration annuelle CA12 début mai de l'année suivante.
     Mensuel : la TVA d'un mois est déclarée et payée vers le 19-24 du mois suivant. */
  function vatSchedule(state, now) {
    now = now || new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var vatOf = function (y) { return yearSummary(state, y).vat; };
    var items = [];
    if (state.vatRegime === 'monthly') {
      for (var i = -1; i <= 0; i++) {
        var p = new Date(now.getFullYear(), now.getMonth() + i, 1), key = monthKey(p);
        var item = state.months.find(function (m) { return m.month === key; });
        items.push({ date: new Date(p.getFullYear(), p.getMonth() + 1, 24), when: 'vers le 24', dueMonth: monthKey(new Date(p.getFullYear(), p.getMonth() + 1, 1)), period: key, amount: item ? calc(state, item).vat : null });
      }
    } else {
      var acomptes = function (y) { var v = vatOf(y - 1); return v >= 1000 ? v : 0; };
      [now.getFullYear() - 1, now.getFullYear()].forEach(function (y) {
        var base = acomptes(y);
        if (base) {
          items.push({ date: new Date(y, 6, 15), when: 'mi-juillet', label: 'Acompte de juillet', amount: Math.round(base * 0.55) });
          items.push({ date: new Date(y, 11, 15), when: 'mi-décembre', label: 'Acompte de décembre', amount: Math.round(base * 0.40) });
        }
        items.push({ date: new Date(y + 1, 4, 5), when: 'début mai', label: 'Solde ' + y + ' (CA12)', amount: Math.max(0, vatOf(y) - Math.round(base * 0.55) - Math.round(base * 0.40)), year: y });
      });
    }
    items.sort(function (a, b) { return a.date - b.date; });
    var next = items.find(function (x) { return x.date >= today && (x.amount === null || x.amount > 0); }) || null;
    if (next) next.days = Math.round((next.date - today) / 86400000);
    return { regime: state.vatRegime, next: next, yearVat: vatOf(now.getFullYear()) };
  }

  /* Objectif d'une année : le sien, sinon celui de l'année précédente la plus proche (en attendant le bilan). */
  function goalFor(state, year) {
    year = String(year);
    var goals = state.goals || {};
    if (goals[year] > 0) return goals[year];
    var before = Object.keys(goals).filter(function (y) { return y < year; }).sort().pop();
    return before ? goals[before] : 0;
  }
  function planFor(state, year) { return (state.yearPlans || {})[String(year)] || null; }
  /* Part de l'objectif annuel pour chaque mois (12 poids qui font 1). */
  function monthWeights(state, year) {
    var plan = planFor(state, year);
    if (plan && Array.isArray(plan.weights) && plan.weights.length === 12) {
      var t = plan.weights.reduce(function (s, w) { return s + num(w); }, 0);
      if (t > 0) return plan.weights.map(function (w) { return num(w) / t; });
    }
    return Array(12).fill(1 / 12);
  }
  function monthGoal(state, key) {
    var g = goalFor(state, key.slice(0, 4));
    return g ? g * monthWeights(state, key.slice(0, 4))[Number(key.slice(5, 7)) - 1] : 0;
  }
  /* Répartition selon le rythme d'une année de référence, adoucie (moitié rythme, moitié égal) ;
     les mois « off » (vacances, pause) ne portent rien. */
  function seasonWeights(state, baseYear, offMonths, follow) {
    var off = (offMonths || []).map(Number);
    var rev = Array(12).fill(null), known = monthsOfYear(state, baseYear);
    known.forEach(function (m) { rev[Number(m.month.slice(5, 7)) - 1] = calc(state, m).revenue; });
    /* Mois non saisi (décembre pas encore fini…) : la moyenne des autres, pour ne pas le pénaliser. */
    var mean = known.length ? sum(known, function (m) { return calc(state, m).revenue; }) / known.length : 0;
    rev = rev.map(function (v) { return v === null ? mean : v; });
    var total = rev.reduce(function (s, v) { return s + v; }, 0);
    var w = rev.map(function (v, i) {
      if (off.indexOf(i + 1) !== -1) return 0;
      return follow && total > 0 ? (v / total) * 0.5 + (1 / 12) * 0.5 : 1;
    });
    var t = w.reduce(function (s, v) { return s + v; }, 0) || 1;
    return w.map(function (v) { return Math.round(v / t * 10000) / 10000; });
  }
  /* CA mensuel à faire pour te verser « pay » chaque mois : URSSAF et charges pro (fixes + moyenne des variables) comprises. */
  function revenueForPay(state, pay, key) {
    key = key || monthKey();
    var rate = (state.bncTaxRate + state.cfpRate + state.cciRate + (state.vlEnabled ? state.vlBncRate : 0)) / 100;
    var recent = state.months.slice(0, 6);
    var proVar = recent.length ? sum(recent, function (m) { return m.variable + m.invest; }) / recent.length : 0;
    var need = num(pay) + fixedTotal(state, 'pro', key) + proVar;
    return rate < 1 ? need / (1 - rate) : need;
  }
  /* Bilan d'une année terminée (ou presque), pour le questionnaire de fin d'année. */
  function yearReview(state, year) {
    var y = yearSummary(state, String(year)), g = goalFor(state, year);
    var rows = y.months.map(function (m) { var t = calc(state, m); return { month: m.month, revenue: t.revenue, pocket: t.pocket }; });
    var sorted = rows.slice().sort(function (a, b) { return b.revenue - a.revenue; });
    return {
      year: String(year), count: y.count, revenue: y.revenue, micro: y.micro, urssaf: y.urssaf, pocket: sum(rows, function (r) { return r.pocket; }),
      goal: g, goalPercent: g ? y.revenue / g * 100 : 0, best: sorted[0] || null, worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
      average: y.count ? y.revenue / y.count : 0
    };
  }

  function forecast(state, year) {
    var y = yearSummary(state, year);
    var goal = goalFor(state, year);
    var remainingMonths = Math.max(0, 12 - y.count);
    var projection = y.revenue + y.average * remainingMonths;
    var avg = function (v) { return y.count ? v / y.count : 0; };
    var projectedExpenses = avg(y.expenses) * 12;
    /* TVA : moyenne des seuls mois soumis, projetée sur les mois restants. */
    var vatMonths = y.months.filter(function (m) { return m.vatCollected || m.vatDeduct; }).length;
    var projectedVat = y.vat + (vatMonths ? y.vat / vatMonths : 0) * remainingMonths;
    var deduct = sum(y.months, function (m) { return m.vatDeduct; });
    var projectedUrssaf = avg(y.urssaf) * 12;
    /* Base N-1 : CA saisi pour cette année-là, sinon l'année complète dans l'app, sinon l'ancien champ unique. */
    var prevYear = String(Number(year) - 1), prev = yearSummary(state, prevYear);
    var growthBase = num((state.annualHistory || {})[prevYear]) || (prev.count >= 12 ? prev.revenue : 0) || (state.n1AnnualRevenueYear === prevYear || !state.n1AnnualRevenueYear ? state.n1AnnualRevenue || 0 : 0);
    return {
      summary: y, remainingMonths: remainingMonths, projection: projection,
      goal: goal,
      goalPercent: goal ? projection / goal * 100 : 0,
      goalProgress: goal ? y.revenue / goal * 100 : 0,
      projectedExpenses: projectedExpenses, projectedVat: projectedVat, projectedUrssaf: projectedUrssaf,
      projectedNet: projection - projectedExpenses + avg(deduct) * 12 - projectedUrssaf,
      growthBase: growthBase,
      /* Croissance que représente l'objectif annuel par rapport à l'année précédente. */
      goalGrowth: growthBase && goal ? (goal / growthBase - 1) * 100 : null,
      projectedGrowth: growthBase ? (projection / growthBase - 1) * 100 : null,
      goalRequired: remainingMonths && goal ? Math.max(0, goal - y.revenue) / remainingMonths : 0
    };
  }

  /* ---------- Bricks ---------- */
  function bricksMetrics(b) {
    if (!b) return null;
    var invested = num(b.invested), repaid = num(b.repaid);
    var capital = b.importedFromXlsx ? Math.max(0, invested - repaid) : (b.currentCapital != null ? num(b.currentCapital) : Math.max(0, invested - repaid));
    var monthly = b.monthlyInvestments || {};
    var activeMonths = b.importedFromXlsx ? Object.keys(monthly).length : 0;
    var historyMonths = Math.max(1, activeMonths || num(b.historyMonths) || (b.history ? b.history.length : 0) || 14);
    var projects = (b.projects || []).filter(function (p) { return num(p.invested) - num(p.repaid) > 0; });
    var history = Object.keys(monthly).sort().map(function (k) { return { month: k, value: num(monthly[k]) }; });
    if (!history.length && Array.isArray(b.history)) history = b.history.map(function (h) { return { month: h[0], value: num(h[1]) }; });
    return {
      capital: capital, wallet: num(b.wallet), portfolio: capital + num(b.wallet),
      average: invested / historyMonths, historyMonths: historyMonths,
      lastInvestment: num(b.lastInvestment != null ? b.lastInvestment : (b.history && b.history.length ? b.history[b.history.length - 1][1] : 0)),
      lastIncome: num(b.lastIncome != null ? b.lastIncome : (b.history && b.history.length ? b.history[b.history.length - 1][2] : 0)),
      lastPeriod: b.lastPeriod || '', repaid: repaid, invested: invested,
      income: num(b.income) - num(b.withholding),
      activeProjects: b.activeProjectCount != null && !b.importedFromXlsx ? num(b.activeProjectCount) : projects.length,
      bricksCount: b.importedFromXlsx ? null : (b.currentBricks || null),
      projects: projects.sort(function (a, c) { return (num(c.invested) - num(c.repaid)) - (num(a.invested) - num(a.repaid)); }),
      rate: num(b.expectedRate || 8.5) / 100,
      history: history.slice(-12),
      updated: b.updated || ''
    };
  }
  function bricksProjection(metrics, years) {
    var capital = metrics.capital + metrics.average * 12 * years;
    return { capital: capital, monthlyInterest: capital * metrics.rate / 12 };
  }
  function bricksNumber(value) { return Number(String(value == null ? '' : value).replace(/\s/g, '').replace(',', '.').replace(/[^0-9.\-]/g, '')) || 0; }
  function bricksMonthKey(value) {
    var text = String(value == null ? '' : value).trim();
    var parts = text.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (parts) return parts[3] + '-' + String(parts[2]).padStart(2, '0');
    var parsed = new Date(text);
    return isNaN(parsed.getTime()) ? '' : monthKey(parsed);
  }
  /* Lecture de l'export « transactions » de Bricks, identique à la version d'origine. */
  function parseBricksRows(sheetRows, previous, labelMonth) {
    var rows = sheetRows.filter(function (row) { return Array.isArray(row) && row.some(function (v) { return String(v == null ? '' : v).trim() !== ''; }); });
    if (rows.length < 2) throw new Error('Le fichier Bricks ne contient pas assez de transactions.');
    var norm = function (v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); };
    var headers = rows.shift().map(norm);
    var idx = function (n) { return headers.findIndex(function (h) { return h.indexOf(n) !== -1; }); };
    var typeI = idx('type'), amountI = idx('montant'), propI = idx('propriet'), dateI = idx('date'), statusI = idx('statut');
    if (typeI < 0 || amountI < 0) throw new Error('Colonnes « type » et « montant (€) » introuvables dans cet export Bricks.');
    previous = previous || {};
    var inv = {}, inc = {}, wh = {}, projects = {};
    var r = { wallet: 0, deposits: 0, invested: 0, repaid: 0, income: 0, withholding: 0, updated: new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }), monthlyInvestment: previous.monthlyInvestment || 650, expectedRate: previous.expectedRate || 8.5, projectionHorizon: previous.projectionHorizon || 1, projects: [], importedFromXlsx: true };
    var project = function (name) { if (!projects[name]) projects[name] = { name: name, invested: 0, repaid: 0, income: 0 }; return projects[name]; };
    rows.forEach(function (v) {
      var status = statusI >= 0 ? norm(v[statusI]) : '';
      if (status && status.indexOf('validee') === -1) return;
      var type = norm(v[typeI]), amount = bricksNumber(v[amountI]), name = String(v[propI] == null ? '' : v[propI]).trim(), month = bricksMonthKey(v[dateI]);
      r.wallet += amount;
      if (type.indexOf('achat de brick') !== -1) {
        var a = Math.abs(amount); r.invested += a;
        if (month) inv[month] = (inv[month] || 0) + a;
        if (name) project(name).invested += a;
      } else if (type.indexOf('remboursement de capital') !== -1) {
        var rp = Math.abs(amount); r.repaid += rp;
        if (name) project(name).repaid += rp;
      } else if (type.indexOf('revenus revers') !== -1 || type.indexOf('solde boost') !== -1) {
        var i = Math.abs(amount); r.income += i;
        if (month) inc[month] = (inc[month] || 0) + i;
        if (name) project(name).income += i;
      } else if (type.indexOf('prelevement a la source') !== -1) {
        var w = Math.abs(amount); r.withholding += w;
        if (month) wh[month] = (wh[month] || 0) + w;
      } else if (type.indexOf('credit par carte') !== -1 || type.indexOf('credit par virement') !== -1) r.deposits += Math.abs(amount);
    });
    var lastInv = Object.keys(inv).sort().pop() || '', lastInc = Object.keys(inc).sort().pop() || '';
    var period = lastInv || lastInc;
    r.lastInvestment = lastInv ? inv[lastInv] : 0;
    r.lastIncome = lastInc ? (inc[lastInc] || 0) - (wh[lastInc] || 0) : 0;
    r.lastPeriod = period ? (labelMonth ? labelMonth(period) : period) : 'Export importé';
    r.historyMonths = Math.max(1, Object.keys(inv).length);
    r.monthlyInvestments = inv; r.monthlyIncomes = inc; r.monthlyWithholdings = wh;
    r.projects = Object.keys(projects).map(function (k) { return projects[k]; });
    return r;
  }

  var api = {
    fixedPayer: fixedPayer, fixedCounted: fixedCounted, fixedByPayer: fixedByPayer, goalFor: goalFor, planFor: planFor, monthWeights: monthWeights, monthGoal: monthGoal, seasonWeights: seasonWeights, revenueForPay: revenueForPay, yearReview: yearReview,
    KEY: KEY, MONTH_FIELDS: MONTH_FIELDS, num: num, uid: uid, monthKey: monthKey, emptyMonth: emptyMonth,
    KINDS: KINDS, splitTotals: splitTotals, activityTotals: activityTotals,
    normalize: normalize, sortMonths: sortMonths, load: load, persist: persist,
    monthlyAmount: monthlyAmount, periodMonths: periodMonths, fixedActive: fixedActive, fixedTotal: fixedTotal, fixedYear: fixedYear, calc: calc, monthsOfYear: monthsOfYear, years: years,
    yearSummary: yearSummary, lastYearRevenue: lastYearRevenue, parseAmount: parseAmount, checkMonthPatch: checkMonthPatch, applyMonthPatch: applyMonthPatch,
    BANK_ACTIONS: BANK_ACTIONS, bankKey: bankKey, parseBankCsv: parseBankCsv, matchBankRule: matchBankRule, bankActionsFor: bankActionsFor, fixedMatches: fixedMatches, fixedNear: fixedNear, applyBankImport: applyBankImport, rememberBankRule: rememberBankRule, threshold: threshold, urssafUpcoming: urssafUpcoming, vatSchedule: vatSchedule, forecast: forecast,
    bricksMetrics: bricksMetrics, bricksProjection: bricksProjection, parseBricksRows: parseBricksRows
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FOSCore = api;
}(typeof window !== 'undefined' ? window : globalThis));
