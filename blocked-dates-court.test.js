const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const admin = fs.readFileSync('admin.html', 'utf8');
const dataLayer = fs.readFileSync('supabase-config.js', 'utf8');

function functionSource(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `${signature} should exist`);
  // Skip the parameter list first: defaults and destructuring may hold braces.
  let index = source.indexOf('(', start);
  for (let parens = 0; index < source.length; index += 1) {
    if (source[index] === '(') parens += 1;
    else if (source[index] === ')' && (parens -= 1) === 0) break;
  }
  let depth = 0;
  for (index = source.indexOf('{', index); index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}' && (depth -= 1) === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Could not extract ${signature}`);
}

const COURTS = [{ id: 'court-a', name: 'Court 1' }, { id: 'court-b', name: 'Court 2' }];

async function submitClosure(courtId) {
  const calls = [];
  const toasts = [];
  const fields = {
    newBlk: { value: '2026-12-24' },
    newBlkEnd: { value: '2026-12-25' },
    newBlkCourt: { value: courtId, selectedOptions: [{ textContent: courtId ? 'Court 1' : 'All courts' }] },
    newBlkType: { value: 'Closed' },
    newBlkReason: { value: '' },
    newBlkCoverage: { value: 'whole_day' },
    newBlkBtn: { textContent: 'Reserve Selected Date(s)' },
  };
  const context = {
    $: id => fields[id],
    DB: { addBlockedDate: async input => { calls.push(input); return { createdCount: 2 }; } },
    toast: message => toasts.push(message),
    syncBlockedEndDate() {}, syncBlockedTimeMode() {}, renderBlocked: async () => {},
    console,
  };
  vm.runInNewContext(functionSource(admin, 'async function addBlocked('), context);
  await context.addBlocked();
  return { call: calls[0], toasts };
}

test('admin sends the selected court when closing one court', async () => {
  const { call, toasts } = await submitClosure('court-a');
  assert.equal(call.courtId, 'court-a');
  assert.match(toasts[0], /Court 1/);
});

test('admin still closes the whole venue when All courts is selected', async () => {
  const { call, toasts } = await submitClosure('');
  assert.equal(call.courtId, null);
  assert.match(toasts[0], /All courts/);
});

test('court picker offers all courts plus each court and keeps the selection', () => {
  const select = { value: 'court-b', innerHTML: '' };
  const context = { $: () => select, esc: String };
  vm.runInNewContext(functionSource(admin, 'function populateBlockedCourtPicker('), context);
  context.populateBlockedCourtPicker(COURTS);
  assert.match(select.innerHTML, /<option value="">All courts<\/option>/);
  assert.match(select.innerHTML, /value="court-a">Court 1</);
  assert.match(select.innerHTML, /value="court-b">Court 2</);
  assert.equal(select.value, 'court-b');
  assert.match(admin, /id="newBlkCourt"/);
});

test('blocked-date list names the court each closure applies to', () => {
  const context = {
    esc: String, jsArg: String, fmtD: String,
    blockedTodayDate: () => '2026-12-01',
    blockedTimeLabel: () => 'Whole day', blockedLabelClass: () => 'closed',
  };
  vm.runInNewContext(functionSource(admin, 'function blockedRecordsHtml('), context);
  const html = context.blockedRecordsHtml([
    { id: '1', courtId: 'court-a', blockedOn: '2026-12-25' },
    { id: '2', courtId: null, blockedOn: '2026-12-31' },
  ], COURTS);
  assert.match(html, /Whole day · Court 1/);
  assert.match(html, /Whole day · All courts/);
});

test('a whole-day closure of one court does not block the date for every court', async () => {
  const records = [
    { courtId: 'court-a', blockedOn: '2026-12-25', startsAt: null, endsAt: null },
    { courtId: null, blockedOn: '2026-12-31', startsAt: null, endsAt: null },
    { courtId: null, blockedOn: '2026-12-24', startsAt: '18:00:00', endsAt: '23:59:59' },
  ];
  const context = {
    PB_PLATFORM_V1: true,
    PB_FAST_CACHE_MS: {},
    _pbCached: (_key, _opts, _ttl, load) => load(),
  };
  const method = functionSource(dataLayer, 'async getBlockedDates(');
  vm.runInNewContext(`DB = { ${method} };`, context);
  context.DB.getBlockedDateRecords = async () => records;
  assert.deepEqual([...await context.DB.getBlockedDates()], ['2026-12-31']);
});
