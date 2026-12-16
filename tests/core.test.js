/* Tests des calculs (chiffres fictifs). Lancer : node --test tests/*.test.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

function state(extra) {
  return C.normalize(Object.assign({ bncTaxRate: 24.6, bicTaxRate: 21.2, months: [] }, extra));
}
function month(id, v) { return Object.assign(C.emptyMonth(id), v); }

test('URSSAF : seulement BNC + BIC, arrondi ligne par ligne', () => {
  const s = state();
  const r = C.calc(s, month('2026-03', { bnc: 1000, bic: 500, cdd: 2000, sacem: 300 }));
  assert.equal(r.bncContribution, 246);
  assert.equal(r.bicContribution, 106);
  assert.equal(r.cfpContribution, Math.round(1500 * 0.1 / 100));
  assert.equal(r.cciContribution, Math.round(1500 * 0.044 / 100));
  assert.equal(r.vlContribution, 0);
  assert.equal(r.urssaf, 246 + 106 + 2 + 1);
  assert.equal(r.revenue, 3800);
});

test('Versement libératoire ajouté quand il est activé', () => {
  const s = state({ vlEnabled: true });
  const r = C.calc(s, month('2026-03', { bnc: 1000, bic: 1000 }));
  assert.equal(r.vlContribution, 22 + 17);
});

test('TVA neutre dans « dans ta poche »', () => {
  const s = state();
  const sans = C.calc(s, month('2026-03', { bnc: 1000, variable: 120 }));
  const avec = C.calc(s, month('2026-03', { bnc: 1000, variable: 120, vatCollected: 200, vatDeduct: 20 }));
  assert.equal(avec.vat, 180);
  assert.equal(avec.pocket - sans.pocket, 20); /* seule la TVA récupérée allège les dépenses */
});

test('Charges annuelles ramenées au mois', () => {
  const s = state({ fixed: [{ amount: 1200, frequency: 'annual', scope: 'pro' }, { amount: 50, scope: 'perso' }] });
  assert.equal(C.fixedTotal(s, 'pro'), 100);
  assert.equal(C.fixedTotal(s, 'perso'), 50);
});

test('Mois en double : la dernière saisie est gardée', () => {
  const s = state({ months: [month('2026-01', { bnc: 100 }), month('2026-01', { bnc: 999 })] });
  assert.equal(s.months.length, 1);
  assert.equal(s.months[0].bnc, 999);
});

test('Ancien champ « autres » fusionné dans le CDD une seule fois', () => {
  const s = state({ months: [month('2026-01', { other: 50, cdd: 100 })] });
  assert.equal(s.months[0].cdd, 150);
  const again = C.normalize(JSON.parse(JSON.stringify(s)));
  assert.equal(again.months[0].cdd, 150);
});

test('Seuil : un mois sauté compte pour zéro dans la moyenne', () => {
  const s = state({ months: [month('2026-01', { bnc: 10000 }), month('2026-04', { bnc: 10000 })] });
  const t = C.threshold(s, 2026, 37500);
  assert.equal(t.micro, 20000);
  /* 20 000 € sur 4 mois = 5 000 €/mois, il reste 17 500 € -> 4 mois après avril */
  assert.equal(t.crossing, '2026-08');
});

test('Seuil dépassé', () => {
  const s = state({ months: [month('2026-01', { bnc: 40000 })] });
  assert.equal(C.threshold(s, 2026, 37500).crossed, true);
});

test('Prélèvement URSSAF : M+2 le 1er du mois', () => {
  const s = state({ months: [month('2026-10', { bnc: 1000 }), month('2026-11', { bnc: 2000 })] });
  const u = C.urssafUpcoming(s, new Date(2026, 11, 16));
  assert.equal(u.paymentMonth, '2027-01');
  assert.equal(u.period, '2026-11');
  assert.equal(u.total, C.calc(s, s.months.find(m => m.month === '2026-11')).urssaf);
  assert.equal(u.last.period, '2026-10');
});

test('Répartition par activité : la case déclarée du mois prime', () => {
  const s = state({ activities: [{ id: 'a', label: 'Agence', kind: 'bnc' }] });
  const t = C.splitTotals(s, { a: 500, '~bic': 100 }, { a: 'bic' });
  assert.equal(t.bnc, 0);
  assert.equal(t.bic, 600);
});

