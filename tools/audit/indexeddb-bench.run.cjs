const http = require('http'); const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;
const server = http.createServer((req, res) => {
  const f = path.join(dir, path.basename(req.url.split('?')[0]) || 'new.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const port = server.address().port; const out = {};
  for (const round of [1, 2, 3]) for (const v of ['old', 'new']) {
    const userDataDir = fs.mkdtempSync(path.join(dir, `profile-${v}-`));
    const ctx = await chromium.launchPersistentContext(userDataDir, { headless: true });
    const page = await ctx.newPage(); await page.goto(`http://127.0.0.1:${port}/${v}.html`);
    const r = await page.evaluate(() => window.bench());
    (out[v] ||= []).push(r); await ctx.close(); fs.rmSync(userDataDir, { recursive: true, force: true });
  }
  console.log(JSON.stringify(out, null, 1)); server.close();
});
