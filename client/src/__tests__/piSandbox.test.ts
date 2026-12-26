import test from 'node:test';
import assert from 'node:assert/strict';
import { getPiInitConfig, isPiSandbox } from '../utils/piSdk.ts';

test('isPiSandbox detects sandbox.minepi.com via hostname, referrer, or ancestorOrigins strictly', () => {
  assert.equal(isPiSandbox({ hostname: 'sandbox.minepi.com' }), true);
  assert.equal(isPiSandbox({ hostname: 'gatherroom.pages.dev', referrer: 'https://sandbox.minepi.com/app/gatherroom' }), true);
  assert.equal(
    isPiSandbox({ hostname: 'gatherroom.pages.dev', ancestorOrigins: ['https://sandbox.minepi.com'] }),
    true
  );

  // Must reject spoofed lookalike domains and non-sandbox hosts
  assert.equal(isPiSandbox({ hostname: 'sandbox.minepi.com.evil.example' }), false);
  assert.equal(isPiSandbox({ referrer: 'https://evil.example/?next=https://sandbox.minepi.com' }), false);
  assert.equal(isPiSandbox({ ancestorOrigins: ['https://not-sandbox.minepi.com'] }), false);
  assert.equal(isPiSandbox({ hostname: 'gatherroom.pages.dev', referrer: 'https://app.pinet.com/' }), false);
});

test('getPiInitConfig passes sandbox: true ONLY inside sandbox.minepi.com and omits sandbox key elsewhere', () => {
  const sandboxCfg = getPiInitConfig({ hostname: 'sandbox.minepi.com' });
  assert.deepEqual(sandboxCfg, { version: '2.0', sandbox: true });

  const prodCfg = getPiInitConfig({ hostname: 'gatherroom.pages.dev', referrer: 'https://app.pinet.com' });
  assert.deepEqual(prodCfg, { version: '2.0' });
  assert.equal('sandbox' in prodCfg, false);
});
