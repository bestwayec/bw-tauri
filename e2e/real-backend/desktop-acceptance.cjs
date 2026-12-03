// Real-backend acceptance of the BESTWAY desktop client.
//
// Runs the desktop frontend (Vite dev server, VITE_API_URL pointing at a LOCAL Django) against the real
// bestwayec/bestway Django backend on PostgreSQL with synthetic accounts (manage.py seed_local_dev …).
// Persistence is verified directly in PostgreSQL. Nothing here talks to production.
//
//   APP_URL=http://127.0.0.1:1441 API_URL=http://127.0.0.1:8011/v1 \
//   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/bestway_acceptance_local \
//   NODE_PATH=$(npm root -g) node e2e/real-backend/desktop-acceptance.cjs [report.json] [section,section…]
//
// Not part of `npm run test:e2e` (that suite uses the repository mock backend).
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = process.env.APP_URL || 'http://127.0.0.1:1441';
const API = process.env.API_URL || 'http://127.0.0.1:8011/v1';
const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/bestway_acceptance_local';
const PW = 'LocalDev-2026!';
const REPORT = process.argv[2] || 'real-backend-acceptance.json';
const ONLY = (process.argv[3] || '').split(',').filter(Boolean);
const SHOTS = path.join(path.dirname(path.resolve(REPORT)), 'real-backend-screens');
fs.mkdirSync(SHOTS, { recursive: true });
const STAMP = Date.now().toString(36);

const results = [];
function check(section, name, ok, evidence) {
  results.push({ section, name, ok: Boolean(ok), evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${section}] ${name}${evidence === undefined ? '' : ' :: ' + JSON.stringify(evidence).slice(0, 300)}`);
}

if (!/(localhost|127\.0\.0\.1)/.test(new URL(DB).hostname)) throw new Error('Loopback database only');
function db(sql, params = []) {
  let q = sql;
  params.forEach((v, i) => { q = q.split(`$${i + 1}`).join(`'${String(v).replace(/'/g, "''")}'`); });
  const out = execFileSync('psql', [DB.replace(/\?.*$/, ''), '-At', '-F', '\t', '-c', q], { encoding: 'utf8' }).trim();
  return out ? out.split('\n').map((l) => l.split('\t')) : [];
}

async function back(token, method, p, body) {
  const res = await fetch(API + p, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, data: json?.data ?? json, error: json?.error };
}
async function backendLogin(phone) {
  const r = await back(null, 'POST', '/auth/login', { phone, password: PW });
  if (!r.data?.accessToken) throw new Error(`backend login failed for ${phone}: ${r.status}`);
  return { token: r.data.accessToken, user: r.data.user };
}

const browser = { b: null, lastPage: null, lastContext: null };
const openContexts = new Set();
const tempDirs = new Set();
let sectionDiag = { consoleErrors: [], pageErrors: [], failedResponses: [] };

function attachDiagnostics(page) {
  page.on('pageerror', (err) => sectionDiag.pageErrors.push(String(err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') sectionDiag.consoleErrors.push(msg.text().slice(0, 300));
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('/auth/me')) {
      sectionDiag.failedResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
    }
  });
}

async function closeContext(context, tracePath = null) {
  if (!context) return;
  openContexts.delete(context);
  try {
    if (tracePath) await context.tracing.stop({ path: tracePath });
    else await context.tracing.stop();
  } catch { /* tracing not active or context already closed */ }
  await context.close().catch(() => undefined);
}

async function cleanupAll() {
  for (const ctxItem of [...openContexts]) {
    await closeContext(ctxItem);
  }
  if (browser.b) {
    await browser.b.close().catch(() => undefined);
    browser.b = null;
  }
  for (const d of [...tempDirs]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
    tempDirs.delete(d);
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    void cleanupAll().finally(() => process.exit(130));
  });
}

