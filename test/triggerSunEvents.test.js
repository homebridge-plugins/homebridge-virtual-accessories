import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { URL } from 'node:url';
import { scheduledJobs } from 'croner';
// Initialize Homebridge's accessory graph before importing the trigger directly.
await import('./helpers/persistedAccessory.js');
const { SunEventsTrigger } = await import('../dist/sensors/triggers/triggerSunEvents.js');
const { Utils } = await import('../dist/utils/utils.js');

const accessoryName = 'Porch sun sensor';
const date = '2030-07-01';
const validResults = {
  date,
  sunrise: '06:12:45',
  sunset: '20:04:17',
  golden_hour: '19:28:31',
  timezone: 'America/New_York',
  sun_status: 'normal',
};
const validRun = '2030-07-01T10:27:45.000Z';
const polarStatuses = ['midnight_sun', 'polar_night'];

function apiResponse(results = validResults, status = 'OK') {
  return new globalThis.Response(JSON.stringify({ status, results }));
}

function polarResults(status) {
  return { ...validResults, sun_status: status, sunrise: null, sunset: null, golden_hour: null };
}

function fixture(t, fetchResponse, offset = 15) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-07-01T00:00:00Z') });
  const existingJobs = new Set(scheduledJobs);
  t.after(() => scheduledJobs.filter(job => !existingJobs.has(job)).forEach(job => job.stop()));
  const fetchMock = t.mock.method(globalThis, 'fetch', fetchResponse);
  const log = { debug: t.mock.fn(), error: t.mock.fn() };

  new SunEventsTrigger({
    accessoryConfiguration: {
      accessoryName,
      sunEventsTrigger: { event: 'sunrise', offset, zoneId: 'UTC', latitude: '10.123', longitude: '-20.456' },
    },
    platform: { log },
  }, 'sunevents');

  const dailyJob = scheduledJobs.find(job => job.name === `Fetch Sun Data Cron Job (${accessoryName})`);
  return {
    fetchMock,
    dailyJob,
    async refresh() {
      await dailyJob.trigger();
      await setImmediate();
    },
    eventJob: () => scheduledJobs.find(job => job.name === `Sun Events Cron Job (${accessoryName})`),
    errors: () => log.error.mock.calls.map(call => call.arguments[0]),
  };
}

test('body read failures at startup and during updates are handled and the next update recovers', async (t) => {
  const { refresh, eventJob, errors, fetchMock } = fixture(t, async request => ({
    ok: true,
    async text() { throw new Error(`Body failed for ${request.url}`); },
  }));
  await setImmediate();
  assert.equal(eventJob(), undefined);
  assert.equal(errors().length, 1);
  assert.match(errors()[0], /\[Porch sun sensor\].*Error fetching response data/);

  await refresh();
  assert.equal(eventJob(), undefined);
  assert.equal(errors().length, 2);
  assert.equal(errors()[1], errors()[0]);

  fetchMock.mock.mockImplementation(async () => apiResponse());
  await refresh();
  assert.equal(fetchMock.mock.callCount(), 3);
  assert.ok(fetchMock.mock.calls.every(call => new URL(call.arguments[0].url).searchParams.get('timezone') === 'UTC'));
  assert.equal(eventJob().nextRun().toISOString(), validRun);
  assert.equal(eventJob().options.maxRuns, 1);
  assert.equal(errors().length, 2);
});

