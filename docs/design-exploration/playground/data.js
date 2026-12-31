// The one source of figures for all three concepts. Every number is what the real app shows for the same
// INVENTED household (see 1-assessment.md); "left" is on the app's Budget tab. No real data.
window.D = {
  month: 'November 2026', monthShort: 'November', year: 2026, day: 18, days: 30, loaded: '15 November',
  netWorth: 171009, asOf: '15 November 2026',
  parts: [['Cash', 2338, ''], ['Savings', 11350, ''], ['Investments', 43721, ''], ['Home Equity', 113600, 'house − debt']],
  pesos: '45,050 MX$',
  income: 4120, spent: 1071, spentMtg: 2511, budget: 1295, left: 224, vs: 82.7, rate: 39.0,
  top10: 'largest 146 €', otros: '92 € in 1 entry',
  // name, actual, budget, vs %, % of total, sub-rows
  groups: [
    { key: 'disc', name: 'Discretionary', a: 471, b: 470, vs: 100.1, over: 1, cats: [
      ['Comida Fuera', 142, 180, 78.8, 13.2], ['Cafe / Antojos', 30, 50, 59.5, 2.8], ['Fiesta', 56, 90, 62.5, 5.3],
      ['Hobbies', 49, 50, 97.0, 4.5], ['Ropa/Zapatos', 102, 40, 254.3, 9.5], ['Otros', 92, 60, 154.0, 8.6]] },
    { key: 'semi', name: 'Semi-Discretionary', a: 323, b: 530, vs: 61.0, over: 0, cats: [
      ['Super', 256, 420, 60.9, 23.9, [['Mercado', 149], ['Tienda', 107]]], ['Transporte', 40, 80, 49.4, 3.7, [['Bus', 40]]], ['Suscripciones', 28, 30, 93.2, 2.6]] },
    { key: 'fix', name: 'Fixed', a: 277, b: 295, vs: 94.0, over: 0, cats: [
      ['House Expenses', 146, 160, 91.3, 13.6], ['Fixed Expenses', 99, 100, 98.5, 9.2], ['Gym', 33, 35, 94.0, 3.1]] }],
  mortgage: { total: 1440, interest: 820, principal: 620 },
  daily: [0, 47.81, 149.37, 59.09, 102.45, 91.94, 56.29, 26.98, 80.19, 106.86, 3.46, 127.94, 51.17, 19.4, 40.36, 54.97, 45.56, 7.38],
  add: { total: '2,511.22 €', pesos: 'Pesos: 820 MX$', cats: [
    ['Cafe / Antojos', 30, 'disc'], ['Super', 256, 'semi'], ['Comida Fuera', 142, 'disc'], ['Transporte', 40, 'semi'],
    ['Fiesta', 56, 'disc'], ['Ropa/Zapatos', 102, 'disc'], ['Vacaciones', 0, 'disc'], ['Dates', 0, 'disc'],
    ['Hobbies', 49, 'disc'], ['Otros', 92, 'disc'], ['Suscripciones', 28, 'semi'], ['House Expenses', 146, 'fix'],
    ['Fixed Expenses', 99, 'fix'], ['Gym', 33, 'fix'], ['Mortgage Interest', 820, 'mtg'], ['Mortgage Principal', 620, 'mtg']] },
  nav: ['Add', 'Dashboard', 'Activity', 'Budget', 'Balances', 'Mortgage', 'Runway', 'Inbox', 'Settings'],
};
// Category drawings copied from the app
window.CAT_ICONS = {
 "super": "<circle cx=\"9\" cy=\"19.5\" r=\"1.4\"/><circle cx=\"17\" cy=\"19.5\" r=\"1.4\"/><path d=\"M3 4h2.4l2.2 11h10l2.2-8H6.6\"/>",
 "comida fuera": "<path d=\"M6 3v6a2 2 0 0 0 4 0V3M8 3v18\"/><path d=\"M17 21V3c-2.5 1.2-3.5 4-3.5 8H17\"/>",
 "cafe / antojos": "<path d=\"M5 8h11v4.5A5 5 0 0 1 11 17.5h-1A5 5 0 0 1 5 12.5V8z\"/><path d=\"M16 9.5h1.5a2.3 2.3 0 0 1 0 4.6H16\"/><path d=\"M4 21h13\"/>",
 "dates": "<path d=\"M12 20.5s-7.5-4.6-7.5-10.4A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.5c0 5.800-7.500 10.400-7.500 10.400z\"/>",
 "fiesta": "<path d=\"M6 9h9v10.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V9z\"/><path d=\"M15 11h2.300a1.700 1.700 0 0 1 1.700 1.700v2.600a1.700 1.700 0 0 1-1.700 1.700H15\"/><path d=\"M6 9c-.4-2 1-3.300 2.500-3.300.6-1.400 3.400-1.400 4 0C14.200 5.700 15.400 7 15 9\"/>",
 "hobbies": "<path d=\"M12 3v13\"/><path d=\"M12 4l7 11h-7\"/><path d=\"M12 8L7 15h5\"/><path d=\"M4 19.500c2 1.400 4 1.400 6 0s4-1.400 6 0 3 1 4 0\"/>",
 "ropa/zapatos": "<path d=\"M8 3L3 6.500l2.500 3.500L8 9v11.500h8V9l2.500 1L21 6.500 16 3a4 4 0 0 1-8 0z\"/>",
 "vacaciones": "<path d=\"M12 3c.9 0 1.5.8 1.5 1.8V9l7 4.2v2l-7-2v4.1l2 1.6V21L12 20l-3.5 1v-1.300l2-1.600v-4.100l-7 2v-2l7-4.200V4.800C10.500 3.800 11.100 3 12 3z\"/>",
 "otros": "<circle cx=\"6\" cy=\"12\" r=\"1.500\"/><circle cx=\"12\" cy=\"12\" r=\"1.500\"/><circle cx=\"18\" cy=\"12\" r=\"1.500\"/>",
 "transporte": "<rect x=\"5\" y=\"6\" width=\"14\" height=\"12\" rx=\"3\"/><path d=\"M5 12h14\"/><path d=\"M9 3.500h6M12 3.500V6\"/><circle cx=\"9\" cy=\"15\" r=\".8\"/><circle cx=\"15\" cy=\"15\" r=\".8\"/><path d=\"M8 18l-1.500 3M16 18l1.500 3\"/>",
 "suscripciones": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M10 7.500v5l4.200-2.500z\"/><path d=\"M8 20h8M12 16v4\"/>",
 "house expenses": "<path d=\"M3 11.500L12 3.500l9 8\"/><path d=\"M5.500 10v10.500h13V10\"/><path d=\"M10 20.500v-6h4v6\"/>",
 "fixed expenses": "<path d=\"M6 3h12v18l-3-2-3 2-3-2-3 2V3z\"/><path d=\"M9 8h6M9 12h6\"/>",
 "gym": "<path d=\"M6 8v8M3.500 10v4M18 8v8M20.500 10v4M6 12h12\"/>",
 "mortgage principal": "<path d=\"M3 9.500L12 4.500l9 5\"/><path d=\"M5.500 11v7M9.500 11v7M14.500 11v7M18.500 11v7\"/><path d=\"M3.500 20.500h17\"/>",
 "mortgage interest": "<circle cx=\"7.500\" cy=\"7.500\" r=\"2.200\"/><circle cx=\"16.500\" cy=\"16.500\" r=\"2.200\"/><path d=\"M18 5.500L6 18.500\"/>",
 "salario": "<rect x=\"3\" y=\"6.500\" width=\"18\" height=\"11\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2.500\"/><path d=\"M6.500 12h.01M17.500 12h.01\"/>"
};
