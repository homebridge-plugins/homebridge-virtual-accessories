import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { URL } from 'node:url';
import { Cron, scheduledJobs } from 'croner';
import { CronTriggerConfiguration } from '../dist/configuration/triggers/configurationCronTrigger.js';
import { hap, PlatformAccessory, VirtualAccessoriesPlatform } from './helpers/persistedAccessory.js';

const invalidPatterns = ['0 22-6 * * *', '*/0 * * * *'];
const goodDevice = {
  accessoryID: 'good-cron',
  accessoryName: 'Working schedule',
  accessoryType: 'sensor',
  sensor: { type: 'contact', trigger: 'cron' },
  cronTrigger: { pattern: '* * * * *', zoneId: 'UTC' },
};

test('runtime cron pattern matches the English UI schema', () => {
  const file = new URL('../config.schema.json', import.meta.url);
  const { schema } = JSON.parse(readFileSync(file, 'utf8'));
  const uiPattern = schema.properties.devices.items.properties.cronTrigger.properties.pattern.pattern;
  assert.equal(CronTriggerConfiguration.cronMinutesGranularityPattern, uiPattern);
});

test('runtime cron syntax is checked before Croner compatibility', (t) => {
  const validate = t.mock.method(Cron, 'validate', () => ({ valid: false, message: 'Test parser rejection' }));
  for (const pattern of [...invalidPatterns, '0 0 0 * * *']) {
    const configuration = new CronTriggerConfiguration();
    configuration.pattern = pattern;
    assert.deepEqual(configuration.isValid('cronTrigger'), [false, ['cronTrigger.pattern']], pattern);
  }
  assert.equal(validate.mock.callCount(), 0);

  const configuration = new CronTriggerConfiguration();
  configuration.pattern = '*/15 6-22 * * *';
  assert.deepEqual(configuration.isValid('cronTrigger'), [false, ['cronTrigger.pattern']]);
  assert.deepEqual(validate.mock.calls.map(call => call.arguments), [[configuration.pattern, { mode: '5-part' }]]);
});

test('cron configuration checks five-field patterns without creating a job', () => {
  const existingJobs = [...scheduledJobs];
  const patterns = [
    ...invalidPatterns.map(pattern => [pattern, false]),
    ['0 0 0 * * *', false],
    ['2027-01-01T00:00:00Z', false],
    ['* * * * *', true],
    ['*/15 6-22 * * *', true],
    ['0,30 9 * jan mon', true],
    ['5 8 1,15 * 1-5', true],
  ];
  for (const [pattern, expected] of patterns) {
    const configuration = new CronTriggerConfiguration();
    configuration.pattern = pattern;
    assert.deepEqual(configuration.isValid('cronTrigger'), [expected, expected ? [] : ['cronTrigger.pattern']], pattern);
  }
  assert.deepEqual(scheduledJobs, existingJobs);
});

for (const pattern of invalidPatterns) {
  test(`discovery skips ${pattern} before construction and registers the next accessory`, (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'virtual-accessory-cron-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const existingJobs = new Set(scheduledJobs);
    const newJobs = () => scheduledJobs.filter(job => !existingJobs.has(job));
    t.after(() => newJobs().forEach(job => job.stop()));

    const listeners = process.listeners('warning');
    const log = { info() {}, debug() {}, warn() {}, error: t.mock.fn() };
    const constructed = [];
    const api = {
      hap,
      on() {},
      user: { persistPath: () => directory },
      platformAccessory: class extends PlatformAccessory {
        constructor(...args) {
          super(...args);
          constructed.push(this.UUID);
        }
      },
      registerPlatformAccessories: t.mock.fn(),
    };
    const invalidDevice = {
      ...goodDevice,
      accessoryID: 'bad-cron',
      accessoryName: 'Broken schedule',
      cronTrigger: { ...goodDevice.cronTrigger, pattern },
    };
    const platform = new VirtualAccessoriesPlatform(log, {
      name: VirtualAccessoriesPlatform.platformName,
      devices: [invalidDevice, goodDevice],
    }, api);
    const addedListeners = process.listeners('warning').filter(listener => !listeners.includes(listener));
    t.after(() => addedListeners.forEach(listener => process.removeListener('warning', listener)));

    platform.discoverDevices();

    const goodUUID = hap.uuid.generate(goodDevice.accessoryID);
    assert.deepEqual(constructed, [goodUUID]);
    assert.equal(api.registerPlatformAccessories.mock.callCount(), 1);
    const [registered] = api.registerPlatformAccessories.mock.calls[0].arguments[2];
    assert.equal(registered.UUID, goodUUID);
    assert.deepEqual(newJobs().map(job => job.name), ['Schedule Cron Job  (Working schedule)']);
    assert.ok(log.error.mock.calls.some(call => call.arguments[0] === 'Invalid fields: cronTrigger.pattern'));
  });
}
