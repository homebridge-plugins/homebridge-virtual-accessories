import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { hap, PlatformAccessory, VirtualAccessoriesPlatform } from './helpers/persistedAccessory.js';

const { AccessoryFactory } = await import('../dist/accessoryFactory.js');
const { redacter } = await import('../dist/utils/utils.js');

test('redacter masks coordinate fields in nested objects and arrays without mutating the input', () => {
  const coordinates = Object.freeze({ latitude: 44.123456789, longitude: '-105.987654321', label: 'Garden' });
  const configuration = Object.freeze({
    latitude: '41.246813579',
    location: Object.freeze({ stations: Object.freeze([coordinates]), lat: 41.246813579, lng: -105.987654321, zoneId: 'UTC' }),
  });

  assert.deepEqual(JSON.parse(JSON.stringify(configuration, redacter)), {
    latitude: 'XXXXX',
    location: { stations: [{ latitude: 'XXXXX', longitude: 'XXXXX', label: 'Garden' }], lat: 'XXXXX', lng: 'XXXXX', zoneId: 'UTC' },
  });
  assert.equal(configuration.latitude, '41.246813579');
  assert.equal(configuration.location.lat, 41.246813579);
  assert.equal(configuration.location.lng, -105.987654321);
  assert.deepEqual(configuration.location.stations[0], { latitude: 44.123456789, longitude: '-105.987654321', label: 'Garden' });
});

test('discovery masks coordinates in configuration logs and passes the original values to the accessory', (t) => {
  const latitude = '44.123456789';
  const longitude = '-105.987654321';
  const invalidLatitude = '94.135792468';
  const sunEventsTrigger = Object.freeze({ event: 'sunrise', zoneId: 'UTC', latitude, longitude, isDisabled: true });
  const device = Object.freeze({
    accessoryID: 'garden-sun',
    accessoryName: 'Garden sun sensor',
    accessoryType: 'sensor',
    sensor: { type: 'contact', trigger: 'sunevents' },
    sunEventsTrigger,
  });
  const invalidDevice = {
    ...device,
    accessoryID: 'invalid-sun',
    accessoryName: 'Invalid sun sensor',
    sunEventsTrigger: { ...sunEventsTrigger, latitude: invalidLatitude },
  };
  const duplicateDevice = { ...device, accessoryName: 'Duplicate sun sensor' };
  const devices = [device, invalidDevice, duplicateDevice];

  const log = { debug: t.mock.fn(), error: t.mock.fn(), info() {}, warn() {} };
  const createAccessory = t.mock.method(AccessoryFactory, 'createVirtualAccessory');
  const directory = mkdtempSync(join(tmpdir(), 'virtual-accessory-coordinate-logging-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const listeners = process.listeners('warning');
  const platform = new VirtualAccessoriesPlatform(log, {
    name: VirtualAccessoriesPlatform.platformName,
    devices,
    sensorServer: { enabled: true, port: 'invalid-port', latitude, longitude },
  }, {
    hap,
    on() {},
    user: { persistPath: () => directory },
    platformAccessory: PlatformAccessory,
    registerPlatformAccessories: t.mock.fn(),
  });
  const addedListeners = process.listeners('warning').filter(listener => !listeners.includes(listener));
  t.after(() => addedListeners.forEach(listener => process.removeListener('warning', listener)));

  platform.discoverDevices();

  const debugLogs = log.debug.mock.calls.map(call => call.arguments[0]);
  const errors = log.error.mock.calls.map(call => call.arguments[0]);
  for (const message of [...debugLogs, ...errors]) {
    for (const coordinate of [latitude, longitude, invalidLatitude]) {
      assert.ok(!message.includes(coordinate), message);
    }
  }

  function loggedConfiguration(messages, prefix) {
    const message = messages.find(line => line.startsWith(prefix));
    assert.ok(message, prefix);
    return JSON.parse(message.slice(prefix.length));
  }

  const [configured, invalid, duplicate] = loggedConfiguration(debugLogs, 'Found 3 configured accessories: ');
  const [deserialized] = loggedConfiguration(debugLogs, 'Deserialized accessories: ');
  const checkedConfigurations = [
    [configured, 'Garden sun sensor'],
    [invalid, 'Invalid sun sensor'],
    [duplicate, 'Duplicate sun sensor'],
    [deserialized, 'Garden sun sensor'],
    [loggedConfiguration(debugLogs, 'Deserialized accessory: '), 'Garden sun sensor'],
    [loggedConfiguration(debugLogs, 'Configuration is valid: '), 'Garden sun sensor'],
    [loggedConfiguration(errors, 'Found accessory with duplicate ID: '), 'Duplicate sun sensor'],
    [loggedConfiguration(errors, 'Skipping accessory. Configuration is invalid: '), 'Invalid sun sensor'],
  ];
  for (const [configuration, name] of checkedConfigurations) {
    assert.equal(configuration.accessoryName, name);
    const { event, zoneId, latitude, longitude } = configuration.sunEventsTrigger;
    assert.deepEqual({ event, zoneId, latitude, longitude }, { event: 'sunrise', zoneId: 'UTC', latitude: 'XXXXX', longitude: 'XXXXX' }, name);
  }
  assert.ok(errors.includes('Invalid fields: sunEventsTrigger.latitude'));
  const server = loggedConfiguration(errors, 'Sensor Server configuration is invalid: ');
  assert.equal(server.port, 'invalid-port');
  assert.equal(server.latitude, 'XXXXX');
  assert.equal(server.longitude, 'XXXXX');

  assert.equal(createAccessory.mock.callCount(), 1);
  const actualTriggerConfig = createAccessory.mock.calls[0].result.accessoryConfiguration.sunEventsTrigger;
  assert.equal(actualTriggerConfig.latitude, latitude);
  assert.equal(actualTriggerConfig.longitude, longitude);
  assert.deepEqual(platform.config.devices, [device, invalidDevice, duplicateDevice]);
  assert.equal(device.sunEventsTrigger.latitude, latitude);
  assert.equal(device.sunEventsTrigger.longitude, longitude);
  assert.equal(invalidDevice.sunEventsTrigger.latitude, invalidLatitude);
});
