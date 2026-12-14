import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hap, persistedAccessory } from './helpers/persistedAccessory.js';

const { Slat } = await import('../dist/accessories/virtualAccessorySlat.js');
const { SlatConfiguration } = await import('../dist/configuration/accessories/configurationSlat.js');
const { SlatType, CurrentSlatState, SwingMode, CurrentTiltAngle, TargetTiltAngle } = hap.Characteristic;

function slat(t, slatConfiguration = {}, accessoryIsStateful = true) {
  return persistedAccessory(t, Slat, {
    accessoryType: 'slat',
    accessoryIsStateful,
    slat: { slatType: 'horizontal', ...slatConfiguration },
  });
}

test('slat uses the configured slat type and defaults', async (t) => {
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true, slatType: 'vertical' });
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
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true, defaultSwingMode: 'enabled', defaultTiltAngle: -45 });
  const accessory = fixture.create();

  assert.equal(accessory.getSlatType(), SlatType.HORIZONTAL);
  assert.equal(accessory.getSwingMode(), SwingMode.SWING_ENABLED);
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.SWINGING);
  assert.equal(accessory.getCurrentTiltAngle(), -45);
});

test('swing mode drives the current slat state and survives a restart', async (t) => {
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true });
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
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true });
  const accessory = fixture.create();

  await accessory.service.getCharacteristic(TargetTiltAngle).handleSetRequest(75);
  assert.equal(accessory.getCurrentTiltAngle(), 75);
  assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_DISABLED, TiltAngle: 75 });

  const restored = fixture.create();
  assert.equal(restored.getCurrentTiltAngle(), 75);
  assert.equal(restored.getTargetTiltAngle(), 75);
});

test('non-stateful slat ignores stored state', (t) => {
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true, defaultTiltAngle: 15 }, false);
  fixture.writeState({ SwingMode: SwingMode.SWING_ENABLED, TiltAngle: -60 });

  const accessory = fixture.create();
  assert.equal(accessory.getSwingMode(), SwingMode.SWING_DISABLED);
  assert.equal(accessory.getCurrentTiltAngle(), 15);
});

test('cached slat picks up a changed slat type and keeps tilting', async (t) => {
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true, slatType: 'horizontal' });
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
  assert.deepEqual(slatConfiguration({ slatType: 'horizontal', hasSwingMode: true, defaultSwingMode: 'sometimes' }), [false, ['slat.defaultSwingMode']]);
  assert.deepEqual(slatConfiguration({ slatType: 'horizontal', hasTiltAngle: true, defaultTiltAngle: 95 }), [false, ['slat.defaultTiltAngle']]);
});

test('swing mode and tilt writes are announced once, by HAP, for the controller that made them', async (t) => {
  const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true });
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

const optionalCharacteristics = [SwingMode, CurrentTiltAngle, TargetTiltAngle];
const presence = accessory => optionalCharacteristics.map(characteristic => accessory.service.testCharacteristic(characteristic));

