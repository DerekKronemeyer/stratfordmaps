// Town of Stratford finances, year ended March 31, 2026: the figures, plain-language terms and term popups shared by the
// Town Revenues and Expenses report (revenues-and-expenses-2026.js) and the Where Your Property Taxes Go report (property-taxes-2026.js).
// Figures: Town of Stratford draft consolidated financial statements, year ended March 31, 2026 (as on the Town's Sankey).
// Listed under "scripts" in reports.json, so it loads before each report's own script.
window.TownFinances2026 = (() => {
  // Plain-language explanations, opened by tapping a dotted-underlined term (or shown in the diagram's tooltip).
  const TERMS = {
    draft: 'The Town&rsquo;s financial statements before the audit is finished. The final numbers could change once the audit is done.',
    assessment: 'The value the Province puts on your property for tax purposes. It&rsquo;s set by the Province, not the Town, and it isn&rsquo;t the same as what you paid or what you could sell for.',
    per100: 'Property tax rates are set per $100 of assessed value. At $1.51 per $100, a property assessed at $400,000 pays $6,040 a year.',
    resident: 'Someone who owns the home they live in and lives in PEI. Non-resident owners and businesses pay higher Town rates.',
    'Provincial Municipal Support': 'A yearly grant from the Province to the Town. The Town&rsquo;s budget calls it the CUSA grant.',
    'Amortization of Tangible Capital Assets': 'Also called depreciation. The cost of things the Town owns, like buildings, roads and vehicles, spread over the years they&rsquo;re used. It&rsquo;s an accounting cost, not money paid out this year.',
    'Interest on Long Term Debt': 'Interest on money the Town borrowed for capital projects. Paying back the amount borrowed (the principal) isn&rsquo;t counted here.',
    'Business Park expansion': 'Part of what was left after the year&rsquo;s expenses. 57% of the operating surplus came from the Stratford Business Park and is set aside for a future expansion of the Business Park.',
    'Community Growth and other reserves': 'Part of what was left after the year&rsquo;s expenses. 36% of the operating surplus came from the Town and was moved into reserves, including the Community Growth Reserve, money set aside for future projects. The unspent Housing Accelerator Fund money is shown with the Housing Accelerator Fund instead.',
    'Utility capital project reserves': 'Part of what was left after the year&rsquo;s expenses. 7% of the operating surplus came from the Stratford Utility Corporation and was moved into its reserves for future water and sewer projects.',
    'Unspent Housing Accelerator Fund': 'Housing Accelerator Fund money received in the year but not spent by the end of it, so it&rsquo;s part of what was left after the year&rsquo;s expenses.',
    'Stratford Utility Corporation': 'The Town&rsquo;s water and sewer utility, a separate corporation paid for by water and sewer bills.',
    'Utility expenses': 'What the water and sewer utility spent running the water and sewer systems, paid for by water and sewer bills.',
    'Stratford Business Park': 'The Town&rsquo;s business park corporation, which runs the Stratford Business Park.',
    'Business Park expenses': 'What the Business Park corporation spent, paid for by its own revenue.',
    'CMHC Housing Accelerator Funding': 'Federal money from the Canada Mortgage and Housing Corporation that can only be spent on the Town&rsquo;s Housing Accelerator Fund projects.',
    'Housing Accelerator Fund projects': 'Projects paid for by the federal Housing Accelerator Fund, aimed at getting more homes built faster.',
  };

  // [group, colour, [[item, amount]...]]. Colours are the validated dark categorical slots.
  // The three flows property tax doesn't pay for come first on both sides, in the same order and colour, so their ribbons run straight across.
  // Their parts of the operating surplus sit in their own groups (surplus split per the Town's Winter 2027 newsletter, 57/36/7%;
  // the amounts are each body's revenue minus its spending, which matches those shares).
  const BYPASS = [
    ['Stratford Utility Corporation', '#338ced', [['Stratford Utility Corporation', 3929004]], [['Utility expenses', 3795792], ['Utility capital project reserves', 133212]]],
    ['Stratford Business Park', '#b08a5a', [['Stratford Business Park', 1223208]], [['Business Park expenses', 105890], ['Business Park expansion', 1117318]]],
    ['Housing Accelerator Fund', '#0aac23', [['CMHC Housing Accelerator Funding', 765912]], [['Housing Accelerator Fund projects', 616338], ['Unspent Housing Accelerator Fund', 149574]]],
  ];
  const REVENUE = [
    ...BYPASS.map(([, color, rev]) => [rev[0][0], color, rev]),
    ['Property tax', '#8a9099', [['Property tax', 8007435]]],
    ['Provincial Municipal Support', '#7a8089', [['Provincial Municipal Support', 2289305]]],
    ['Fees and other', '#a3a8b0', [['Rental', 893525], ['Development Permits', 178977], ['Recreation Programs', 173292], ['Police Fines', 129414], ['Other', 268029]]],
  ];
  const EXPENSES = [
    ...BYPASS.map(([name, color, , exp]) => [name, color, exp]),
    ['Staff', '#e76624', [['Salaries, Wages & Benefits', 3040341]]],
    ['Protective services', '#00a888', [['Fire Protection', 1512896], ['Police Protection', 1509408], ['Emergency Services Centre', 146192]]],
    ['Roads, transit and infrastructure', '#d28e05', [['Roads Conveyed to Province', 524089], ['Transit', 421458], ['Street Lighting & Electricity', 365955], ['Snow Removal', 272406], ['Buildings & Grounds Maintenance', 174565], ['Other - Infrastructure', 212737]]],
    ['Capital and debt', '#e24d8b', [['Amortization of Tangible Capital Assets', 1259209], ['Interest on Long Term Debt', 317673]]],
    ['Planning', '#b9bec6', [['Other - Planning', 6179]]],
    ['Recreation and community', '#9887ef', [['Arts, Culture & Events', 119784], ['Community Engagement', 104578], ['Rec Programs', 100555], ['Other - Recreation', 153149]]],
    ['General government', '#eb6263', [['Mayor & Council', 224695], ['Professional Fees', 153769], ['Insurance', 140699], ['Other - General', 381310], ['Other - Finance', 254455]]],
    // The Town's 36% of the surplus ($693,449) less the unspent Housing Accelerator Fund money shown above.
    ['Community Growth and other reserves', '#6b7078', [['Community Growth and other reserves', 543875]]],
  ];
  // Not paid for by property tax: these have their own funding, and the surplus isn't spending.
  const NOT_TAX = new Set([...BYPASS.map((g) => g[0]), 'Community Growth and other reserves']);
  const DEFAULT_TAX = 6040; // $400,000 assessment at $1.51 per $100 (the Town's own example)
  const TOWN_SHARE = 51 / 151;

  const sum = (a) => a.reduce((t, x) => t + x, 0);
  const gsum = (items) => sum(items.map((i) => i[1]));
  const TOTAL = sum(REVENUE.map((g) => gsum(g[2])));
  const short = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${Math.round(v / 1e3)}K`;
  const full = (v) => `$${Math.round(v).toLocaleString('en-CA')}`;
  const pct = (v, of = TOTAL) => `${(v / of * 100).toFixed(1)}%`;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  // ---------- Term popups (tap to open, tap again or elsewhere to close) ----------
  let openTerm = null;
  const pop = document.createElement('div');
  pop.className = 'term-pop'; pop.hidden = true; pop.setAttribute('role', 'tooltip'); pop.id = 'term-pop';
  document.body.appendChild(pop);
  const closeTerm = () => { if (openTerm) openTerm.setAttribute('aria-expanded', 'false'); openTerm = null; pop.hidden = true; };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.term');
    if (!btn) { if (!pop.contains(e.target)) closeTerm(); return; }
    if (openTerm === btn) { closeTerm(); return; }
    closeTerm();
    openTerm = btn; btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-describedby', 'term-pop');
    pop.innerHTML = TERMS[btn.dataset.term] || '';
    pop.hidden = false;
    const r = btn.getBoundingClientRect(), w = Math.min(320, innerWidth - 24);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(12, Math.min(r.left + scrollX, scrollX + innerWidth - w - 12))}px`;
    pop.style.top = `${r.bottom + scrollY + 6}px`;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTerm(); });
  document.querySelectorAll('.term').forEach((b) => b.setAttribute('aria-expanded', 'false'));

  return { TERMS, BYPASS, REVENUE, EXPENSES, NOT_TAX, DEFAULT_TAX, TOWN_SHARE, TOTAL, sum, gsum, short, full, pct, esc };
})();
