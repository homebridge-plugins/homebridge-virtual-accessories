import assert from 'node:assert/strict';
import dns from 'node:dns';
import { register } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { ping } from './helpers/pingMock.js';

// Keep native ICMP outside this test process; exercise the real sensor and trigger.
register('./helpers/pingLoader.js', import.meta.url);
const { hap, persistedAccessory } = await import('./helpers/persistedAccessory.js');
const { MotionSensor } = await import('../dist/sensors/virtualSensorMotion.js');
const { BinarySensor } = await import('../dist/sensors/binarySensor.js');
const { shutdownSignal, Utils } = await import('../dist/utils/utils.js');

const alive = { success: true, latency: 2, message: '' };
const timeout = { success: false, latency: null, message: 'Request timed out' };

async function fixture(t, options = {}, resolveHost = async () => ({ address: '2001:db8::10', family: 6 })) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let finishSetup;
  const setupReady = new Promise(resolve => { finishSetup = resolve; });
  const lookup = t.mock.method(dns.promises, 'lookup', async () => {
    finishSetup();
    return resolveHost();
  });
  ping.mock.resetCalls();
  ping.mock.mockImplementation(async () => { finishSetup(); return alive; });
  const previousShutdown = shutdownSignal.isShuttingDown;
  shutdownSignal.isShuttingDown = false;
  t.after(() => {
    shutdownSignal.isShuttingDown = previousShutdown;
    ping.mock.resetCalls();
    ping.mock.mockImplementation(async () => alive);
  });
  const sensor = persistedAccessory(t, MotionSensor, {
    sensor: { trigger: 'ping' },
    pingTrigger: { host: '192.0.2.1', interval: 2, failureRetryCount: 2, isDisabled: false, ...options },
  }).create();
  const debug = t.mock.method(sensor.platform.log, 'debug');
  const error = t.mock.method(sensor.platform.log, 'error');
  const triggerSensorState = t.mock.method(sensor, 'triggerSensorState');
  sensor.platform.log.info = message => {
    if (message.includes('Ping trigger is disabled')) { finishSetup(); }
  };
  await setupReady;
  await setImmediate();
  return {
    lookup,
    debug,
    error,
    motion: sensor.service.getCharacteristic(hap.Characteristic.MotionDetected),
    triggeredCalls() {
      return triggerSensorState.mock.calls.filter(call => call.arguments[0] === BinarySensor.TRIGGERED).length;
    },
    async tick() {
      t.mock.timers.tick(120_000);
      await setImmediate();
    },
  };
}

for (const [failureRetryCount, threshold] of [[0, 1], [1, 2], [2, 3]]) {
  test(`ping with ${failureRetryCount} retries triggers once per streak at failure ${threshold}`, async (t) => {
    const f = await fixture(t, { failureRetryCount });

    function assertState(motion, triggers) {
      assert.equal(f.motion.value, motion);
      assert.equal(f.triggeredCalls(), triggers);
      assert.equal(f.error.mock.callCount(), triggers);
    }

    async function failUntilTriggered(triggers) {
      ping.mock.mockImplementation(async () => timeout);
      for (let failure = 1; failure < threshold; failure++) {
        await f.tick();
        assertState(false, triggers - 1);
      }
      await f.tick();
      assertState(true, triggers);
      assert.match(f.error.mock.calls.at(-1).arguments[0], /Ping 192\.0\.2\.1: Request timed out$/);

      await f.tick();
      await f.tick();
      assertState(true, triggers);
    }

    assertState(false, 0);
    await failUntilTriggered(1);
    const initialPing = 1;
    const extraFailures = 2;
    assert.deepEqual(ping.mock.calls.map(call => call.arguments), Array(initialPing + threshold + extraFailures).fill(['192.0.2.1']));
    assert.equal(f.lookup.mock.callCount(), 0);

    ping.mock.mockImplementation(async () => alive);
    await f.tick();
    assertState(false, 1);
    await failUntilTriggered(2);
  });
}

test('a successful ping interrupts a failure streak', async (t) => {
  const f = await fixture(t);
  ping.mock.mockImplementation(async () => timeout);
  await f.tick();
  await f.tick();
  ping.mock.mockImplementation(async () => alive);
  await f.tick();
  ping.mock.mockImplementation(async () => timeout);
  await f.tick();
  await f.tick();
  assert.equal(f.motion.value, false);
  await f.tick();
  assert.equal(f.motion.value, true);
});

test('hostname resolution supplies the address used to detect motion', async (t) => {
  const delay = t.mock.method(Utils, 'delay', async () => {});
  const f = await fixture(t, { host: 'sensor.example' });
  assert.deepEqual(f.lookup.mock.calls.map(call => call.arguments), [
    ['sensor.example', { hints: dns.ADDRCONFIG | dns.V4MAPPED, order: 'ipv4first' }],
  ]);
  assert.equal(delay.mock.callCount(), 0);
  assert.deepEqual(ping.mock.calls.map(call => call.arguments), [['2001:db8::10']]);

  ping.mock.mockImplementation(async () => timeout);
  await f.tick();
  await f.tick();
  await f.tick();
  assert.equal(f.motion.value, true);
  const initialPing = 1;
  const pingCount = 3;
  assert.deepEqual(ping.mock.calls.map(call => call.arguments), Array(initialPing + pingCount).fill(['2001:db8::10']));
});