test('Acomptes TVA réel simplifié : 55 % juillet, 40 % décembre', () => {
  const s = state({ months: [month('2025-06', { vatCollected: 2000 }), month('2026-06', { vatCollected: 500 })] });
  const v = C.vatSchedule(s, new Date(2026, 6, 1));
  assert.equal(v.next.label, 'Acompte de juillet');
  assert.equal(v.next.amount, 1100);
});

test('Charge limitée à une période : comptée seulement ces mois-là', () => {
  const s = state({ fixed: [
    { label: 'Taxe 2026', amount: 1200, frequency: 'annual', scope: 'perso', from: '2026-01', to: '2026-12' },
    { label: 'Taxe 2027', amount: 2400, frequency: 'annual', scope: 'perso', from: '2027-01' },
    { label: 'Mutuelle', amount: 50, scope: 'perso' }
  ] });
  assert.equal(C.fixedTotal(s, 'perso', '2025-12'), 50);
  assert.equal(C.fixedTotal(s, 'perso', '2026-06'), 150);
  assert.equal(C.fixedTotal(s, 'perso', '2027-03'), 250);
  assert.equal(C.calc(s, month('2026-06', {})).personal, 150);
  assert.equal(C.calc(s, month('2027-06', {})).personal, 250);
});

test('Période invalide ignorée', () => {
  const s = state({ fixed: [{ amount: 10, from: 'n’importe quoi' }] });
  assert.equal(s.fixed[0].from, '');
  assert.equal(C.fixedTotal(s, null, '2020-01'), 10);
});

test('Total à étaler : 1 680 € de septembre à décembre = 420 € par mois', () => {
  const s = state({ fixed: [{ label: 'Impôt', amount: 1680, frequency: 'total', scope: 'perso', from: '2026-09', to: '2026-12' }] });
  assert.equal(C.periodMonths(s.fixed[0]), 4);
  assert.equal(C.fixedTotal(s, 'perso', '2026-08'), 0);
  assert.equal(C.fixedTotal(s, 'perso', '2026-10'), 420);
  assert.equal(C.fixedTotal(s, 'perso', '2027-01'), 0);
  assert.equal(C.fixedYear(s, 2026, 'perso'), 1680);
});

test('Débits du mois : comptés dans les charges pro ou perso', () => {
  const s = state({ fixed: [{ amount: 100, scope: 'perso' }] });
  const m = s.months.length ? null : C.normalize({ months: [month('2026-12', { bnc: 1000, debits: [
    { label: 'Prélèvement à la source', amount: 123 }, { label: 'Logiciel', amount: 30, scope: 'pro' }, { label: 'vide', amount: 0 }
  ] })] }).months[0];
  assert.equal(m.debits.length, 2);
  assert.equal(m.debits[0].scope, 'perso');
  const r = C.calc(s, m);
  assert.equal(r.personal, 223);
  assert.equal(r.expenses, 30);
  assert.equal(r.debits, 153);
  assert.equal(r.fixed, 100);
  /* Le détail retombe exactement sur « dans ta poche » */
  assert.equal(r.revenue - r.urssaf - r.fixed - r.debits - r.spent + r.vatDeduct, r.pocket);
});

test('Additions dans un champ', () => {
  assert.equal(C.parseAmount('300+248'), 548);
  assert.equal(C.parseAmount('1 200,50 - 30'), 1170.5);
  assert.equal(C.parseAmount('548 €'), 548);
  assert.equal(C.parseAmount(''), 0);
  assert.ok(Number.isNaN(C.parseAmount('alert(1)')));
});

test('Recettes N-1 : le même mois de l’année d’avant si rien n’est saisi', () => {
  const s = state({ months: [month('2025-12', { bnc: 900, cdd: 100 }), month('2026-12', { bnc: 500 })] });
  const dec = s.months.find(m => m.month === '2026-12');
  assert.equal(C.lastYearRevenue(s, dec), 1000);
  assert.equal(C.lastYearRevenue(s, Object.assign({}, dec, { lastYear: 700 })), 700);
});

