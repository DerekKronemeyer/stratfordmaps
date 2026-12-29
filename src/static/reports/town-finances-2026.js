// Town of Stratford finances, year ended March 31, 2026: the figures, plain-language terms and term popups shared by the
// Town Revenues and Expenses report (revenues-and-expenses-2026.js) and the Where Your Property Taxes Go report (property-taxes-2026.js).
// Figures: Town of Stratford audited consolidated financial statements, year ended March 31, 2026 (as on the Town's Sankey).
// Listed under "scripts" in reports.json, so it loads before each report's own script.
window.TownFinances2026 = (() => {
  // Plain-language explanations, opened by tapping a dotted-underlined term (or shown in the diagram's tooltip).
  const TERMS = {
    assessment: 'The value the Province puts on your property for tax purposes. It&rsquo;s set by the Province, not the Town, and it isn&rsquo;t the same as what you paid or what you could sell for.',
    per100: 'Property tax rates are set per $100 of assessed value. At $1.51 per $100, a property assessed at $400,000 pays $6,040 a year.',
    resident: 'Someone who owns the home they live in and lives in PEI. Non-resident owners and businesses pay higher Town rates.',
    'Provincial Municipal Support': 'A yearly grant from the Province to the Town. The Town&rsquo;s budget calls it the CUSA grant. It was higher than budgeted in 2025-26 because a new revenue sharing agreement was passed after the Town finished its budget.',
    'Amortization of Tangible Capital Assets': 'Also called depreciation. The cost of things the Town owns, like buildings, roads and vehicles, spread over the years they&rsquo;re used. It&rsquo;s an accounting cost, not money paid out this year.',
    'Interest on Long Term Debt': 'Interest on money the Town borrowed for capital projects. Paying back the amount borrowed (the principal) isn&rsquo;t counted here.',
    'Business Park expansion': 'Part of what was left after the year&rsquo;s expenses. 57% of the operating surplus came from the Stratford Business Park and is set aside for a future expansion of the Business Park.',
    'Community Growth and other reserves': 'Part of what was left after the year&rsquo;s expenses. 36% of the operating surplus came from the Town and was moved into reserves, including the Community Growth Reserve, money set aside for future projects.',
    'Utility capital project reserves': 'Part of what was left after the year&rsquo;s expenses. 7% of the operating surplus came from the Stratford Utility Corporation and was moved into its reserves for future water and sewer projects.',
    'Stratford Utility Corporation': 'The Town&rsquo;s water and sewer utility, a separate corporation paid for by water and sewer bills.',
    'Utility expenses': 'What the water and sewer utility spent running the water and sewer systems, paid for by water and sewer bills.',
    'Stratford Business Park': 'The Town&rsquo;s business park corporation, which runs the Stratford Business Park. $1,216,280 of its revenue in 2025-26 came from selling land. It had no land sales the year before.',
    'Business Park expenses': 'What the Business Park corporation spent, paid for by its own revenue.',
    'CMHC Housing Accelerator Funding': 'Federal money from the Canada Mortgage and Housing Corporation that can only be spent on the Town&rsquo;s Housing Accelerator Fund projects.',
    'Housing Accelerator Fund projects': 'Projects paid for by the federal Housing Accelerator Fund, aimed at getting more homes built faster. The Town&rsquo;s budget documents say the fund also covers some costs counted in other lines, like software and part of the planning salaries.',
    // Line by line descriptions (2026-12-29): official sources only, nothing made up. Dollar breakdowns are Schedules 5 to 10 of the audited
    // statements; the rest is from the statements' notes, the Town's 2026-27 budget documents (CivicWeb 160945, 161473) and the Town's website.
    // Insurance has none because no official description was found.
    'Property tax': 'The Town&rsquo;s part of property tax. The Province bills it at the rates the Town sets, and pays it to the Town in monthly installments.',
    'Rental': 'Includes rent from the Public Schools Branch, which has its offices in the Stratford Town Centre.',
    'Development Permits': 'Fees for development permits, the Town&rsquo;s written permission to build or develop. The Town works out the fee when it reviews each application.',
    'Recreation Programs': 'Revenue from the Town&rsquo;s recreation programs. It was higher than budgeted in 2025-26 because more programs were offered and more people signed up.',
    'Police Fines': 'The amount depends on when fines are paid to the provincial court. It was higher than budgeted in 2025-26, and the Town says the RCMP are issuing more tickets.',
    'Other': 'CMHC housing supply study $84,641, interest $56,845, field maintenance fees $50,125, seniors&rsquo; complex wage allocation $29,150, income from government business enterprises $25,882, Switch program grants $15,983, miscellaneous $3,668 and animal control $1,735.',
    'Staff': 'Salaries and wages for the Town&rsquo;s general, finance, infrastructure, planning and recreation staff, along with staff development and travel, workers compensation, and staff EAP and incentives. Utility staff are counted in the Utility&rsquo;s expenses.',
    'Fire Protection': 'Provided under contract by the Cross Roads Fire Department. Includes the fire dues for all residential and commercial properties in Stratford, which are collected as part of municipal taxes.',
    'Police Protection': 'Provided under a 20-year contract with the RCMP, signed in 2012. The yearly cost depends on the RCMP&rsquo;s costs.',
    'Emergency Services Centre': 'The building at 4 Georgetown Road that houses the RCMP, the Cross Roads Fire Department and Island EMS.',
    'Roads Conveyed to Province': 'Roads the Town turned over to the Province. The Province owns and maintains all of the roads in Stratford, so roads turned over to it come off the Town&rsquo;s books as an expense.',
    'Transit': 'The T3 Transit service, shared with Charlottetown and Cornwall. The 2025-26 budget also paid for developing the daytime route within Stratford.',
    'Street Lighting & Electricity': 'Street lighting $261,069 and electricity $104,886. The Town says electricity cost less than budgeted because of solar panels.',
    'Snow Removal': 'Contracted out by tender, for sidewalks and most Town owned properties. The Province clears the roads.',
    'Buildings & Grounds Maintenance': 'Looking after the Town&rsquo;s buildings and properties. In 2025-26 it included repairs to stop leaks in the clock tower.',
    'Other - Infrastructure': 'Vehicles and equipment $67,148, beautification $37,880, grass cutting $32,436, water and sewer $23,736, signs $21,059, fuel $15,105, sidewalk maintenance $10,830 and small tools $4,543.',
    'Planning': 'Administrative costs $6,079 and heritage $100. Planning staff are counted under Staff, and planning consultants under Professional Fees.',
    'Arts, Culture & Events': 'Arts and culture $71,099 and events $48,685.',
    'Community Engagement': 'The Town&rsquo;s 2026-27 budget for this line includes a new website, diversity and inclusion work, and a resident survey.',
    'Rec Programs': 'What the Town spent on its recreation programs. The Town says its recreation and cultural programs were at or near capacity in 2025-26.',
    'Other - Recreation': 'Pownal rink grant $50,000, playground maintenance $45,974, sports field maintenance $33,927, CARI operating grant $19,775, rink operations $2,965 and promotion $508.',
    'Mayor & Council': 'Council honorariums $188,332, council development $33,941 and a discretionary fund of $2,422.',
    'Professional Fees': 'Planning $70,567, general government $57,746, finance $16,106 and infrastructure $9,350. The Town&rsquo;s budget says these include legal fees, consulting, website maintenance, and consultants for bylaw enforcement and the building code.',
    'Other - General': 'Library lease $99,595, sustainability $92,200, animal control $35,118, committees $34,750, Switch program $31,393, donations $28,950, municipal dues $25,000, watershed $16,929, promotions $11,094, Fiona related $4,356 and housing supply challenge $1,925.',
    'Other - Finance': 'Computer software and internet $54,924, office supplies $51,237, telephone $47,358, property tax $44,079, property tax rebates $37,937, interest and bank charges $12,449 and advertising $6,471.',
  };

  // [group, colour, [[item, amount]...]]. Colours are the validated dark categorical slots.
  // The three flows property tax doesn't pay for come first on both sides, in the same order and colour, so their ribbons run nearly straight across.
  // The Utility's and Business Park's parts of the operating surplus sit in their own groups (amounts from Schedules 5, 11 and 12 of the
  // audited statements, the Town's Winter 2027 newsletter gives the same split as 57/36/7%). Housing Accelerator Fund revenue is more than
  // its expense line, but the difference isn't unspent money: unspent CMHC money is deferred revenue (Note 5), not in these figures.
  const BYPASS = [
    ['Stratford Utility Corporation', '#338ced', [['Stratford Utility Corporation', 3929004]], [['Utility expenses', 3795792], ['Utility capital project reserves', 133212]]],
    ['Stratford Business Park', '#b08a5a', [['Stratford Business Park', 1223208]], [['Business Park expenses', 105890], ['Business Park expansion', 1117318]]],
    ['Housing Accelerator Fund', '#0aac23', [['CMHC Housing Accelerator Funding', 765912]], [['Housing Accelerator Fund projects', 616338]]],
  ];
  const REVENUE = [
    ...BYPASS.map(([, color, rev]) => [rev[0][0], color, rev]),
    ['Property tax', '#8a9099', [['Property tax', 8007435]]],
    ['Provincial Municipal Support', '#7a8089', [['Provincial Municipal Support', 2289305]]],
    ['Fees and other', '#a3a8b0', [['Rental', 893525], ['Development Permits', 178977], ['Recreation Programs', 173292], ['Police Fines', 129414], ['Other', 268029]]],
  ];
  const EXPENSES = [
    ...BYPASS.map(([name, color, , exp]) => [exp.length > 1 ? name : exp[0][0], color, exp]),
    ['Staff', '#e76624', [['Salaries, Wages & Benefits', 3040341]]],
    ['Protective services', '#00a888', [['Fire Protection', 1512896], ['Police Protection', 1509408], ['Emergency Services Centre', 146192]]],
    ['Roads, transit and infrastructure', '#d28e05', [['Roads Conveyed to Province', 524089], ['Transit', 421458], ['Street Lighting & Electricity', 365955], ['Snow Removal', 272406], ['Buildings & Grounds Maintenance', 174565], ['Other - Infrastructure', 212737]]],
    ['Capital and debt', '#e24d8b', [['Amortization of Tangible Capital Assets', 1259209], ['Interest on Long Term Debt', 317673]]],
    ['Planning', '#b9bec6', [['Other - Planning', 6179]]],
    ['Recreation and community', '#9887ef', [['Arts, Culture & Events', 119784], ['Community Engagement', 104578], ['Rec Programs', 100555], ['Other - Recreation', 153149]]],
    ['General government', '#eb6263', [['Mayor & Council', 224695], ['Professional Fees', 153769], ['Insurance', 140699], ['Other - General', 381310], ['Other - Finance', 254455]]],
    // The Town's 36% of the surplus (Schedule 5).
    ['Community Growth and other reserves', '#6b7078', [['Community Growth and other reserves', 693449]]],
  ];
  // Not paid for by property tax: these have their own funding, and the surplus isn't spending.
  const NOT_TAX = new Set([...EXPENSES.slice(0, BYPASS.length).map((g) => g[0]), 'Community Growth and other reserves']);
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