async function launch(dir) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  if (process.env.TLS_SPKI_PIN) args.push(`--ignore-certificate-errors-spki-list=${process.env.TLS_SPKI_PIN}`);
  const opts = { viewport: { width: 1366, height: 860 }, permissions: ['microphone'], args };
  let context;
  if (dir) {
    tempDirs.add(dir);
    context = await chromium.launchPersistentContext(dir, { ...opts, executablePath });
  } else {
    browser.b ??= await chromium.launch({ args: opts.args, executablePath });
    context = await browser.b.newContext({ viewport: opts.viewport, permissions: opts.permissions });
  }
  openContexts.add(context);
  browser.lastContext = context;
  await context.tracing.start({ screenshots: true, snapshots: true }).catch(() => undefined);
  context.setDefaultTimeout(30_000);
  context.on('page', (pg) => { browser.lastPage = pg; attachDiagnostics(pg); });
  for (const pg of context.pages()) { browser.lastPage = pg; attachDiagnostics(pg); }
  return context;
}
async function signIn(page, phone) {
  await page.goto(APP + '/');
  await page.getByRole('button', { name: 'Sign in manually' }).click();
  await page.getByRole('textbox', { name: 'Phone number' }).fill(phone);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await waitSession(page);
}
async function waitSession(page, want = 'ready') {
  const ok = await page.evaluate(async (want) => {
    const getStore = async () => {
      for (let w = 0; w < 40; w++) {
        if (window.__BW_ACCEPTANCE__?.useSessionStore) return window.__BW_ACCEPTANCE__.useSessionStore;
        try {
          const mod = await import('/src/lib/session-store.ts');
          if (mod?.useSessionStore) return mod.useSessionStore;
        } catch { /* production build waits for bridge */ }
        await new Promise((r) => setTimeout(r, 100));
      }
      return null;
    };
    const useSessionStore = await getStore();
    if (!useSessionStore) return false;
    for (let i = 0; i < 160; i++) {
      const s = useSessionStore.getState();
      if (s.status === want && (want !== 'ready' || s.accessToken)) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }, want);
  if (!ok) throw new Error(`session did not become ${want} (url=${page.url()})`);
}
/** Runs `src` with the desktop's own API client (`api`) and session store inside the app page. */
async function desktop(page, src, arg) {
  return withTimeout(60_000, 'desktop client call', page.evaluate(async ({ src, arg }) => {
    const getBridge = async () => {
      for (let w = 0; w < 40; w++) {
        if (window.__BW_ACCEPTANCE__) return window.__BW_ACCEPTANCE__;
        try {
          const [api, sessionMod, mocks, media, assignments] = await Promise.all([
            import('/src/lib/api.ts'),
            import('/src/lib/session-store.ts'),
            import('/src/lib/mocks.ts'),
            import('/src/lib/media.ts'),
            import('/src/lib/assignments.ts'),
          ]);
          return { api, useSessionStore: sessionMod.useSessionStore, mocks, media, assignments };
        } catch { /* production build waits for bridge */ }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('Acceptance bridge unavailable (build with VITE_E2E_ACCEPTANCE_BRIDGE=1 or run Vite dev)');
    };
    const bridge = await getBridge();
    try {
      return await (new Function('api', 'session', 'arg', 'bridge', `return (async () => { ${src} })()`))(
        bridge.api,
        bridge.useSessionStore,
        arg,
        bridge,
      );
    } catch (e) {
      return { thrown: e?.code || e?.message || String(e), status: e?.status };
    }
  }, { src, arg }));
}
function withTimeout(ms, what, promise) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms))]);
}
const step = (s) => console.log('  ..', s);
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);
const startCard = (page, title) => page.locator(`xpath=//*[contains(normalize-space(text()),${JSON.stringify(title)})]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']`).first();
async function waitSaved(page, timeout = 20000) {
  await page.getByText('Saved', { exact: true }).first().waitFor({ timeout });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The camera integrity check appears after the camera probe; continue without it when it shows. */
async function skipCamera(page, timeout = 10000) {
  const button = page.getByRole('button', { name: 'Continue without camera' });
  if (await button.waitFor({ timeout }).then(() => true, () => false)) await button.click();
}

/** A short 16 kHz mono PCM WAV (synthetic tone) — NOT a physical microphone recording. */
function synthWav(seconds) {
  const rate = 16000, n = rate * seconds, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / rate) * (0.6 + 0.4 * Math.sin(i / rate))), 44 + i * 2);
  return buf.toString('base64');
}

const STUDENT2 = '+998900000011'; // Multilevel active (seed_local_dev)
let phoneSeq = 0;