for (const [label, flags, expected] of [
  ['omitted', {}, [false, false, false]],
  ['disabled', { hasSwingMode: false, hasTiltAngle: false }, [false, false, false]],
  ['swing only', { hasSwingMode: true }, [true, false, false]],
  ['tilt only', { hasTiltAngle: true }, [false, true, true]],
  ['both', { hasSwingMode: true, hasTiltAngle: true }, [true, true, true]],
]) {
  for (const explicitDefaults of [false, true]) {
    test(`${label} capabilities expose only enabled characteristics with ${explicitDefaults ? 'explicit' : 'implicit'} defaults`, async (t) => {
      const fixture = slat(t, { ...flags, ...(explicitDefaults ? { defaultSwingMode: 'disabled', defaultTiltAngle: 0 } : {}) });
      const accessory = fixture.create();
      assert.deepEqual(presence(accessory), expected);
      assert.equal(await accessory.service.getCharacteristic(SlatType).handleGetRequest(), SlatType.HORIZONTAL);
      assert.equal(await accessory.service.getCharacteristic(CurrentSlatState).handleGetRequest(), CurrentSlatState.FIXED);
      if (expected[0]) {
        assert.equal(await accessory.service.getCharacteristic(SwingMode).handleGetRequest(), SwingMode.SWING_DISABLED);
      }
      if (expected[1]) {
        assert.equal(await accessory.service.getCharacteristic(CurrentTiltAngle).handleGetRequest(), 0);
        assert.equal(await accessory.service.getCharacteristic(TargetTiltAngle).handleGetRequest(), 0);
      }
      accessory.saveState();
      assert.deepEqual(fixture.readState(), {
        ...(expected[0] ? { SwingMode: SwingMode.SWING_DISABLED } : {}),
        ...(expected[1] ? { TiltAngle: 0 } : {}),
      });
      assert.deepEqual(presence(accessory), expected, 'serialization must not add disabled characteristics');
    });
  }

  for (const stateful of [false, true]) {
    test(`${label} capabilities ${stateful ? 'restore' : 'ignore'} stored state only when enabled`, (t) => {
      const fixture = slat(t, { ...flags, defaultSwingMode: 'enabled', defaultTiltAngle: 25 }, stateful);
      fixture.writeState({ SwingMode: SwingMode.SWING_DISABLED, TiltAngle: -60 });
      const accessory = fixture.create();
      assert.deepEqual(presence(accessory), expected);
      assert.equal(accessory.getCurrentSlatState(), expected[0] && !stateful ? CurrentSlatState.SWINGING : CurrentSlatState.FIXED);
      if (expected[0]) {
        assert.equal(accessory.getSwingMode(), stateful ? SwingMode.SWING_DISABLED : SwingMode.SWING_ENABLED);
      }
      if (expected[1]) {
        assert.equal(accessory.getCurrentTiltAngle(), stateful ? -60 : 25);
      }
      assert.deepEqual(JSON.parse(accessory.getJsonState()), {
        ...(expected[0] ? { SwingMode: stateful ? SwingMode.SWING_DISABLED : SwingMode.SWING_ENABLED } : {}),
        ...(expected[1] ? { TiltAngle: stateful ? -60 : 25 } : {}),
      });
      assert.deepEqual(presence(accessory), expected);
    });
  }

  test(`cached service switches to ${label} capabilities and can re-enable both`, async (t) => {
    const fixture = slat(t, { hasSwingMode: true, hasTiltAngle: true });
    const first = fixture.create();
    await first.service.getCharacteristic(SwingMode).handleSetRequest(SwingMode.SWING_ENABLED);
    await first.service.getCharacteristic(TargetTiltAngle).handleSetRequest(45);
    const config = { ...fixture.config, slat: { slatType: 'vertical', ...flags } };
    const changed = new Slat(first.platform, first.accessory, config);
    assert.equal(changed.service, first.service);
    assert.deepEqual(presence(changed), expected);
    assert.equal(changed.getSlatType(), SlatType.VERTICAL);
    assert.equal(changed.getCurrentSlatState(), expected[0] ? CurrentSlatState.SWINGING : CurrentSlatState.FIXED);
    changed.saveState();
    assert.deepEqual(fixture.readState(), {
      ...(expected[0] ? { SwingMode: SwingMode.SWING_ENABLED } : {}),
      ...(expected[1] ? { TiltAngle: 45 } : {}),
    });
    assert.deepEqual(presence(changed), expected);
    const enabled = new Slat(first.platform, first.accessory, fixture.config);
    assert.deepEqual(presence(enabled), [true, true, true]);
    assert.equal(enabled.getSwingMode(), expected[0] ? SwingMode.SWING_ENABLED : SwingMode.SWING_DISABLED);
    assert.equal(enabled.getCurrentTiltAngle(), expected[1] ? 45 : 0);
    const controller = { id: 'reenabled-controller' };
    for (const [characteristic, value] of [[SwingMode, SwingMode.SWING_ENABLED], [TargetTiltAngle, -30]]) {
      const written = enabled.service.getCharacteristic(characteristic);
      const originators = [];
      written.on('change', change => originators.push(change.originator));
      await written.handleSetRequest(value, controller);
      assert.deepEqual(originators, [controller]);
    }
    assert.equal(enabled.getCurrentSlatState(), CurrentSlatState.SWINGING);
    assert.deepEqual(fixture.readState(), { SwingMode: SwingMode.SWING_ENABLED, TiltAngle: -30 });
  });
}