test('Import d’un mois : ajoute sans remplacer, refuse un doublon', () => {
  const s = state({ months: [month('2026-11', { bnc: 2000, personal: 100 })] });
  const p = C.checkMonthPatch({ type: 'freelance-os-month', version: 1, id: 'lcl-2026-11', month: '2026-11', add: { personal: 400.5, variable: 21.6 }, debits: [{ label: 'Prélèvement à la source', amount: 123 }] });
  assert.ok(!p.error);
  assert.ok(!C.applyMonthPatch(s, p).error);
  const m = s.months[0];
  assert.equal(m.bnc, 2000);
  assert.equal(m.personal, 500.5);
  assert.equal(m.variable, 21.6);
  assert.equal(m.debits.length, 1);
  assert.match(C.applyMonthPatch(s, p).error, /déjà été importé/);
  assert.equal(s.months[0].personal, 500.5);
  /* le mois survit à une relecture */
  const again = C.normalize(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(again.months[0].imports, ['lcl-2026-11']);
});

test('Import d’un mois : montant invalide refusé en entier', () => {
  assert.ok(C.checkMonthPatch({ type: 'freelance-os-month', version: 1, id: 'x', month: '2026-11', add: { personal: -5 } }).error);
  assert.ok(C.checkMonthPatch({ type: 'freelance-os-month', version: 1, id: 'x', month: '2026-11', debits: [{ label: 'a', amount: 'abc' }] }).error);
  assert.ok(C.checkMonthPatch({ type: 'autre' }).error);
});

const CSV = '﻿01/11/2026;100,00;;00000 TEST\n' +
  '02/11/2026;-12,50;Carte;;CB  SUPER MARCHE 01/11/26;;0;Divers\n' +
  '03/11/2026;-50;Prélèvement;;ECHEANCE PRET 031126;;;\n' +
  '04/11/2026;200;Virement;;;VIR INST CLIENT;;\n' +
  '05/11/2026;-123;Virement;;PRLV SEPA IMPOTS;;;\n' +
  '26/11/2026;-420;Virement;;PRLV SEPA IMPOTS;;;\n' +
  '30/11/2026;-305,50;;00000 TEST\n';

test('Relevé : lecture et contrôle du solde', () => {
  const p = C.parseBankCsv(CSV);
  assert.equal(p.lines.length, 5);
  assert.equal(p.balanceOk, true);
  assert.equal(p.lines[0].key, 'CB SUPER MARCHE');
  assert.equal(p.lines[2].label, 'VIR INST CLIENT');
  assert.equal(C.parseBankCsv(CSV.replace('-12,50', '-12,40')).balanceOk, false);
});

test('Relevé : charges fixes reconnues au centime', () => {
  const s = state({ fixed: [
    { id: 'pret', label: 'Prêt', amount: 50, scope: 'perso' },
    { id: 'ir', label: 'Impôt', amount: 1680, frequency: 'total', scope: 'perso', from: '2026-09', to: '2026-12' }
  ] });
  const p = C.parseBankCsv(CSV);
  assert.deepEqual(C.fixedMatches(s, p.lines[1]).map(f => f.id), ['pret']);
  assert.deepEqual(C.fixedMatches(s, p.lines[4]).map(f => f.id), ['ir']);
  assert.deepEqual(C.fixedMatches(s, p.lines[3]), []);
  assert.deepEqual(C.fixedMatches(s, p.lines[2]), []); /* une entrée n'est jamais une charge */
});

test('Relevé : règles retenues, même libellé à deux montants', () => {
  const s = state({ fixed: [{ id: 'ir', label: 'Impôt', amount: 1680, frequency: 'total', scope: 'perso', from: '2026-09', to: '2026-12' }] });
  const p = C.parseBankCsv(CSV);
  C.rememberBankRule(s, Object.assign({}, p.lines[3], { action: 'debit-perso', debitLabel: 'Prélèvement à la source', category: 'Impôts & taxes' }));
  C.rememberBankRule(s, Object.assign({}, p.lines[4], { action: 'fixed', fixedId: 'ir' }));
  assert.equal(C.matchBankRule(s.bankRules, p.lines[3]).action, 'debit-perso');
  assert.equal(C.matchBankRule(s.bankRules, p.lines[4]).action, 'fixed');
  /* un montant inconnu sous ce libellé : on redemande */
  assert.equal(C.matchBankRule(s.bankRules, Object.assign({}, p.lines[3], { amount: -99 })), null);
});

test('Relevé : import tout ou rien, sans doublon, recettes intactes', () => {
  const s = state({ months: [month('2026-11', { bnc: 2000 })], fixed: [{ id: 'pret', label: 'Prêt', amount: 50, scope: 'perso' }] });
  const lines = C.parseBankCsv(CSV).lines;
  const choice = [{ action: 'perso', category: 'Courses' }, { action: 'fixed', fixedId: 'pret' }, { action: 'ignore' }, { action: 'debit-perso', debitLabel: 'Prélèvement à la source', category: 'Impôts & taxes' }, { action: 'ignore' }];
  const classed = lines.map((l, i) => Object.assign({}, l, choice[i]));
  assert.ok(C.applyBankImport(s, classed.map((l, i) => i === 0 ? Object.assign({}, l, { action: '' }) : l)).error);
  assert.equal(s.months[0].personal, 0);
  const r = C.applyBankImport(s, classed, 'releve:test');
  assert.ok(!r.error);
  const m = s.months[0];
  assert.equal(m.bnc, 2000);
  assert.equal(m.personal, 12.5);
  assert.deepEqual(m.debits.map(d => d.amount), [123]);
  assert.equal(m.bankLines.length, 5);
  C.applyBankImport(s, classed, 'releve:test');
  assert.equal(s.months[0].personal, 12.5);
  assert.equal(s.months[0].bankLines.length, 5);
});

test('Relevé : virements Neopure Sounds marqués Indy, autres entrées à classer', () => {
  const s = state({ months: [] });
  const csv = '01/11/2026;0;;00000 TEST\n03/11/2026;1100;Virement;;;VIR INST Neopure Sounds;;\n04/11/2026;60;Virement;;;VIR INST Wero UN AMI;;\n30/11/2026;1160;;00000 TEST\n';
  const p = C.parseBankCsv(csv);
  assert.equal(C.matchBankRule(s.bankRules, p.lines[0]).action, 'indy');
  assert.equal(C.matchBankRule(s.bankRules, p.lines[1]), null);
  const r = C.applyBankImport(s, [Object.assign({}, p.lines[0], { action: 'indy' }), Object.assign({}, p.lines[1], { action: 'ignore' })]);
  assert.ok(!r.error);
  assert.equal(s.bankSeen.length, 2);
  assert.equal(s.months[0].bankLines.length, 2);
  assert.equal(C.calc(s, s.months[0]).revenue, 0); /* visible, jamais compté */
});

test('Relevé : rentrée perso dans la poche, jamais dans le CA ; épargne non comptée', () => {
  const s = state({ months: [month('2026-11', { bnc: 1000 })] });
  const csv = '01/11/2026;0;;00000 TEST\n29/11/2026;60;Virement;;;VIR INST Wero UN ACHETEUR;;\n30/11/2026;200;Virement;;;VIR LIVRET A;;\n30/11/2026;-50;Virement;;VIR VERS LIVRET;;;\n30/11/2026;210;;00000 TEST\n';
  const p = C.parseBankCsv(csv);
  assert.equal(p.balanceOk, true);
  const before = C.calc(s, s.months[0]);
  const r = C.applyBankImport(s, [
    Object.assign({}, p.lines[0], { action: 'income', category: 'Rentrée · Vente d’objets (Leboncoin, Vinted…)' }),
    Object.assign({}, p.lines[1], { action: 'from-savings' }),
    Object.assign({}, p.lines[2], { action: 'to-savings' })
  ]);
  assert.ok(!r.error);
  const after = C.calc(s, s.months[0]);
  assert.equal(after.revenue, before.revenue);
  assert.equal(after.urssaf, before.urssaf);
  assert.equal(after.pocket - before.pocket, 60);
  assert.equal(s.months[0].extraIncome, 60);
});

test('Objectifs par année : migration, année suivante, répartition et versement', () => {
  const s = state({ goal: 42000, months: [month('2026-01', { bnc: 1000 }), month('2026-07', { bnc: 3000 })] });
  assert.equal(s.goals['2026'], 42000);
  assert.equal(C.goalFor(s, '2026'), 42000);
  assert.equal(C.goalFor(s, '2027'), 42000); // en attendant le bilan
  s.goals['2027'] = 48000;
  assert.equal(C.goalFor(s, '2026'), 42000);
  assert.equal(C.monthGoal(s, '2027-03'), 4000);
  const w = C.seasonWeights(s, '2026', [8], true);
  assert.equal(w[7], 0);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 0.001);
  assert.ok(w[6] > w[0]); // juillet plus fort que janvier
  s.yearPlans['2027'] = { weights: w };
  assert.equal(C.monthGoal(s, '2027-08'), 0);
  const need = C.revenueForPay(s, 2000, '2027-01');
  assert.ok(need > 2000);
  const r = C.yearReview(s, '2026');
  assert.equal(r.best.month, '2026-07');
  assert.equal(r.revenue, 4000);
});