/** A new synthetic student (real registration), placed in the teacher's acceptance group. */
async function freshStudent(program, label) {
  phoneSeq += 1;
  const phone = '+99893' + String(Date.now()).slice(-5) + String(phoneSeq % 100).padStart(2, '0');
  const reg = await back(null, 'POST', '/auth/register', { name: `Acceptance ${label} ${STAMP}`, phone, password: PW, role: 'student' });
  if (reg.status !== 201) throw new Error('registration failed ' + reg.status);
  db('update "StudentProfile" set "activeProgram"=$1 where "userId"=$2', [program, reg.data.user.id]);
  if (ctx.groupId) {
    const t = await backendLogin(TEACHER);
    await back(t.token, 'POST', `/groups/${ctx.groupId}/students`, { studentId: reg.data.user.id });
  }
  return { phone, id: reg.data.user.id };
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trimEnd() === b.trimEnd();
const TEACHER = '+998900000003';
const ctx = {}; // values shared between sections

const sections = {
  async registration() {
    const phone = '+99890' + String(Date.now()).slice(-7);
    const reg = await back(null, 'POST', '/auth/register', { name: `Acceptance Student ${STAMP}`, phone, password: PW, role: 'student' });
    check('registration', 'backend registers a student (POST /auth/register)', reg.status === 201 && reg.data?.user?.id, { status: reg.status });
    ctx.newStudent = { phone, id: reg.data?.user?.id };
    const profile = db('select "activeProgram", array_to_string("availablePrograms", \',\') from "StudentProfile" where "userId"=$1', [ctx.newStudent.id]);
    check('registration', 'StudentProfile row persisted', profile.length === 1, profile[0]);
    const c = await launch(); const page = await c.newPage();
    await signIn(page, phone);
    const s = await desktop(page, 'const s = session.getState(); return { id: s.profile?.id, name: s.profile?.name, role: s.profile?.role };');
    check('registration', 'desktop signs in with the new account', s.id === ctx.newStudent.id && s.role === 'student', s);
    await shot(page, 'registration-dashboard');
    await c.close();
  },

  async groups() {
    const c = await launch(); const page = await c.newPage();
    await signIn(page, TEACHER);
    const name = `Acceptance Group ${STAMP}`;
    const g = await desktop(page, `return await api.post('/v1/groups', { name: arg, schedule: [{ day: 'mon', startTime: '09:00', endTime: '11:00' }] });`, name);
    check('groups', 'teacher creates a group through the desktop client', typeof g?.id === 'string', { id: g?.id, thrown: g?.thrown });
    ctx.groupId = g?.id;
    const assigned = await desktop(page, `return await api.post('/v1/groups/' + arg + '/assignments', { title: 'Acceptance writing task', exam_id: 'multilevel-writing-speaking-01', deadline: new Date(Date.now() + 86400000).toISOString() });`, g?.id);
    check('groups', 'teacher assigns the Multilevel Writing & Speaking exam to the group', typeof assigned?.id === 'string', { id: assigned?.id, thrown: assigned?.thrown });
    const add = await desktop(page, `return await api.post('/v1/groups/' + arg.g + '/students', { studentId: arg.s });`, { g: g?.id, s: ctx.newStudent?.id });
    const member = db('select count(*) from "StudentProfile" where "userId"=$1 and "groupId"=$2', [ctx.newStudent?.id, g?.id]).flat()[0];
    check('groups', 'teacher adds the registered student (desktop client) and PostgreSQL stores the membership', !add?.thrown && member === '1', { add: add?.thrown ?? 'ok', member });
    await c.close();
    // Student sees the group.
    const sc = await launch(); const sp = await sc.newPage();
    await signIn(sp, ctx.newStudent.phone);
    const mine = await desktop(sp, `const l = await api.get('/v1/groups'); return l.map(x => x.id);`);
    check('groups', 'student sees the group it belongs to (GET /v1/groups)', Array.isArray(mine) && mine.includes(ctx.groupId), mine);
    // Join by invite code: the teacher creates a cohort (website feature), the student joins in the desktop widget.
    const t = await backendLogin(TEACHER);
    const cohort = await back(t.token, 'POST', '/teacher/cohorts', { name: `Acceptance Cohort ${STAMP}` });
    const code = cohort.data?.invite_code;
    check('groups', 'teacher cohort has an invite code', /^BW-/.test(code || ''), { status: cohort.status, code });
    await sp.goto(APP + '/');
    await waitSession(sp);
    const joined = await desktop(sp, `return await bridge.assignments.joinCohortByCode(arg);`, code);
    const rows = db('select count(*) from "CohortMembership" cm join "Cohort" c on c.id=cm.cohort_id where c.invite_code=$1 and cm.student_id=$2', [code, ctx.newStudent.id]).flat()[0];
    check('groups', 'student joins by invite code (desktop client) and membership is stored', !joined?.thrown && rows === '1', { joined, rows });
    await closeContext(sc);
  },

  async multilevelWriting() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-acc-'));
    ctx.mlStudent = await freshStudent('MULTILEVEL', 'Multilevel');
    // Exam assignments snapshot the group's students when created: assign after the student joined.
    const t = await backendLogin(TEACHER);
    const assigned = await back(t.token, 'POST', `/groups/${ctx.groupId}/assignments`, { title: 'Acceptance writing task ' + STAMP,
      exam_id: 'multilevel-writing-speaking-01', deadline: new Date(Date.now() + 86400000).toISOString() });
    ctx.examAssignment = assigned.data?.id;
    check('multilevelWriting', 'teacher assigns the exam to the group (student already a member)', Boolean(ctx.examAssignment), { status: assigned.status });
    let c = await launch(dir); let page = c.pages()[0] ?? await c.newPage();
    await signIn(page, ctx.mlStudent.phone);
    // The teacher assigned this exam to the group: start it from the dashboard assignment, as a student would.
    await page.getByRole('button', { name: /^Dashboard/ }).first().click();
    await page.locator('li', { hasText: 'Acceptance writing task ' + STAMP }).getByRole('button', { name: /Imtihonni boshlash/ }).click();
    await page.getByRole('button', { name: /Writing Only/ }).click();
    await skipCamera(page);
    const editor = page.getByRole('textbox', { name: /Answer for question/ }).first();
    await editor.waitFor();
    const first = `Acceptance ${STAMP}: Cities should invest in public transport because it reduces traffic. `;
    await editor.pressSequentially(first, { delay: 5 });
    await waitSaved(page);
    const attempt = db('select id from "MockAttempt" where "studentId"=(select id from "User" where phone=$1) and status=\'in_progress\' order by "startedAt" desc limit 1', [ctx.mlStudent.phone]).flat()[0];
    ctx.mlAttempt = attempt;
    const saved1 = db('select response from "MockAnswer" where "attemptId"=$1 and response like $2', [attempt, `Acceptance ${STAMP}%`]).flat()[0];
    check('multilevelWriting', 'writing autosave reaches PostgreSQL', same(saved1, first), { attempt, len: saved1?.length });
    await shot(page, 'ml-writing-saved');
    // Network loss while typing.
    await c.route(API.replace(/\/v1$/, '') + '/**', (r) => r.abort('internetdisconnected'));
    const second = 'Offline sentence typed while the network was down. ';
    await editor.pressSequentially(second, { delay: 5 });
    await sleep(2500);
    const indicator = await page.locator('text=/Offline|Not saved|Saving|Retry/i').first().innerText().catch(() => '');
    await shot(page, 'ml-writing-offline');
    const stillOld = db('select response from "MockAnswer" where "attemptId"=$1 and response like $2', [attempt, `Acceptance ${STAMP}%`]).flat()[0];
    check('multilevelWriting', 'offline edit is not reported as saved; server still holds the old text', !/^Saved$/.test(indicator) && same(stillOld, first), { indicator });
    // Simulated crash: close the browser process while offline, restart with the network back.
    await c.close();
    step('restarting browser');
    c = await launch(dir); page = c.pages()[0] ?? await c.newPage();
    await page.goto(APP + '/');
    await waitSession(page);
    step('session restored');
    const resume = page.getByRole('button', { name: /Resume|Davom/i }).first();
    await resume.waitFor({ timeout: 20000 });
    await shot(page, 'ml-resume-offer');
    await resume.click();
    step('resumed');
    await shot(page, 'ml-after-resume');
    const writing = page.getByRole('button', { name: /Writing/ }).first();
    if (await writing.isVisible().catch(() => false)) await writing.click().catch(() => undefined);
    await skipCamera(page);
    const editor2 = page.getByRole('textbox', { name: /Answer for question/ }).first();
    await editor2.waitFor({ timeout: 20000 });
    const restored = await editor2.inputValue();
    check('multilevelWriting', 'after restart the offline text is restored in the editor', same(restored, first + second), { len: restored.length, expected: (first + second).length });
    await waitSaved(page, 30000).catch(() => undefined);
    await sleep(1500);
    const final = db('select response from "MockAnswer" where "attemptId"=$1 and response like $2', [attempt, `Acceptance ${STAMP}%`]).flat()[0];
    check('multilevelWriting', 'after reconnect the server holds the full text (no answer loss)', same(final, first + second), { len: final?.length });
    await shot(page, 'ml-writing-restored');
    // Submit.
    await page.getByRole('button', { name: /Review & Submit/ }).click();
    await shot(page, 'ml-submit-confirm');
    await page.getByRole('dialog').getByRole('button', { name: /Submit|Topshirish/ }).last().click();
    await sleep(4000);
    await shot(page, 'ml-after-submit');
    const st = db('select status, coalesce("submittedSections"::text,\'\'), coalesce("mediaState"::text,\'\') from "MockAttempt" where id=$1', [attempt])[0];
    check('multilevelWriting', 'submission is recorded on the server', st && (st[0] !== 'in_progress' || /writing/.test(st[1])), st?.slice(0, 2));
    check('multilevelWriting', 'the attempt is linked to the classroom assignment', Boolean(st?.[2]?.includes(ctx.examAssignment || '#none#')), { assignment: ctx.examAssignment });
    await c.close();
  },

  async speaking() {
    const c = await launch(); const page = await c.newPage();
    await signIn(page, ctx.mlStudent?.phone || STUDENT2);
    const started = await desktop(page, `
      const m = bridge.mocks;
      const start = await m.startMockExam('multilevel-writing-speaking-01', { mode: 'practice', section: 'speaking' });
      const q = start.exam.sections.flatMap(s => s.groups ?? []).flatMap(g => g.questions ?? [])[0];
      const win = await api.post('/mock/attempts/' + start.attemptId + '/speaking/' + q.id + '/start', {});
      return { id: start.attemptId, qid: q.id, waitMs: Date.parse(win.expiresAt) - Date.parse(win.serverTime), minMs: win.minDurationMs, maxMs: win.maxDurationMs };
    `);
    check('speaking', 'the server opens a timed speaking response window', started?.waitMs > 0, started);
    // The server accepts a take only after the full response window (FULL_RESPONSE_WINDOW_V1).
    await sleep(Math.max(0, started.waitMs) + 800);
    const tooShort = await desktop(page, `
      const m = bridge.mocks;
      const bytes = Uint8Array.from(atob(arg.wav), ch => ch.charCodeAt(0));
      try { await m.uploadMockSpeaking(arg.id, arg.qid, new Blob([bytes], { type: 'audio/wav' }), 'speaking.wav'); return 'accepted'; }
      catch (e) { return e.code || e.message; }
    `, { id: started.id, qid: started.qid, wav: synthWav(5) });
    check('speaking', 'a take shorter than the response window is rejected by the server', tooShort !== 'accepted', { result: tooShort });
    const out = await desktop(page, `
      const m = bridge.mocks;
      const bytes = Uint8Array.from(atob(arg.wav), ch => ch.charCodeAt(0));
      try { return { receipt: await m.uploadMockSpeaking(arg.id, arg.qid, new Blob([bytes], { type: 'audio/wav' }), 'speaking.wav') }; }
      catch (e) { return { uploadError: e.code || e.message, status: e.status }; }
    `, { id: started.id, qid: started.qid, wav: synthWav(30) });
    const row = db('select coalesce("audioKey",\'\') from "MockAnswer" where "attemptId"=$1 and "questionId"=$2', [started.id, started.qid]).flat()[0];
    const file = row ? fs.existsSync(path.join(process.env.STORAGE_DIR || '/home/user/bwstorage', row)) : false;
    check('speaking', 'a 30 s take uploads through the desktop client and the server confirms it (synthetic WAV, not a physical microphone)', out?.receipt?.saved === true, out);
    check('speaking', 'the server stores the audio key and the file exists in storage', Boolean(row) && file, { audioKey: row, file });
    ctx.speakAttempt = started.id;
    await closeContext(c);
  },

  async ielts() {
    const c = await launch(); const page = await c.newPage();
    await signIn(page, ctx.newStudent?.phone || STUDENT2);
    await page.getByRole('button', { name: /^Exams/ }).first().click();
    const sw = page.getByRole('button', { name: /Switch to IELTS/ });
    if (await sw.isVisible().catch(() => false)) await sw.click();
    await startCard(page, 'IELTS Academic Mock Test 1').waitFor({ timeout: 20000 });
    await startCard(page, 'IELTS Academic Mock Test 1').click();
    await shot(page, 'ielts-section-picker');
    await page.getByRole('button', { name: /Reading Only/ }).click();
    await skipCamera(page);
    await page.locator('.exam-input, input[type=radio], input[type=text], textarea').first().waitFor({ timeout: 20000 });
    await shot(page, 'ielts-reading-runner');

    // Annotation Engine 2.0 real-interaction check on IELTS Reading passage:
    // find a repeated word (>=2 occurrences), select ONLY the second occurrence,
    // highlight Yellow, and verify mark count === 1 (never highlights other occurrences).
    const repeated = await page.evaluate(() => {
      const root = document.querySelector('.exam-passage[data-annotatable-root="true"]');
      if (!root) return null;
      const leaves = Array.from(root.querySelectorAll('[data-anno-off]'));
      const full = leaves.map((l) => l.textContent || '').join(' ');
      const freq = new Map();
      for (const m of full.matchAll(/\b([A-Za-z]{4,})\b/g)) {
        const w = m[1];
        freq.set(w, (freq.get(w) || 0) + 1);
      }
      const word = [...freq.entries()].find(([, n]) => n >= 2)?.[0];
      if (!word) return null;
      let seen = 0;
      for (const leaf of leaves) {
        const txt = leaf.textContent || '';
        const re = new RegExp(`\\b${word}\\b`, 'g');
        let m;
        while ((m = re.exec(txt))) {
          seen++;
          if (seen === 2 && leaf.firstChild) {
            const range = document.createRange();
            range.setStart(leaf.firstChild, m.index);
            range.setEnd(leaf.firstChild, m.index + word.length);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
            return { word, occurrences: freq.get(word) };
          }
        }
      }
      return null;
    });
    if (repeated) {
      const toolbar = page.locator('.exam-passage [role="toolbar"][aria-label="Text tools"]');
      const toolbarVisible = await toolbar.waitFor({ timeout: 5000 }).then(() => true, () => false);
      check('ielts', 'annotation toolbar opens for exact passage text selection', toolbarVisible, repeated);
      if (toolbarVisible) {
        await toolbar.getByRole('button', { name: 'Highlight Yellow' }).click();
        await sleep(200);
        const marks = await page.locator('.exam-passage mark.exam-mark-yellow').allTextContents();
        check('ielts', 'highlighting one repeated word marks only that occurrence (not all occurrences)', marks.length === 1 && marks[0] === repeated.word, {
          word: repeated.word,
          totalOccurrences: repeated.occurrences,
          markedCount: marks.length,
        });
        // Undo & Redo via keyboard
        await page.keyboard.press('Control+z');
        await sleep(150);
        const afterUndo = await page.locator('.exam-passage mark.exam-mark-yellow').count();
        await page.keyboard.press('Control+y');
        await sleep(150);
        const afterRedo = await page.locator('.exam-passage mark.exam-mark-yellow').count();
        check('ielts', 'annotation undo (Ctrl+Z) and redo (Ctrl+Y) work deterministically', afterUndo === 0 && afterRedo === 1, { afterUndo, afterRedo });
      }
    }

    // Passage 1 serves sentence-completion gaps (server practice scope); answer them in the runner.
    let answered = 0;
    const inputs = page.locator('input.exam-input');
    for (let i = 0; i < Math.min(await inputs.count(), 6); i++) { await inputs.nth(i).fill(['shelter', 'shaft', 'water', 'stone', 'temples', 'rule'][i]); answered++; }
    await shot(page, 'ielts-reading-answered');
    await waitSaved(page, 30000).catch(() => undefined);
    await sleep(1500);
    const attempt = db('select id from "MockAttempt" where "studentId"=(select id from "User" where phone=$1) and status=\'in_progress\' order by "startedAt" desc limit 1', [ctx.newStudent?.phone || STUDENT2]).flat()[0];
    const stored = db('select count(*) from "MockAnswer" where "attemptId"=$1 and response<>\'\'', [attempt]).flat()[0];
    check('ielts', 'IELTS reading answers (radio + text) persist', Number(stored) > 0, { attempt, answered, stored });
    await page.getByRole('button', { name: /Review & Submit/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Submit|Topshirish/ }).last().click();
    await sleep(5000);
    await shot(page, 'ielts-result');
    const res = db('select status, coalesce("rawScores"::text,\'\'), coalesce("overallBand"::text,\'\'), coalesce("submittedSections"::text,\'\') from "MockAttempt" where id=$1', [attempt])[0];
    check('ielts', 'IELTS reading is scored by the server after submission', res && (res[0] !== 'in_progress' || /reading/.test(res[3])) && /reading/i.test(res[1]), res);
    ctx.ieltsAttempt = attempt;
    // Listening audio through the authenticated media path.
    const audio = await desktop(page, `
      const m = bridge.mocks;
      const media = bridge.media;
      const start = await m.startMockExam('ielts-academic-mock-01', { mode: 'practice', section: 'listening' });
      const id = start.attemptId ?? start.attempt?.id;
      const g = start.exam.sections.flatMap(s => s.groups ?? []).find(g => g.audioUrl);
      if (!g) return { noAudioGroup: true };
      await api.post('/mock/attempts/' + id + '/listening/' + g.id + '/prepare', {}).catch(e => e.code);
      const url = m.mockGroupAudioUrl(g, id, false);
      const blob = await media.fetchAuthenticatedMedia(url);
      return { id, group: g.id, type: blob.type, size: blob.size };
    `);
    check('ielts', 'listening audio streams through the authenticated media client', audio?.size > 1000 && /audio|octet/.test(audio?.type || ''), audio);
    await closeContext(c);
  },

  async timeout() {
    const student = await freshStudent('MULTILEVEL', 'Timeout');
    const c = await launch(); const page = await c.newPage();
    await signIn(page, student.phone);
    await page.getByRole('button', { name: /^Exams/ }).first().click();
    await page.locator(`xpath=//*[contains(normalize-space(text()),'Multi-Level CEFR CBT Mock 1')]/ancestor::*[.//button[contains(normalize-space(),'Timed')]][1]//button[contains(normalize-space(),'Timed')]`).first().click();
    await page.getByRole('button', { name: /Reading Only/ }).click();
    await skipCamera(page);
    await page.locator('input.exam-input, .exam-opt, input[type=radio]').first().waitFor({ timeout: 20000 }).catch(() => undefined);
    const attempt = db('select id, coalesce("deadlineAt"::text,\'\') from "MockAttempt" where "studentId"=$1 and status=\'in_progress\' order by "startedAt" desc limit 1', [student.id])[0] ?? [];
    check('timeout', 'a timed reading attempt starts in the desktop with a server deadline', Boolean(attempt[0] && attempt[1]), { attempt: attempt[0], deadline: attempt[1] });
    const first = page.locator('input.exam-input').first();
    if (await first.isVisible().catch(() => false)) { await first.fill('answer before timeout'); await waitSaved(page).catch(() => undefined); }
    // Shorten the server deadline, reload: the client must take the server deadline and auto-submit at zero.
    db('update "MockAttempt" set "deadlineAt"=now()+interval \'25 seconds\', "overallDeadlineAt"=now()+interval \'25 seconds\', "sectionDeadlines"=null where id=$1', [attempt[0]]);
    await page.goto(APP + '/'); await waitSession(page);
    const resume = page.getByRole('button', { name: /Resume|Davom/i }).first();
    await resume.waitFor({ timeout: 20000 }); await resume.click();
    await skipCamera(page);
    await sleep(3000);
    await shot(page, 'timeout-runner');
    let status = 'in_progress';
    for (let i = 0; i < 40 && status === 'in_progress'; i++) { await sleep(2000); status = db('select status from "MockAttempt" where id=$1', [attempt[0]]).flat()[0]; }
    await shot(page, 'timeout-after');
    const kept = db('select count(*) from "MockAnswer" where "attemptId"=$1 and response=\'answer before timeout\'', [attempt[0]]).flat()[0];
    check('timeout', 'at the server deadline the attempt is submitted automatically', status !== 'in_progress', { status });
    check('timeout', 'the answer given before the timeout is kept', kept === '1', { kept });
    await c.close();
  },

  async history() {
    const c = await launch(); const page = await c.newPage();
    await signIn(page, ctx.mlStudent?.phone || STUDENT2);
    const mine = await desktop(page, `const r = await api.get('/mock/attempts/mine'); const l = Array.isArray(r) ? r : (r.items ?? r.attempts ?? []); return l.map(a => ({ id: a.id, status: a.status }));`);
    const ids = Array.isArray(mine) ? mine.map((a) => a.id) : [];
    check('history', 'exam history lists the attempts from this run', ids.includes(ctx.mlAttempt), { count: ids.length, has: ids.includes(ctx.mlAttempt) });
    await page.getByRole('button', { name: /^History/ }).first().click();
    await sleep(2500);
    await shot(page, 'history');
    await c.close();
  },

  async grading() {
    const t = await backendLogin(TEACHER);
    const c = await launch(); const page = await c.newPage();
    await signIn(page, TEACHER);
    const list = await desktop(page, `const r = await api.get('/v1/teacher/submissions', { limit: 50 }); return (r.items ?? r).map(x => ({ id: x.id, q: x.questionId, attempt: x.attemptId, type: x.subType, raw: x.rawScore, max: x.maxScore }));`);
    const item = Array.isArray(list) ? list.find((x) => x.attempt === ctx.mlAttempt) ?? list.find((x) => x.id === ctx.mlAttempt) : null;
    check('grading', 'teacher grading queue lists the submitted writing', Boolean(item), { found: Boolean(item), total: Array.isArray(list) ? list.length : list });
    if (item) {
      const body = item.raw ? { questionId: item.q, score: Math.min(4, item.max ?? 4), feedback: 'Acceptance feedback' } : { questionId: item.q, score: 6.5, criteriaScores: { c1: 6, c2: 7, c3: 6, c4: 7 }, feedback: 'Acceptance feedback' };
      const graded = await desktop(page, `return await api.post('/v1/teacher/submissions/' + encodeURIComponent(arg.id) + '/grade', arg.body);`, { id: item.id, body });
      const row = db('select "isGraded", coalesce(score::text,\'\'), coalesce(feedback,\'\'), coalesce("gradedById",\'\') from "MockAnswer" where "attemptId"=$1 and "questionId"=$2', [item.attempt ?? ctx.mlAttempt, item.q])[0];
      check('grading', 'final teacher grade is stored with the grader', row && row[0] === 't' && row[3] === t.user.id, { graded: graded?.thrown ?? 'ok', row });
    }
    await c.close();
    // Cross-group authorization: a second teacher with no shared group.
    const phone = '+99891' + String(Date.now()).slice(-7);
    execFileSync(process.env.DJANGO_PYTHON || '/home/user/bwvenv/bin/python', ['-c', `
import django,os,uuid; django.setup()
from django.db import connection
from common.auth.passwords import hash_password
with connection.cursor() as c:
    c.execute('INSERT INTO "User" ("id","name","phone","passwordHash","role","isActive","createdAt","updatedAt") VALUES (%s,%s,%s,%s,%s,true,NOW(),NOW())', [str(uuid.uuid4()), 'Acceptance Other Teacher', '${phone}', hash_password('${PW}'), 'teacher'])
`], { cwd: process.env.DJANGO_DIR || '/home/user/bestwayec/bestway/backend-django', env: process.env });
    const other = await backendLogin(phone);
    const g = await back(other.token, 'GET', `/groups/${ctx.groupId}`);
    check('grading', 'another teacher cannot open a group it does not manage', [403, 404].includes(g.status), { status: g.status, code: g.error?.code });
    const q = await back(other.token, 'GET', '/teacher/submissions?limit=50');
    const leaks = (q.data?.items ?? q.data ?? []).filter?.((x) => x.attemptId === ctx.mlAttempt) ?? [];
    check('grading', "another teacher's queue does not show this student's submission", q.status === 200 && leaks.length === 0, { status: q.status, leaks: leaks.length });
    if (item) {
      const steal = await back(other.token, 'POST', `/teacher/submissions/${encodeURIComponent(item.id)}/grade`, { questionId: item.q, score: 1, feedback: 'x' });
      check('grading', 'another teacher cannot grade it', [403, 404].includes(steal.status), { status: steal.status, code: steal.error?.code });
    }
  },

  async vocabulary() {
    const c = await launch(); const page = await c.newPage();
    await signIn(page, TEACHER);
    const made = await desktop(page, `
      const set = await api.post('/v1/vocabulary/sets', { title: 'Acceptance words ' + arg.stamp, description: '', level: 'B1', isPublic: false,
        words: [{ english: 'harvest', uzbek: 'hosil' }, { english: 'journey', uzbek: 'sayohat' }, { english: 'brave', uzbek: 'jasur' }] });
      const a = await api.post('/v1/groups/' + arg.group + '/assignments', { title: 'Acceptance vocab ' + arg.stamp, vocabulary_set_id: set.id,
        deadline: new Date(Date.now() + 86400000).toISOString(), min_pass_percent: 60 });
      return { set: set.id, assignment: a.id };
    `, { stamp: STAMP, group: ctx.groupId });
    check('vocabulary', 'Vocabulary Studio: teacher creates a set and assigns it to the group', made?.set && made?.assignment, made);
    await c.close();
    const sc = await launch(); const sp = await sc.newPage();
    await signIn(sp, ctx.newStudent.phone);
    const mine = await desktop(sp, `return (await bridge.assignments.fetchMyAssignments()).map(a => ({ id: a.id, set: a.vocabulary_set_id }));`);
    const has = Array.isArray(mine) && mine.some((a) => a.id === made?.assignment);
    check('vocabulary', 'student receives the vocabulary assignment', has, { count: mine?.length });
    const cards = await desktop(sp, `const w = await api.get('/v1/student/assignments/' + arg + '/vocabulary/words'); const f = await api.get('/v1/student/assignments/' + arg + '/vocabulary/flashcards'); return { words: Array.isArray(w) ? w.length : -1, progress: typeof f?.serverRevision };`, made?.assignment);
    check('vocabulary', 'student loads the assigned words and flashcard progress', cards?.words === 3 && cards?.progress === 'number', cards);
    await sp.getByRole('button', { name: /^Vocabulary/ }).first().click(); await sleep(2500); await shot(sp, 'vocabulary-student');
    await closeContext(sc);
  },

  async livePin() {
    const liveStudent = await freshStudent('MULTILEVEL', 'LivePin');
    const tc = await launch(); const tp = await tc.newPage();
    await signIn(tp, TEACHER);
    await tp.getByRole('button', { name: /Live Proctoring/ }).first().click();
    await tp.getByLabel('Room exam track').selectOption('MULTILEVEL');
    await tp.getByLabel('Live room exam', { exact: true }).selectOption('multilevel-writing-speaking-01');
    await tp.getByRole('button', { name: /New 6-Digit PIN Room/ }).click();
    await sleep(2500);
    await shot(tp, 'live-teacher-room');
    const room = db('select pin, id from "LiveExamSession" order by created_at desc limit 1')[0] ?? [];
    const pin = room[0];
    const shown = pin ? await tp.getByText(pin).first().isVisible().catch(() => false) : false;
    check('livePin', 'teacher opens a live room from the desktop with a server PIN', Boolean(pin) && shown, { pin, shown });
    const sc = await launch(); const sp = await sc.newPage();
    await signIn(sp, liveStudent.phone);
    await sp.getByRole('button', { name: /^Exams/ }).first().click();
    await sp.getByRole('button', { name: 'Multi-Level DTM' }).click().catch(() => undefined);
    await sp.getByPlaceholder('000000').fill(pin || '');
    await sp.getByRole('button', { name: /Join .*Room/ }).click();
    await sleep(4000);
    await shot(sp, 'live-student-joined');
    const part = pin ? db('select count(*) from "LiveExamParticipant" where session_id=$1', [room[1]]).flat()[0] : '0';
    check('livePin', 'student joins by PIN and the server records the participant', part === '1', { participants: part });
    await closeContext(sc); await closeContext(tc);
  },

  async accountSwitch() {
    const c = await launch(); const page = await c.newPage();
    page.on('dialog', (d) => d.accept()); // "Log out of Bestway Exam on this device?" 
    await signIn(page, ctx.mlStudent?.phone || STUDENT2);
    const a = await desktop(page, 'return session.getState().profile?.id;');
    await page.getByRole('button', { name: /^Settings/ }).first().click();
    await page.getByRole('button', { name: 'Log out' }).click();
    await waitSession(page, 'logged-out');
    await page.getByRole('button', { name: 'Sign in manually' }).click().catch(() => undefined);
    await page.getByRole('textbox', { name: 'Phone number' }).fill(ctx.newStudent.phone);
    await page.getByLabel('Password', { exact: true }).fill(PW);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await waitSession(page);
    const b = await desktop(page, `const s = session.getState(); const r = await api.get('/mock/attempts/mine'); const l = Array.isArray(r) ? r : (r.items ?? r.attempts ?? []);
      return { id: s.profile?.id, attempts: l.map(x => x.id) };`);
    check('accountSwitch', 'after logout and a different sign-in the session belongs to the new user', b.id === ctx.newStudent.id && b.id !== a, { before: a, after: b.id });
    check('accountSwitch', "the previous student's attempts are not visible", !b.attempts.includes(ctx.mlAttempt), { leaked: b.attempts.includes(ctx.mlAttempt) });
    const queue = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('queue') || k.startsWith('examui.')));
    check('accountSwitch', 'no stale exam queue is left in storage for the new user', queue.length === 0, queue);
    await closeContext(c);
  },

  async routes() {
    const t = await backendLogin(TEACHER), a = await backendLogin('+998900000002');
    // The desktop no longer calls these; record that the backend indeed has no such routes.
    for (const [who, tok, m, p] of [['teacher', t.token, 'GET', '/teacher/results'], ['admin', a.token, 'GET', '/admin/labs'], ['admin', a.token, 'POST', '/admin/broadcast'], ['student', null, 'POST', '/exam-desktop/heartbeat']]) {
      const r = await back(tok, m, p, m === 'POST' ? {} : undefined);
      check('routes', `${m} /v1${p} is not a backend route (${who})`, r.status === 404, { status: r.status });
    }
    // The replacements the desktop uses now.
    const results = await back(a.token, 'GET', '/mock/attempts?limit=5');
    check('routes', 'admin results come from GET /mock/attempts', results.status === 200 && Array.isArray(results.data), { status: results.status });
    const rooms = await back(a.token, 'GET', '/mock/live-rooms');
    check('routes', 'center overview rooms come from GET /mock/live-rooms', rooms.status === 200 && Array.isArray(rooms.data), { status: rooms.status });
    const tr = await back(t.token, 'GET', '/mock/attempts?limit=5');
    check('routes', 'a teacher gets GET /mock/attempts scoped to their assignments', tr.status === 200, { status: tr.status });
    const bc = await back(a.token, 'POST', '/notifications/broadcast', { audience: 'role', role: 'student', text: 'Acceptance broadcast ' + STAMP });
    check('routes', 'admin broadcast via POST /notifications/broadcast', bc.status === 200 || bc.status === 201, { status: bc.status });
    const sb = await back(t.token, 'POST', '/notifications/broadcast', { audience: 'all', text: 'teacher must not broadcast' });
    check('routes', 'a teacher cannot broadcast', sb.status === 403, { status: sb.status });
  },
};