const malformedResponses = [
  ['invalid JSON', () => new globalThis.Response('invalid JSON'), /Error deserializing response data/],
  ['invalid response status', () => apiResponse(validResults, 'ERROR'), /response\.status$/],
  ['missing results', () => new globalThis.Response('{"status":"OK"}'), /response\.results$/],
  ['missing sun status', () => apiResponse({ ...validResults, sun_status: undefined }), /response\.results\.sun_status$/],
  ['invalid sun status', () => apiResponse({ ...validResults, sun_status: 'NORMAL' }), /response\.results\.sun_status$/],
  ['missing date', () => apiResponse({ ...validResults, date: undefined }), /response\.results\.date$/],
  ['invalid date', () => apiResponse({ ...validResults, date: '2030-02-30' }), /response\.results\.date$/],
  ['missing sunrise', () => apiResponse({ ...validResults, sunrise: undefined }), /response\.results\.sunrise$/],
  ['invalid sunset', () => apiResponse({ ...validResults, sunset: '25:00:00' }), /response\.results\.sunset$/],
  ['null golden hour on a normal day', () => apiResponse({ ...validResults, golden_hour: null }), /response\.results\.golden_hour$/],
  ['invalid time on a polar day', () => apiResponse({ ...polarResults('polar_night'), sunset: 'wrong' }), /response\.results\.sunset$/],
  ['missing timezone', () => apiResponse({ ...validResults, timezone: undefined }), /response\.results\.timezone$/],
  ['null timezone', () => apiResponse({ ...validResults, timezone: null }), /response\.results\.timezone$/],
  ['numeric timezone', () => apiResponse({ ...validResults, timezone: 123 }), /response\.results\.timezone$/],
  ['invalid timezone string', () => apiResponse({ ...validResults, timezone: 'Invalid/Zone' }), /response\.results\.timezone$/],
];

for (const status of polarStatuses) {
  for (const field of ['sunrise', 'sunset', 'golden_hour']) {
    malformedResponses.push([
      `missing ${field} on a ${status} day`,
      () => apiResponse({ ...polarResults(status), [field]: undefined }),
      new RegExp(`response\\.results\\.${field}$`),
    ]);
  }
}

for (const [label, response, expectedError] of malformedResponses) {
  test(`a response with ${label} logs one error and the daily update schedules the event`, async (t) => {
    const { refresh, eventJob, errors, fetchMock } = fixture(t, async () => response(), 0);
    await setImmediate();
    assert.equal(eventJob(), undefined);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], expectedError);

    fetchMock.mock.mockImplementation(async () => apiResponse());
    await refresh();
    assert.equal(eventJob().nextRun().toISOString(), '2030-07-01T10:12:45.000Z');
    assert.equal(errors().length, 1);
  });
}

for (const status of polarStatuses) {
  test(`${status} clears the one-shot job and allows the next normal update to schedule`, async (t) => {
    const { dailyJob, refresh, eventJob, errors, fetchMock } = fixture(t, async () => apiResponse());
    await setImmediate();
    assert.equal(eventJob().nextRun().toISOString(), validRun);

    fetchMock.mock.mockImplementation(async () => apiResponse(polarResults(status)));
    await refresh();
    assert.equal(eventJob(), undefined);
    assert.ok(dailyJob.nextRun());
    assert.deepEqual(errors(), []);

    fetchMock.mock.mockImplementation(async () => apiResponse({ ...validResults, sunrise: '06:13:45' }));
    await refresh();
    assert.equal(eventJob().nextRun().toISOString(), '2030-07-01T10:28:45.000Z');
    assert.deepEqual(errors(), []);
  });
}

test('fetch and HTTP failures retain the retry backoff and daily recovery', async (t) => {
  const delay = t.mock.method(Utils, 'delay', async () => {});
  let attempts = 0;
  const { refresh, eventJob, errors, fetchMock } = fixture(t, async () => {
    if (++attempts === 1) {
      throw new Error('Transport failure');
    }
    return new globalThis.Response(null, { status: 503 });
  });
  await setImmediate();

  assert.equal(eventJob(), undefined);
  assert.equal(fetchMock.mock.callCount(), 5);
  assert.deepEqual(delay.mock.calls.map(call => call.arguments[0]), [120_000, 240_000, 360_000, 480_000]);
  const retryErrors = errors();
  assert.match(retryErrors[0], /Failed getting sunrise\/sunset data/);
  assert.match(retryErrors.at(-1), /Failed 5 of 5 attempts\. Giving up/);

  fetchMock.mock.mockImplementation(async () => apiResponse());
  await refresh();
  assert.equal(eventJob().nextRun().toISOString(), validRun);
  assert.deepEqual(errors(), retryErrors);
});