test('DNS resolution recovers after transient failures and starts pinging the resolved IP', async (t) => {
  const delay = t.mock.method(Utils, 'delay', async () => {});
  let attempts = 0;
  const f = await fixture(t, { host: 'sensor.example' }, async () => {
    attempts++;
    if (attempts <= 2) {
      throw new Error('getaddrinfo EAI_AGAIN');
    }
    return { address: '192.0.2.2', family: 4 };
  });
  assert.equal(f.lookup.mock.callCount(), 3);
  assert.deepEqual(delay.mock.calls.map(call => call.arguments[0]), [60_000, 120_000]);
  assert.equal(f.error.mock.callCount(), 0);
  assert.deepEqual(ping.mock.calls.map(call => call.arguments), [['192.0.2.2']]);

  await f.tick();
  assert.equal(f.lookup.mock.callCount(), 3);
  assert.deepEqual(ping.mock.calls.map(call => call.arguments), [['192.0.2.2'], ['192.0.2.2']]);
});

test('DNS logs all five failures at debug level and waits only before retries', async (t) => {
  const { promise: fifthLookup, reject: failFifthLookup } = Promise.withResolvers();
  let attempts = 0;
  const backoffs = [];
  t.mock.method(Utils, 'delay', async millis => { backoffs.push([attempts, millis]); });
  const f = await fixture(t, { host: 'missing.example' }, async () => {
    attempts++;
    if (attempts === 5) {
      return fifthLookup;
    }
    throw new Error(`getaddrinfo ENOTFOUND on attempt ${attempts}`);
  });
  assert.equal(f.lookup.mock.callCount(), 5);
  assert.equal(f.error.mock.callCount(), 0);
  failFifthLookup(new Error('getaddrinfo ENOTFOUND on attempt 5'));
  await setImmediate();

  assert.deepEqual(backoffs, [[1, 60_000], [2, 120_000], [3, 240_000], [4, 480_000]]);
  const dnsMessages = f.debug.mock.calls
    .map(call => call.arguments[0])
    .filter(message => /ENOTFOUND|Retrying in/.test(message));
  assert.equal(dnsMessages.length, 9);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const index = (attempt - 1) * 2;
    assert.ok(dnsMessages[index].includes(`getaddrinfo ENOTFOUND on attempt ${attempt}`));
    if (attempt < 5) {
      assert.match(dnsMessages[index + 1], /Retrying in/);
    }
  }
  assert.equal(f.error.mock.callCount(), 1);
  assert.match(f.error.mock.calls[0].arguments[0], /No valid IP found.*missing\.example/);

  await f.tick();
  await f.tick();
  await f.tick();
  assert.equal(f.motion.value, false);
  assert.equal(ping.mock.callCount(), 0);
  assert.equal(f.lookup.mock.callCount(), 5);
});

test('shutdown during DNS backoff prevents further lookups and pings', async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const delay = t.mock.method(Utils, 'delay', () => promise);
  const f = await fixture(t, { host: 'sensor.example' }, async () => {
    throw new Error('getaddrinfo EAI_AGAIN');
  });
  assert.equal(f.lookup.mock.callCount(), 1);
  assert.equal(delay.mock.callCount(), 1);

  shutdownSignal.isShuttingDown = true;
  resolve();
  await setImmediate();
  await f.tick();
  assert.equal(f.lookup.mock.callCount(), 1);
  assert.equal(delay.mock.callCount(), 1);
  assert.equal(ping.mock.callCount(), 0);
  assert.equal(f.error.mock.callCount(), 1);
  assert.match(f.error.mock.calls[0].arguments[0], /No valid IP found.*sensor\.example/);
});

test('disabled ping leaves motion inactive without network work', async (t) => {
  const f = await fixture(t, { host: 'sensor.example', isDisabled: true });
  await f.tick();
  await f.tick();
  await f.tick();
  assert.equal(f.motion.value, false);
  assert.equal(f.lookup.mock.callCount(), 0);
  assert.equal(ping.mock.callCount(), 0);
});

test('shutdown prevents further network work and preserves active motion', async (t) => {
  const f = await fixture(t);
  ping.mock.mockImplementation(async () => timeout);
  await f.tick();
  await f.tick();
  await f.tick();
  assert.equal(f.motion.value, true);
  const requests = ping.mock.callCount();
  shutdownSignal.isShuttingDown = true;
  ping.mock.mockImplementation(async () => alive);
  await f.tick();
  await f.tick();
  assert.equal(ping.mock.callCount(), requests);
  assert.equal(f.motion.value, true);
});

test('unsuccessful results and rejected ICMP requests count toward the same threshold', async (t) => {
  const f = await fixture(t);
  const rejectPing = async () => { throw new Error('Network is unreachable'); };
  ping.mock.mockImplementation(rejectPing);
  await f.tick();
  assert.equal(f.motion.value, false);
  ping.mock.mockImplementation(async () => timeout);
  await f.tick();
  assert.equal(f.motion.value, false);
  assert.equal(f.triggeredCalls(), 0);
  assert.equal(f.error.mock.callCount(), 0);

  ping.mock.mockImplementation(rejectPing);
  await f.tick();
  assert.equal(f.motion.value, true);
  assert.equal(f.triggeredCalls(), 1);
  assert.equal(f.error.mock.callCount(), 1);
  assert.match(f.error.mock.calls[0].arguments[0], /Ping 192\.0\.2\.1: Network is unreachable$/);
  ping.mock.mockImplementation(async () => alive);
  await f.tick();
  assert.equal(f.motion.value, false);
});
