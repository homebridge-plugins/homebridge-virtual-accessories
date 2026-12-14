import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { hap, persistedAccessory } from './helpers/persistedAccessory.js';

const { WindowCovering } = await import('../dist/accessories/virtualAccessoryWindowCovering.js');
const { WindowCoveringConfiguration } = await import('../dist/configuration/accessories/configurationWindowCovering.js');
const { Utils } = await import('../dist/utils/utils.js');
const { AccessoryConfiguration } = await import('../dist/configuration/configurationAccessory.js');
const { deserialize } = await import('typeserializer');
const {
  CurrentPosition,
  TargetPosition,
  CurrentHorizontalTiltAngle,
  TargetHorizontalTiltAngle,
  CurrentVerticalTiltAngle,
  TargetVerticalTiltAngle,
} = hap.Characteristic;

const TILT_CHARACTERISTICS = [CurrentHorizontalTiltAngle, TargetHorizontalTiltAngle, CurrentVerticalTiltAngle, TargetVerticalTiltAngle];

function windowCovering(t, windowCoveringConfiguration = {}, accessoryIsStateful = true) {
  const fixture = persistedAccessory(t, WindowCovering, {
    accessoryType: 'windowcovering',
    accessoryIsStateful,
    windowCovering: { defaultState: 'closed', transitionDuration: 1, ...windowCoveringConfiguration },
  });
  const create = fixture.create;
  fixture.create = () => {
    const covering = create();
    t.after(() => covering.transitionTimer.stop());
    return covering;
  };
  return fixture;
}

function hasCharacteristics(covering) {
  return TILT_CHARACTERISTICS.map(characteristic => covering.service.testCharacteristic(characteristic));
}

test('window covering without tilt exposes no tilt characteristics and persists only position', async (t) => {
  const fixture = windowCovering(t);
  const covering = fixture.create();

  assert.deepEqual(hasCharacteristics(covering), [false, false, false, false]);

  covering.saveState();
  assert.deepEqual(fixture.readState(), { Position: 0 });
});

test('window covering exposes only the configured tilt axis with its default angle', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, defaultHorizontalTiltAngle: 45 });
  const covering = fixture.create();

  assert.deepEqual(hasCharacteristics(covering), [true, true, false, false]);
  assert.equal(covering.getCurrentHorizontalTiltAngle(), 45);
  assert.equal(covering.getTargetHorizontalTiltAngle(), 45);
});

test('window covering tilt defaults to 0 degrees when no default angle is configured', async (t) => {
  const fixture = windowCovering(t, { hasVerticalTilt: true });
  const covering = fixture.create();

  assert.deepEqual(hasCharacteristics(covering), [false, false, true, true]);
  assert.equal(covering.getCurrentVerticalTiltAngle(), 0);
  assert.equal(covering.getTargetVerticalTiltAngle(), 0);
});

test('setting a target tilt angle moves the current angle and survives a restart', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, hasVerticalTilt: true });
  const covering = fixture.create();

  await covering.service.getCharacteristic(TargetHorizontalTiltAngle).handleSetRequest(-30);
  await covering.service.getCharacteristic(TargetVerticalTiltAngle).handleSetRequest(60);

  assert.equal(covering.getCurrentHorizontalTiltAngle(), -30);
  assert.equal(covering.getCurrentVerticalTiltAngle(), 60);
  assert.deepEqual(fixture.readState(), { Position: 0, HorizontalTiltAngle: -30, VerticalTiltAngle: 60 });

  const restored = fixture.create();
  assert.equal(restored.getCurrentHorizontalTiltAngle(), -30);
  assert.equal(restored.getTargetHorizontalTiltAngle(), -30);
  assert.equal(restored.getCurrentVerticalTiltAngle(), 60);
  assert.equal(restored.getTargetVerticalTiltAngle(), 60);
});

test('non-stateful window covering ignores stored tilt angles', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, defaultHorizontalTiltAngle: 10 }, false);
  fixture.writeState({ Position: 0, HorizontalTiltAngle: -45 });

  const covering = fixture.create();
  assert.equal(covering.getCurrentHorizontalTiltAngle(), 10);
});

test('cached window covering drops tilt characteristics once tilt is disabled', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, hasVerticalTilt: true });
  const covering = fixture.create();
  assert.deepEqual(hasCharacteristics(covering), [true, true, true, true]);

  const configuration = { ...fixture.config, windowCovering: { ...fixture.config.windowCovering, hasHorizontalTilt: false, hasVerticalTilt: false } };
  const restored = new WindowCovering(covering.platform, covering.accessory, configuration);
  t.after(() => restored.transitionTimer.stop());

  assert.equal(restored.service, covering.service);
  assert.deepEqual(hasCharacteristics(restored), [false, false, false, false]);
});

