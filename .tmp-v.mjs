import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
const p = await b.newPage({ viewport: { width: 390, height: 780 } }); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const member = (i, first) => ({ id: `m${i}`, first_name: first, last_name: 'Example', email: `${first}@example.test`, job_title: 'Coordinator' });
const rows = [member(1, 'Jordan'), member(2, 'Alex')];
const orgs = [{ id: 'o1', name: 'Sample Membership Federation (demo)' }];
await p.route((u) => u.pathname.startsWith('/api/'), (r) => { const u = new URL(r.request().url()).pathname;
  let json = [];
  if (u === '/api/admin/members/paginated') json = { members: rows, data: rows, total: 2, pagination: { total: 2, totalPages: 1 } };
  else if (/organi[sz]ations?.*paginated/i.test(u)) json = { organizations: orgs, data: orgs, total: 1, pagination: { total: 1, totalPages: 1 } };
  else if (/OrganizationGroup|organisation-group/i.test(u)) json = [{ id: 'g1', name: 'Northern region' }];
  r.fulfill({ json }); });
for (const name of ['MembersList', 'OrganisationsList', 'OrganisationGroups']) {
  try {
    await p.goto(`http://localhost:5000/iconnect?p=${name}`, { timeout: 150000, waitUntil: "load" }); await p.evaluate(async () => { const d = document.createElement("div"); d.id = "fx"; document.body.replaceChildren(d); await import("/src/tmpfx/main.jsx"); });
    const open = p.locator('[data-testid="button-expand-member-sidebar"],[data-testid*="expand"][data-testid*="sidebar"]').first();
    await open.waitFor({ timeout: 60000 }); await p.waitForTimeout(2500);
    console.log(name, await p.evaluate(() => document.documentElement.scrollWidth));
    await p.screenshot({ path: `/tmp/${name}.png` });
    await open.click(); await p.screenshot({ path: `/tmp/${name}-f.png` });
    await p.getByTestId('button-show-results').click(); console.log('back', await open.isVisible());
  } catch (e) { console.log(name, e.message.slice(0, 300)); await p.screenshot({ path: `/tmp/${name}.png` }); }
}
console.log(errors.slice(0, 5)); await b.close();
