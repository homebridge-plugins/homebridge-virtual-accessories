import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { hap, persistedAccessory } from './helpers/persistedAccessory.js';

const { Lock } = await import('../dist/accessories/virtualAccessoryLock.js');
const C = hap.Characteristic;
const issuerKeyIdentifier = 'ab'.repeat(8);
const deviceCredentialPublicKey = '24'.repeat(32);
const readerPrivateKey = '42'.repeat(32);
const readerKeyIdentifier = '93b165782904020c';

test('HomeKey state logs mask both key fields while persistence and loading retain their values', async (t) => {
  const log = { debug: t.mock.fn(), info() {}, warn() {}, error() {} };
  const fixture = persistedAccessory(t, Lock, {
    lock: { defaultState: 'locked', autoSecurityTimeout: 0, walletKeyColor: 'tan' },
  }, 'c', log);
  const originalState = {
    LockState: C.LockCurrentState.UNSECURED,
    LockAutoSecurityTimeout: 357,
    LockLastKnownAction: C.LockLastKnownAction.UNSECURED_REMOTELY,
    DeviceCredentialPublicKeys: JSON.stringify([[issuerKeyIdentifier, deviceCredentialPublicKey]]),
    readerPrivateKeys: JSON.stringify([[readerKeyIdentifier, readerPrivateKey]]),
  };
  fixture.writeState(originalState);

  const lock = fixture.create();
  await lock.service.getCharacteristic(C.LockTargetState).handleSetRequest(C.LockTargetState.SECURED);

  const savedState = {
    ...originalState,
    LockState: C.LockCurrentState.SECURED,
    LockLastKnownAction: C.LockLastKnownAction.SECURED_REMOTELY,
  };
  assert.deepEqual(fixture.readState(), savedState);

  const debugMessages = log.debug.mock.calls.map(call => call.arguments[0]);
  for (const [phase, state] of [['Loading', originalState], ['Saving', savedState], ['Saved', savedState]]) {
    const prefix = `[Test accessory] ${phase} state: `;
    const messages = debugMessages.filter(message => message.startsWith(prefix));
    assert.equal(messages.length, 1, `${phase} state should be logged once`);
    assert.deepEqual(JSON.parse(messages[0].slice(prefix.length)), {
      ...state,
      DeviceCredentialPublicKeys: 'XXXXX',
      readerPrivateKeys: 'XXXXX',
    }, `${phase} state log`);
  }

  assert.deepEqual(lock.loadAccessoryState(fixture.storagePath), savedState);
});

test('HomeKey control point preserves TLV responses and keeps request and response payloads out of logs', async (t) => {
  const log = { debug: t.mock.fn(), info: t.mock.fn(), warn: t.mock.fn(), error: t.mock.fn() };
  const lock = persistedAccessory(t, Lock, {
    accessoryIsStateful: false,
    lock: { defaultState: 'locked', autoSecurityTimeout: 0, walletKeyColor: 'tan' },
  }, 'c', log).create();
  const controlPoint = lock.accessory.getService(hap.Service.NFCAccess).getCharacteristic(C.NFCAccessControlPoint);
  const addReaderKey = `01010206250101010220${readerPrivateKey}`;
  const cases = [
    ['ADD Device Credential', `01010204320101010220${deviceCredentialPublicKey}0308${issuerKeyIdentifier}040101`,
      `050d0208${issuerKeyIdentifier}030100`],
    ['ADD Reader Key', addReaderKey, '0703020100'],
    ['ADD Reader Key', addReaderKey, '0703020102'], // Duplicate
    ['GET Reader Key', '0101010600', `070a0108${readerKeyIdentifier}`],
  ];

  for (const [kind, hexRequest, hexResponse] of cases) {
    for (const method of Object.values(log)) {
      method.mock.resetCalls();
    }
    const request = Buffer.from(hexRequest, 'hex').toString('base64');
    const response = Buffer.from(hexResponse, 'hex').toString('base64');
    assert.equal(await controlPoint.handleSetRequest(request), response, kind);
    const messages = Object.values(log).flatMap(method => method.mock.calls.flatMap(call => call.arguments)).join('\n');
    assert.ok(messages.includes(`Access Control Point: ${kind}`), `${kind} should be logged`);
    assert.ok(!messages.includes(request), `${kind} logged its base64 request`);
    assert.ok(!messages.includes(response), `${kind} logged its base64 response`);
    assert.ok(!messages.toLowerCase().includes(hexRequest), `${kind} logged its hex request`);
    assert.ok(!messages.toLowerCase().includes(hexResponse), `${kind} logged its hex response`);
  }
});