test('cached window covering keeps a still-enabled tilt axis working after the other is disabled', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, hasVerticalTilt: true });
  const covering = fixture.create();

  const configuration = { ...fixture.config, windowCovering: { ...fixture.config.windowCovering, hasVerticalTilt: false } };
  const restored = new WindowCovering(covering.platform, covering.accessory, configuration);
  t.after(() => restored.transitionTimer.stop());

  assert.deepEqual(hasCharacteristics(restored), [true, true, false, false]);

  await restored.service.getCharacteristic(TargetHorizontalTiltAngle).handleSetRequest(20);
  assert.equal(restored.getCurrentHorizontalTiltAngle(), 20);
  assert.deepEqual(fixture.readState(), { Position: 0, HorizontalTiltAngle: 20 });
});

test('tilt angles must be whole degrees from -90 to 90', () => {
  for (const angle of [-90, -45, 0, 45, 90]) {
    assert.equal(Utils.isTiltAngle(angle), true, `${angle}`);
  }
  for (const angle of [-91, 91, 45.5, NaN]) {
    assert.equal(Utils.isTiltAngle(angle), false, `${angle}`);
  }
});

function windowCoveringConfiguration(fields) {
  return Object.assign(new WindowCoveringConfiguration(), { defaultState: 'closed', ...fields }).isValid('windowCovering');
}

test('window covering validates default tilt angles only for enabled axes', () => {
  assert.deepEqual(windowCoveringConfiguration({ hasHorizontalTilt: true, defaultHorizontalTiltAngle: 45 }), [true, []]);
  assert.deepEqual(windowCoveringConfiguration({ hasHorizontalTilt: true }), [true, []]);

  assert.deepEqual(
    windowCoveringConfiguration({ hasHorizontalTilt: true, defaultHorizontalTiltAngle: 91, hasVerticalTilt: true, defaultVerticalTiltAngle: -91 }),
    [false, ['windowCovering.defaultHorizontalTiltAngle', 'windowCovering.defaultVerticalTiltAngle']],
  );

  // A stale default on a disabled axis is ignored
  assert.deepEqual(windowCoveringConfiguration({ hasVerticalTilt: false, defaultVerticalTiltAngle: 180 }), [true, []]);
});

test('tilting while the blinds move keeps the last completed position across a restart', async (t) => {
  const fixture = windowCovering(t, { transitionDuration: 10, hasHorizontalTilt: true });
  const covering = fixture.create();
  covering.saveState();
  assert.deepEqual(fixture.readState(), { Position: 0, HorizontalTiltAngle: 0 });

  // Start opening, read an interim position, then tilt before the move completes
  await covering.service.getCharacteristic(TargetPosition).handleSetRequest(100);
  await delay(300);
  const interimPosition = await covering.service.getCharacteristic(CurrentPosition).handleGetRequest();
  assert.ok(interimPosition > 0 && interimPosition < 100, `interim position ${interimPosition}`);
  await covering.service.getCharacteristic(TargetHorizontalTiltAngle).handleSetRequest(25);

  assert.deepEqual(fixture.readState(), { Position: 0, HorizontalTiltAngle: 25 });

  const restored = fixture.create();
  assert.equal(restored.getCurrentPosition(), 0);
  assert.equal(restored.getCurrentHorizontalTiltAngle(), 25);
});

test('the position is persisted with the tilt once the move completes', async (t) => {
  const fixture = windowCovering(t, { transitionDuration: 1, hasHorizontalTilt: true });
  const covering = fixture.create();

  await covering.service.getCharacteristic(TargetHorizontalTiltAngle).handleSetRequest(-20);
  await covering.service.getCharacteristic(TargetPosition).handleSetRequest(100);
  await delay(1500);

  assert.deepEqual(fixture.readState(), { Position: 100, HorizontalTiltAngle: -20 });
});

test('a tilt write is announced once, by HAP, for the controller that made it', async (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: true, hasVerticalTilt: true });
  const covering = fixture.create();
  const controller = { id: 'controller' };

  for (const characteristic of [TargetHorizontalTiltAngle, TargetVerticalTiltAngle]) {
    const target = covering.service.getCharacteristic(characteristic);
    const originators = [];
    target.on('change', change => originators.push(change.originator));

    await target.handleSetRequest(40, controller);

    assert.deepEqual(originators, [controller]);
    assert.equal(target.value, 40);
  }
  assert.equal(covering.getCurrentHorizontalTiltAngle(), 40);
  assert.equal(covering.getCurrentVerticalTiltAngle(), 40);
  assert.deepEqual(fixture.readState(), { Position: 0, HorizontalTiltAngle: 40, VerticalTiltAngle: 40 });
});