function tailBackendLog() {
  const logPath = process.env.BACKEND_LOG;
  if (!logPath || !fs.existsSync(logPath)) return undefined;
  try {
    return fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).slice(-25);
  } catch {
    return undefined;
  }
}

(async () => {
  const order = ['registration', 'groups', 'multilevelWriting', 'speaking', 'ielts', 'timeout', 'history', 'grading', 'vocabulary', 'livePin', 'accountSwitch', 'routes'];
  try {
    for (const name of order) {
      if (ONLY.length && !ONLY.includes(name)) continue;
      sectionDiag = { consoleErrors: [], pageErrors: [], failedResponses: [] };
      try {
        await sections[name]();
      } catch (e) {
        if (browser.lastPage) await shot(browser.lastPage, `${name}-failure`);
        const tracePath = path.join(SHOTS, `${name}-trace.zip`);
        if (browser.lastContext && openContexts.has(browser.lastContext)) {
          await closeContext(browser.lastContext, tracePath);
        }
        check(name, 'section completed', false, {
          error: String(e?.message || e).split('\n')[0],
          url: browser.lastPage?.url?.(),
          consoleErrors: sectionDiag.consoleErrors.slice(-5),
          pageErrors: sectionDiag.pageErrors.slice(-5),
          failedResponses: sectionDiag.failedResponses.slice(-5),
          backendLogTail: tailBackendLog(),
          trace: fs.existsSync(tracePath) ? tracePath : undefined,
        });
      } finally {
        for (const ctxItem of [...openContexts]) {
          await closeContext(ctxItem);
        }
      }
    }
  } finally {
    await cleanupAll();
  }
  const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
  fs.writeFileSync(REPORT, JSON.stringify({ when: new Date().toISOString(), app: APP, api: API, summary, results }, null, 1));
  console.log('SUMMARY', JSON.stringify(summary));
  process.exitCode = summary.failed ? 1 : 0;
})();