test('Charges : compte payeur choisi ou déduit du relevé', () => {
  const s = state({ fixed: [{ id: 'a', label: 'Loyer', amount: 500, scope: 'perso' }, { id: 'b', label: 'Logiciel', amount: 30, scope: 'pro', paidFrom: 'indy' }, { id: 'c', label: 'Box', amount: 20, scope: 'perso' }],
    bankRules: [{ key: 'PRLV LOYER', amount: null, action: 'fixed', fixedId: 'a' }] });
  assert.equal(C.fixedPayer(s, s.fixed[0]), 'bank');
  assert.equal(C.fixedPayer(s, s.fixed[1]), 'indy');
  assert.equal(C.fixedPayer(s, s.fixed[2]), '');
  const by = C.fixedByPayer(s, '2026-11');
  assert.equal(by.bank, 500); assert.equal(by.indy, 30); assert.equal(by.unknown, 20);
});

test('Compte commun : virement déduit, charges payées par le commun non déduites', () => {
  const s = state({ months: [month('2026-11', { bnc: 3000 })], fixed: [{ id: 'loyer', label: 'Loyer', amount: 900, scope: 'perso', paidFrom: 'joint' }, { id: 'tel', label: 'Box', amount: 20, scope: 'perso' }] });
  assert.equal(C.fixedTotal(s, 'perso', '2026-11'), 20);
  const csv = '01/11/2026;0;;00000 TEST\n05/11/2026;-800;Virement;;VIR SEPA M TEST OU MME TEST;;;\n30/11/2026;-800;;00000 TEST\n';
  const p = C.parseBankCsv(csv);
  assert.equal(p.balanceOk, true);
  assert.equal(C.fixedMatches(s, Object.assign({}, p.lines[0], { amount: -900 })).length, 0);
  const before = C.calc(s, s.months[0]).pocket;
  const r = C.applyBankImport(s, [Object.assign({}, p.lines[0], { action: 'joint' })]);
  assert.ok(!r.error);
  assert.equal(before - C.calc(s, s.months[0]).pocket, 800);
});

test('Relevé : salaire déjà saisi, visible mais jamais compté', () => {
  const s = state({ months: [month('2026-10', { cdd: 268.59 })] });
  const csv = '01/10/2026;0;;00000 TEST\n28/10/2026;268,59;Virement;;;VIREMENT EMPLOYEUR TEST;;\n31/10/2026;268,59;;00000 TEST\n';
  const p = C.parseBankCsv(csv);
  assert.equal(p.balanceOk, true);
  assert.ok(C.bankActionsFor(p.lines[0]).includes('salary'));
  const before = C.calc(s, s.months[0]);
  const r = C.applyBankImport(s, [Object.assign({}, p.lines[0], { action: 'salary' })]);
  assert.ok(!r.error);
  const after = C.calc(s, s.months[0]);
  assert.equal(after.revenue, before.revenue);
  assert.equal(after.pocket, before.pocket);
  C.rememberBankRule(s, Object.assign({}, p.lines[0], { action: 'salary' }));
  assert.equal(C.matchBankRule(s.bankRules, Object.assign({}, p.lines[0], { amount: 512.3 })).action, 'salary');
});
