import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import worker from '../gateway/src/index.js';

const env = { GOOGLE_SCRIPT_URL: 'https://gas.invalid/exec', CLIENT_SECRET: 'test-client', SEPAY_SECRET: 'test-bank' };
const realContent = 'MBVCB.10000000001.ABCDEF123456.DH100000000000000001 24102026 R3.CT tu 0000000000';
function setup(names = ['10-10-2026', '24-10-2026', '31-10-2026']) {
  const writes = [];
  let calls = 0;
  const sheets = names.map(name => ({
    getName: () => name,
    getDataRange: () => ({ getDisplayValues: () => [['header'], [''], ['100000000000000001', 'Nguyen Van A', '', '77294', '', 'FALSE']] }),
    getRange: (row, column) => ({ setValue: value => writes.push({ name, row, column, value }) })
  }));
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => env[key] }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: body => ({ setMimeType: () => ({ getContent: () => body }) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => sheets, getSheetByName: name => sheets.find(s => s.getName() === name) || null }) }
  });
  for (const path of ['../apps-script/get.gs', '../apps-script/code.gs']) {
    vm.runInContext(readFileSync(new URL(path, import.meta.url), 'utf8'), context);
  }
  globalThis.fetch = async (url, options) => {
    calls++;
    const parameter = Object.fromEntries(new URL(url).searchParams);
    const result = options.method === 'GET' ? context.doGet({ parameter })
      : context.doPost({ parameter, postData: { contents: options.body } });
    return new Response(result.getContent());
  };
  return { context, writes, calls: () => calls };
}
function request(body, secret = env.SEPAY_SECRET) {
  return new Request('https://gateway.invalid/', { method: 'POST', headers: { Authorization: `Apikey ${secret}` }, body: JSON.stringify(body) });
}

test('gateway and Apps Script integration', async () => {
  const previousFetch = globalThis.fetch;
  try {
    for (const content of [realContent, '000000000000 DH100000000000000001 24-10-2026 R3 CHUYEN TIEN']) {
      const state = setup();
      const response = await worker.fetch(request({ gateway: 'TPBank', transferType: 'in', content }), env);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).sheetName, '24-10-2026');
      assert.deepEqual(state.writes, [{ name: '24-10-2026', row: 3, column: 6, value: true }]);
    }
    for (const [names, content] of [[['10-10-2026'], realContent], [['24-10-2026'], realContent.replace('24102026', '31022026')]]) {
      const state = setup(names);
      const response = await worker.fetch(request({ content }), env);
      assert.equal(response.status, 422);
      assert.equal(state.writes.length, 0);
    }
    const state = setup();
    const forbidden = await worker.fetch(new Request('https://gateway.invalid/', {
      method: 'POST', headers: { 'x-client-secret': env.CLIENT_SECRET },
      body: JSON.stringify({ content: realContent, sepay_secret: env.SEPAY_SECRET })
    }), env);
    assert.equal(forbidden.status, 403);
    assert.equal(state.calls(), 0);
    assert.equal((await worker.fetch(request({ content: realContent }), {})).status, 503);
    assert.equal((await worker.fetch(request({ content: realContent }, 'wrong'), env)).status, 401);
    const direct = state.context.doPost({ parameter: {}, postData: { contents: JSON.stringify({ content: realContent, sepay_secret: env.SEPAY_SECRET }) } });
    assert.equal(JSON.parse(direct.getContent()).statusCode, 401);
    assert.equal(state.writes.length, 0);
    const preview = await worker.fetch(new Request('https://gateway.invalid/', {
      method: 'POST', headers: { 'x-client-secret': env.CLIENT_SECRET },
      body: JSON.stringify({ zaloId: '100000000000000001', rowName: 'Nguyen Van A' })
    }), env);
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).member.name, 'Nguyen Van A');
    assert.equal(state.writes.length, 0);
    const lookup = await worker.fetch(new Request('https://gateway.invalid/?zaloId=100000000000000001', { headers: { 'x-client-secret': env.CLIENT_SECRET } }), env);
    assert.equal(lookup.status, 200);
    globalThis.fetch = async () => new Response('<html>login</html>');
    assert.equal((await worker.fetch(request({ content: realContent }), env)).status, 502);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
