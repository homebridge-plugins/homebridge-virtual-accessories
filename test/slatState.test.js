import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hap, persistedAccessory } from './helpers/persistedAccessory.js';

const { Slat } = await import('../dist/accessories/virtualAccessorySlat.js');
const { SlatConfiguration } = await import('../dist/configuration/accessories/configurationSlat.js');
const { SlatType, CurrentSlatState, SwingMode, TargetTiltAngle } = hap.Characteristic;

function slat(t, slatConfiguration = {}, accessoryIsStateful = true) {
  return persistedAccessory(t, Slat, {
    accessoryType: 'slat',
    accessoryIsStateful,
    slat: { slatType: 'horizontal', ...slatConfiguration },
  });
}

test('slat uses the configured slat type and defaults', async (t) => {
  const fixture = slat(t, { slatType: 'vertical' });
  const accessory = fixture.create();

  assert.equal(accessory.service.UUID, hap.Service.Slats.UUID);
  assert.equal(accessory.getSlatType(), SlatType.VERTICAL);
  const slatType = accessory.service.getCharacteristic(SlatType);
  assert.equal(typeof slatType.getHandler, 'function', 'SlatType has a read handler');
  assert.equal(await slatType.handleGetRequest(), SlatType.VERTICAL);
  assert.equal(accessory.getSwingMode(), SwingMode.SWING_DISABLED);
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.FIXED);
  assert.equal(accessory.getCurrentTiltAngle(), 0);
  assert.equal(accessory.getTargetTiltAngle(), 0);
});

test('slat starts swinging when swing mode is enabled by default', (t) => {
  const fixture = slat(t, { defaultSwingMode: 'enabled', defaultTiltAngle: -45 });
  const accessory = fixture.create();

  assert.equal(accessory.getSlatType(), SlatType.HORIZONTAL);
  assert.equal(accessory.getSwingMode(), SwingMode.SWING_ENABLED);
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.SWINGING);
  assert.equal(accessory.getCurrentTiltAngle(), -45);
});

test('swing mode drives the current slat state and survives a restart', async (t) => {
  const fixture = slat(t);
  const accessory = fixture.create();

  await accessory.service.getCharacteristic(SwingMode).handleSetRequest(SwingMode.SWING_ENABLED);
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.SWINGING);
  assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_ENABLED, TiltAngle: 0 });

  const restored = fixture.create();
  assert.equal(restored.getSwingMode(), SwingMode.SWING_ENABLED);
  assert.equal(restored.getCurrentSlatState(), CurrentSlatState.SWINGING);

  await restored.service.getCharacteristic(SwingMode).handleSetRequest(SwingMode.SWING_DISABLED);
  assert.equal(restored.getCurrentSlatState(), CurrentSlatState.FIXED);
});

test('setting a target tilt angle moves the current angle and survives a restart', async (t) => {
  const fixture = slat(t);
  const accessory = fixture.create();

  await accessory.service.getCharacteristic(TargetTiltAngle).handleSetRequest(75);
  assert.equal(accessory.getCurrentTiltAngle(), 75);
  assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_DISABLED, TiltAngle: 75 });

  const restored = fixture.create();
  assert.equal(restored.getCurrentTiltAngle(), 75);
  assert.equal(restored.getTargetTiltAngle(), 75);
});

test('non-stateful slat ignores stored state', (t) => {
  const fixture = slat(t, { defaultTiltAngle: 15 }, false);
  fixture.writeState({ SwingMode: SwingMode.SWING_ENABLED, TiltAngle: -60 });

  const accessory = fixture.create();
  assert.equal(accessory.getSwingMode(), SwingMode.SWING_DISABLED);
  assert.equal(accessory.getCurrentTiltAngle(), 15);
});

test('cached slat picks up a changed slat type and keeps tilting', async (t) => {
  const fixture = slat(t, { slatType: 'horizontal' });
  const accessory = fixture.create();
  assert.equal(accessory.getSlatType(), SlatType.HORIZONTAL);

  const configuration = { ...fixture.config, slat: { ...fixture.config.slat, slatType: 'vertical' } };
  const restored = new Slat(accessory.platform, accessory.accessory, configuration);

  assert.equal(restored.service, accessory.service);
  assert.equal(restored.getSlatType(), SlatType.VERTICAL);

  await restored.service.getCharacteristic(TargetTiltAngle).handleSetRequest(-15);
  assert.equal(restored.getCurrentTiltAngle(), -15);
  assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_DISABLED, TiltAngle: -15 });
});

function slatConfiguration(fields) {
  return Object.assign(new SlatConfiguration(), fields).isValid('slat');
}

test('slat configuration requires a known slat type', () => {
  assert.deepEqual(slatConfiguration({ slatType: 'horizontal' }), [true, []]);
  assert.deepEqual(slatConfiguration({ slatType: 'vertical', defaultSwingMode: 'enabled', defaultTiltAngle: -90 }), [true, []]);

  assert.deepEqual(slatConfiguration({}), [false, ['slat.slatType']]);
  assert.deepEqual(slatConfiguration({ slatType: 'diagonal' }), [false, ['slat.slatType']]);
});

test('slat configuration validates swing mode and tilt angle', () => {
  assert.deepEqual(slatConfiguration({ slatType: 'horizontal', defaultSwingMode: 'sometimes' }), [false, ['slat.defaultSwingMode']]);
  assert.deepEqual(slatConfiguration({ slatType: 'horizontal', defaultTiltAngle: 95 }), [false, ['slat.defaultTiltAngle']]);
});

test('swing mode and tilt writes are announced once, by HAP, for the controller that made them', async (t) => {
  const fixture = slat(t);
  const accessory = fixture.create();
  const controller = { id: 'controller' };

  for (const [characteristic, value] of [[SwingMode, SwingMode.SWING_ENABLED], [TargetTiltAngle, 30]]) {
    const written = accessory.service.getCharacteristic(characteristic);
    const originators = [];
    written.on('change', change => originators.push(change.originator));

    await written.handleSetRequest(value, controller);

    assert.deepEqual(originators, [controller]);
    assert.equal(written.value, value);
  }
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.SWINGING);
  assert.equal(accessory.getCurrentTiltAngle(), 30);
  assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_ENABLED, TiltAngle: 30 });
});