test('disabled capabilities ignore stale enabled swing mode and invalid defaults', (t) => {
  const fixture = slat(t, { defaultSwingMode: 'enabled', defaultTiltAngle: 95 });
  fixture.writeState({ SwingMode: SwingMode.SWING_ENABLED, TiltAngle: 45 });
  const accessory = fixture.create();
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.FIXED);
  accessory.saveState();
  assert.deepEqual(fixture.readState(), {});
  assert.deepEqual(presence(accessory), [false, false, false]);
});

test('capability flags must remain booleans after configuration deserialization', async () => {
  const { deserialize } = await import('typeserializer');
  const { AccessoryConfiguration } = await import('../dist/configuration/configurationAccessory.js');
  const validate = fields => deserialize(JSON.stringify({
    accessoryID: '1234567', accessoryName: 'Slat', accessoryType: 'slat', slat: { slatType: 'horizontal', ...fields },
  }), AccessoryConfiguration).isValid();
  assert.deepEqual(validate({}), [true, []]);
  assert.deepEqual(validate({ hasSwingMode: false, hasTiltAngle: true }), [true, []]);
  for (const field of ['hasSwingMode', 'hasTiltAngle']) {
    for (const value of ['true', 'false', '', 0, 1, null, {}, []]) {
      assert.deepEqual(validate({ [field]: value }), [false, [`slat.${field}`]]);
    }
  }
});

test('default validation applies only to enabled capabilities', () => {
  const base = { slatType: 'horizontal' };
  for (const flags of [{}, { hasSwingMode: false, hasTiltAngle: false }]) {
    assert.deepEqual(slatConfiguration({ ...base, ...flags, defaultSwingMode: 'invalid', defaultTiltAngle: 95 }), [true, []]);
  }
  for (const defaultSwingMode of ['disabled', 'enabled', undefined]) {
    assert.deepEqual(slatConfiguration({ ...base, hasSwingMode: true, defaultSwingMode }), [true, []]);
  }
  for (const defaultTiltAngle of [-90, 0, 90, undefined]) {
    assert.deepEqual(slatConfiguration({ ...base, hasTiltAngle: true, defaultTiltAngle }), [true, []]);
  }
  for (const defaultTiltAngle of [-91, 91, 0.5, '45', null]) {
    assert.deepEqual(slatConfiguration({ ...base, hasTiltAngle: true, defaultTiltAngle }), [false, ['slat.defaultTiltAngle']]);
  }
  for (const defaultSwingMode of ['sometimes', true, null]) {
    assert.deepEqual(slatConfiguration({ ...base, hasSwingMode: true, defaultSwingMode }), [false, ['slat.defaultSwingMode']]);
  }
  assert.equal(new SlatConfiguration().hasSwingMode, false);
  assert.equal(new SlatConfiguration().hasTiltAngle, false);
});

test('non-boolean capability flags do not expose optional characteristics', (t) => {
  const accessory = slat(t, { hasSwingMode: 'true', hasTiltAngle: 'false' }).create();
  assert.deepEqual(presence(accessory), [false, false, false]);
  assert.equal(accessory.getCurrentSlatState(), CurrentSlatState.FIXED);
});

for (const flags of [{ hasSwingMode: true }, { hasTiltAngle: true }, { hasSwingMode: true, hasTiltAngle: true }]) {
  test(`non-stateful writes do not persist enabled capabilities ${JSON.stringify(flags)}`, async (t) => {
    const { existsSync } = await import('node:fs');
    const fixture = slat(t, flags, false);
    const accessory = fixture.create();
    if (flags.hasSwingMode) {
      await accessory.service.getCharacteristic(SwingMode).handleSetRequest(SwingMode.SWING_ENABLED);
    }
    if (flags.hasTiltAngle) {
      await accessory.service.getCharacteristic(TargetTiltAngle).handleSetRequest(60);
    }
    assert.equal(existsSync(fixture.storagePath), false);
    const restored = fixture.create();
    assert.equal(restored.getCurrentSlatState(), CurrentSlatState.FIXED);
    if (flags.hasTiltAngle) {
      assert.equal(restored.getCurrentTiltAngle(), 0);
    }
  });
}
