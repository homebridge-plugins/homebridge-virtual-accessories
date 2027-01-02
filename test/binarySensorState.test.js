import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { hap, persistedAccessory } from './helpers/persistedAccessory.js';

const { MotionSensor } = await import('../dist/sensors/virtualSensorMotion.js');
const { OccupancySensor } = await import('../dist/sensors/virtualSensorOccupancy.js');
const { Utils } = await import('../dist/utils/utils.js');

for (const [SensorClass, characteristic, type] of [
  [MotionSensor, hap.Characteristic.MotionDetected, 'boolean'],
  [OccupancySensor, hap.Characteristic.OccupancyDetected, 'number'],
]) {
  test(`${SensorClass.name} saves and restores both states through real HomeKit characteristics`, (t) => {
    const fixture = persistedAccessory(t, SensorClass, { sensor: { trigger: 'webhook' } });
    let sensor = fixture.create();
    assert.equal(sensor.getSensorState(), 0);
    for (const value of [true, false]) {
      sensor.getTrigger().triggerSensor(value, fixture.config.accessoryID);
      assert.equal(typeof sensor.service.getCharacteristic(characteristic).value, type);
      assert.deepEqual(fixture.readState(), { SensorState: Number(value) });
      sensor = fixture.create();
      assert.equal(sensor.getSensorState(), Number(value));
      assert.equal(sensor.service.getCharacteristic(characteristic).value, type === 'boolean' ? value : Number(value));
    }
  });
}

test('non-stateful sensors start inactive and do not save webhook updates', (t) => {
  const fixture = persistedAccessory(t, MotionSensor, { accessoryIsStateful: false, sensor: { trigger: 'webhook' } });
  const sensor = fixture.create();
  assert.equal(sensor.getSensorState(), 0);
  sensor.getTrigger().triggerSensor(true, fixture.config.accessoryID);
  assert.equal(sensor.getSensorState(), 1);
  assert.equal(existsSync(fixture.storagePath), false);
  assert.equal(fixture.create().getSensorState(), 0);
});

test('invalid binary updates leave the persisted state untouched', async (t) => {
  const fixture = persistedAccessory(t, MotionSensor, {
    sensor: { trigger: 'webhook' },
    webhookTrigger: { isDisabled: false },
  });
  const sensor = fixture.create();
  const trigger = sensor.getTrigger();
  trigger.triggerSensor(true, fixture.config.accessoryID);
  assert.throws(() => trigger.triggerSensor(false, 'other'), /Invalid accessory id/);
  assert.throws(() => trigger.triggerSensor('false', fixture.config.accessoryID), /Invalid sensor value/);
  await assert.rejects(sensor.triggerSensorState(0, { sensorConfig: { accessoryID: 'other' } }));
  await assert.rejects(sensor.triggerSensorState(2, trigger));
  assert.equal(sensor.getSensorState(), 1);
  assert.deepEqual(fixture.readState(), { SensorState: 1 });
});

test('disabled webhook triggers log ignored calls at debug and preserve saved active state', (t) => {
  const log = { info: t.mock.fn(), debug: t.mock.fn(), warn() {}, error: t.mock.fn() };
  const fixture = persistedAccessory(t, MotionSensor, {
    sensor: { trigger: 'webhook' },
    webhookTrigger: { isDisabled: true },
  }, 'c', log);
  fixture.writeState({ SensorState: 1 });
  const sensor = fixture.create();
  const trigger = sensor.getTrigger();
  const update = t.mock.method(sensor, 'triggerSensorState');
  const disabledMessage = `[${fixture.config.accessoryName}] Webhook trigger is disabled`;

  assert.equal(log.info.mock.calls.filter(call => call.arguments[0] === disabledMessage).length, 1);
  log.info.mock.resetCalls();
  log.debug.mock.resetCalls();
  assert.doesNotThrow(() => trigger.triggerSensor(false, 'other'));
  assert.doesNotThrow(() => trigger.triggerSensor('false', fixture.config.accessoryID));
  trigger.triggerSensor(false, fixture.config.accessoryID);

  assert.deepEqual(log.debug.mock.calls.map(call => call.arguments[0]), Array(3).fill(disabledMessage));
  assert.equal(log.info.mock.callCount(), 0);
  assert.equal(log.error.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
  assert.equal(sensor.getSensorState(), 1);
  assert.deepEqual(fixture.readState(), { SensorState: 1 });
});

test('startup sensors trigger and reset without persisting state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fixture = persistedAccessory(t, MotionSensor, { sensor: { trigger: 'startup' } });
  const sensor = fixture.create();
  assert.equal(sensor.getSensorState(), 0);
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.equal(sensor.getSensorState(), 1);
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.equal(sensor.getSensorState(), 0);
  assert.equal(existsSync(fixture.storagePath), false);
});

test('disabled startup sensors schedule no activation or reset and preserve saved state', (t) => {
  const delay = t.mock.method(Utils, 'delay', async () => {});
  const log = { info: t.mock.fn(), debug() {}, warn() {}, error() {} };
  const fixture = persistedAccessory(t, MotionSensor, {
    sensor: { trigger: 'startup' },
    startupTrigger: { isDisabled: true },
  }, 'c', log);
  fixture.writeState({ SensorState: 0 });
  const sensor = fixture.create();

  assert.equal(delay.mock.callCount(), 0);
  assert.equal(sensor.getSensorState(), 0);
  assert.deepEqual(fixture.readState(), { SensorState: 0 });
  assert.equal(log.info.mock.calls.filter(call => call.arguments[0].endsWith('Startup trigger is disabled')).length, 1);
});