test('tilt flags must be booleans in the deserialized config', () => {
  const validate = windowCovering => deserialize(JSON.stringify({
    accessoryID: '1234567',
    accessoryName: 'Test accessory',
    accessoryType: 'windowcovering',
    windowCovering: { defaultState: 'closed', ...windowCovering },
  }), AccessoryConfiguration).isValid();

  assert.deepEqual(validate({ hasHorizontalTilt: true, hasVerticalTilt: false }), [true, []]);
  assert.deepEqual(validate({}), [true, []]);
  assert.deepEqual(validate({ hasHorizontalTilt: 'false' }), [false, ['windowCovering.hasHorizontalTilt']]);
  assert.deepEqual(validate({ hasVerticalTilt: 'true' }), [false, ['windowCovering.hasVerticalTilt']]);
});

test('a non-boolean tilt flag does not enable tilt', (t) => {
  const fixture = windowCovering(t, { hasHorizontalTilt: 'false', hasVerticalTilt: 'true' });
  const covering = fixture.create();

  assert.deepEqual(hasCharacteristics(covering), [false, false, false, false]);
});

for (const [label, flags] of [
  ['horizontal', { hasHorizontalTilt: true, hasVerticalTilt: false }],
  ['vertical', { hasHorizontalTilt: false, hasVerticalTilt: true }],
  ['both', { hasHorizontalTilt: true, hasVerticalTilt: true }],
]) {
  for (const stateful of [false, true]) {
    test(`cached ${label} tilt initialization does not invoke stale write handlers (${stateful ? 'stateful' : 'non-stateful'})`, async (t) => {
      const fixture = windowCovering(t, {
        hasHorizontalTilt: true, hasVerticalTilt: true,
        defaultHorizontalTiltAngle: 10, defaultVerticalTiltAngle: -10,
      }, stateful);
      const covering = fixture.create();
      await covering.service.getCharacteristic(TargetHorizontalTiltAngle).handleSetRequest(35);
      await covering.service.getCharacteristic(TargetVerticalTiltAngle).handleSetRequest(-45);

      let staleWrites = 0;
      for (const characteristic of [TargetHorizontalTiltAngle, TargetVerticalTiltAngle]) {
        covering.service.getCharacteristic(characteristic).onSet(() => { staleWrites++; });
      }
      const configuration = {
        ...fixture.config,
        windowCovering: { ...fixture.config.windowCovering, ...flags, defaultHorizontalTiltAngle: 20, defaultVerticalTiltAngle: -20 },
      };
      const restored = new WindowCovering(covering.platform, covering.accessory, configuration);
      t.after(() => restored.transitionTimer.stop());
      await delay(0);

      assert.equal(staleWrites, 0, 'initialization must not dispatch cached tilt write handlers');
      assert.equal(restored.service, covering.service);
      assert.deepEqual(hasCharacteristics(restored), [flags.hasHorizontalTilt, flags.hasHorizontalTilt, flags.hasVerticalTilt, flags.hasVerticalTilt]);
      const controller = { id: 'cached-controller' };
      for (const [enabled, current, target, initial, value] of [
        [flags.hasHorizontalTilt, CurrentHorizontalTiltAngle, TargetHorizontalTiltAngle, stateful ? 35 : 20, 55],
        [flags.hasVerticalTilt, CurrentVerticalTiltAngle, TargetVerticalTiltAngle, stateful ? -45 : -20, -55],
      ]) {
        if (!enabled) {
          continue;
        }
        assert.equal(restored.service.getCharacteristic(current).value, initial);
        const written = restored.service.getCharacteristic(target);
        assert.equal(written.value, initial);
        const originators = [];
        written.on('change', change => originators.push(change.originator));
        await written.handleSetRequest(value, controller);
        assert.deepEqual(originators, [controller], 'HAP announces each incoming write once');
        assert.equal(restored.service.getCharacteristic(current).value, value);
      }
      assert.equal(staleWrites, 0, 'replacement handlers must serve subsequent tilt writes');
      if (stateful) {
        assert.deepEqual(fixture.readState(), {
          Position: 0,
          ...(flags.hasHorizontalTilt ? { HorizontalTiltAngle: 55 } : {}),
          ...(flags.hasVerticalTilt ? { VerticalTiltAngle: -55 } : {}),
        });
      }
    });
  }
}
