import { BinarySensor } from '../binarySensor.js';
import { SunEventsTriggerConfiguration } from '../../configuration/triggers/configurationSunEventsTrigger.js';
import { Trigger } from './trigger.js';
import { redacter, Utils } from '../../utils/utils.js';
import { Validatable } from '../../configuration/validatable.js';

import { Cron } from 'croner';
import { DateTimeFormatter, LocalDate, LocalDateTime, LocalTime, ZoneId } from '@js-joda/core';
import '@js-joda/timezone';
import { Type, deserialize } from 'typeserializer';
import 'reflect-metadata';

/**
 * SunEventsTrigger - Trigger implementation
 */
export class SunEventsTrigger extends Trigger {

  private SunTimesURL = (latitude: string, longitude: string, timezone: string, date: string): string =>
    `https://api.sunrisesunset.io/json?time_format=24&lat=${latitude}&lng=${longitude}&timezone=${timezone}&date=${date}`;

  private triggerCronJob?: Cron;
  private dataCronJob!: Cron;

  constructor(
    sensor: BinarySensor,
    name: string,
  ) {
    super(sensor, name);

    const triggerConfig: SunEventsTriggerConfiguration = this.sensorConfig.sunEventsTrigger;

    if (triggerConfig.isDisabled) {
      this.log.info(`[${this.accessoryName}] Sun Events trigger is disabled`);
      return;
    }

    const timezone: string = (triggerConfig.zoneId !== undefined) ? triggerConfig.zoneId : Intl.DateTimeFormat().resolvedOptions().timeZone;

    this.setupSunEvent(triggerConfig, timezone, sensor);

    // Data retrieval cron job

    const pattern: string = '1 0 * * *';    // Every day at 00:01 - one minute after midnight

    this.log.debug(`[${this.accessoryName}] Creating data cron job: pattern ${pattern}; timezone ${timezone}`);

    this.dataCronJob = new Cron(
      pattern,
      {
        name: `Fetch Sun Data Cron Job (${this.accessoryName})`,
        timezone: timezone,
        unref: true,
      },
      (async () => {
        this.log.debug(`[${this.accessoryName}] Matched cron job pattern for sun data fetch: '${pattern}'. Setting up event trigger.`);

        this.setupSunEvent(triggerConfig, timezone, sensor);

        this.displayNextRun(this.dataCronJob);
      }),
    );

    this.displayNextRun(this.dataCronJob);
  }

  private displayNextRun(
    cronJob: Cron,
  ) {
    const nextRun: Date | null = cronJob.nextRun();
    const nextRunTimestamp = (nextRun === null) ?
      'None scheduled' :
      `${nextRun.toString().split('.')[0]}; max count: ${cronJob.options.maxRuns}`;
    this.log.debug(`[${this.accessoryName}] Next "${cronJob.name}" run: ${nextRunTimestamp}`);
  }

  private async setupSunEvent(
    triggerConfig: SunEventsTriggerConfiguration,
    timezone: string,
    sensor: BinarySensor,
  ): Promise<void> {
    const today: string = LocalDate.now().toString();
    this.log.debug(`[${this.accessoryName}] Today: ${today}`);

    await this.getSunEventsData(triggerConfig.latitude, triggerConfig.longitude, timezone, today)
      .then(
        (async (response: SunEventsResponse | undefined) => {
          if (response !== undefined) {
            if (response.results.sun_status !== 'normal') {
              this.triggerCronJob?.stop();
              this.triggerCronJob = undefined;
            }
            else {
              await this.setupTriggerCron(triggerConfig.event, triggerConfig.offset, response.results, sensor);
            }
          }
        }),
      );
  }

  private async getSunEventsData(
    latitude: string,
    longitude: string,
    timezone: string,
    date: string,
  ): Promise<SunEventsResponse | undefined> {
    let response: SunEventsResponse | undefined;

    const url: string = this.SunTimesURL(latitude, longitude, timezone, date);
    const request = new Request(url, { method: 'GET' });
    this.log.debug(`[${this.accessoryName}] Requesting sunrise/sunset data from: ${(Utils.redactUrl(url, redacter))}`);

    const maxAttempts: number = 5;
    const waitMinutes: number = 2;
    // Attempts over 30 minutes
    // Backoff / retry schedule:
    // 1 * 2 = 2 mins   / :00 + 2 mins = :02
    // 2 * 2 = 4 mins   / :02 + 4 mins = :06
    // 3 * 2 = 6 mins   / :06 + 6 mins = :12
    // 4 * 2 = 8 mins   / :12 + 8 mins = :20
    // 5 * 2 = 10 mins  / :20 + 10 mins = :30

    let dataResponse: string | undefined;
    let gaveUp: boolean = false;

    let attempts: number = 0;
    let dataFetchResponse: globalThis.Response | undefined;
    do {
      try {
        dataFetchResponse = await fetch(request);
      }
      catch (error) {
        this.log.error(`[${this.accessoryName}] Failed getting sunrise/sunset data: ${JSON.stringify(error)}`);
      }

      if (dataFetchResponse === undefined || !dataFetchResponse.ok) {
        this.log.error(`[${this.accessoryName}] Error fetching sunrise/sunset data. Response status: ${dataFetchResponse?.status}`);
        attempts++;

        const baseErrorMsg: string = `Failed ${attempts} of ${maxAttempts} attempts.`;

        if (attempts === maxAttempts) {
          gaveUp = true;
          this.log.error(`[${this.accessoryName}] ${baseErrorMsg} Giving up`);
        }
        else {
          const backoffMinutes: number = (attempts * waitMinutes);
          this.log.error(`[${this.accessoryName}] ${baseErrorMsg} Waiting ${backoffMinutes} minutes until next attempt`);
          await Utils.delay(backoffMinutes * 60 * 1000, this.accessoryName, this.log);
        }
      }
    } while ((dataFetchResponse === undefined || !dataFetchResponse.ok) && attempts < maxAttempts);

    if (!gaveUp) {
      try {
        dataResponse = await dataFetchResponse!.text();
        this.log.debug(`[${this.accessoryName}] Fetched sunrise/sunset data: ${(dataResponse)}`);

        response = this.desrializeSunEventsResponse(dataResponse);
      }
      catch(error) {
        this.log.error(`[${this.accessoryName}] Error fetching response data: ${JSON.stringify(error)}`);
      }
    }

    return response;
  }

  private desrializeSunEventsResponse(
    dataResponse: string,
  ): SunEventsResponse | undefined {
    let response: SunEventsResponse | undefined;

    try {
      const deserializedResponse: unknown = deserialize(dataResponse, SunEventsResponse);
      if (!(deserializedResponse instanceof SunEventsResponse)) {
        this.log.error(`[${this.accessoryName}] Invalid sunrise/sunset response fields: response`);
        return undefined;
      }

      const [isValid, errorFields] = deserializedResponse.isValid('response');
      if (!isValid) {
        this.log.error(`[${this.accessoryName}] Invalid sunrise/sunset response fields: ${errorFields.join(', ')}`);
        return undefined;
      }

      response = deserializedResponse;
    }
    catch (error) {
      this.log.error(`[${this.accessoryName}] Error deserializing response data: ${JSON.stringify(error)}`);
      this.log.debug(`[${this.accessoryName}] Response data: ${response}`);
    }

    return response;
  }

  private async setupTriggerCron(
    event: string,
    offset: number,
    dailyDetails: DailyDetails,
    sensor: BinarySensor,
  ): Promise<void> {
    let eventTime: string;
    switch (event) {
    case 'sunrise':
      eventTime = dailyDetails.sunrise as string;
      break;
    case 'sunset':
      eventTime = dailyDetails.sunset as string;
      break;
    case 'goldenhour':
      eventTime = dailyDetails.golden_hour as string;
      break;
    default:
      this.log.error(`[${this.accessoryName}] Error creating sunrise/sunset trigger. Invalid event: ${event}`);
      return;
    }

    let cronRunTimestamp: string = `${dailyDetails.date}T${eventTime}`;
    this.log.debug(`[${this.accessoryName}] Cron run timestamp: ${cronRunTimestamp}; offset: ${offset} minutes`);
    if (offset !== 0) {
      cronRunTimestamp = this.addOffset(cronRunTimestamp, offset);
    }
    const runTimezone: string = dailyDetails.timezone;
    this.log.debug(`[${this.accessoryName}] Creating cron for: event ${event}; timestamp: ${cronRunTimestamp}; timezone: ${runTimezone}`);

    // Hardcode reset delay
    const resetDelayMillis: number = 3 * 1000;     // 3 second reset delay

    // Just in case
    if (this.triggerCronJob !== undefined) {
      this.triggerCronJob.stop();
    }

    this.triggerCronJob = new Cron(
      cronRunTimestamp,
      {
        name: `Sun Events Cron Job (${this.accessoryName})`,
        maxRuns: 1,
        timezone: runTimezone,
        unref: true,
      },
      (async () => {
        const now = Utils.now().toString();
        this.log.debug(`[${this.accessoryName}] Now ${now} matched event time '${cronRunTimestamp}'. Triggering sensor`);

        sensor.triggerSensorState(BinarySensor.TRIGGERED, this);
        await Utils.delay(resetDelayMillis, this.accessoryName, this.log);
        sensor.triggerSensorState(BinarySensor.NORMAL, this);
      }),
    );

    this.displayNextRun(this.triggerCronJob);
  }

  private addOffset(datetime: string, offset: number): string {
    const offsetDateTime: string = LocalDateTime.parse(datetime).plusMinutes(offset).format(DateTimeFormatter.ISO_DATE_TIME);
    return offsetDateTime;
  }
}

class DailyDetails implements Validatable {

  date!: string;
  sunrise!: string | null;
  sunset!: string | null;
  // first_light!: string;
  // last_light!: string;
  // dawn!: string;
  // dusk!: string;
  // solar_noon!: string;
  golden_hour!: string | null;
  // day_length!: string;
  timezone!: string;
  // utc_offset!: string;
  sun_status!: string;

  isValid(prefix: string): [boolean, string[]] {
    const errorFields: string[] = [];

    if (!DailyDetails.isValidDate(this.date)) {
      errorFields.push(`${prefix}.date`);
    }

    if (typeof this.timezone !== 'string' || !ZoneId.getAvailableZoneIds().includes(this.timezone)) {
      errorFields.push(`${prefix}.timezone`);
    }

    const isPolar = this.sun_status === 'midnight_sun' || this.sun_status === 'polar_night';
    if (this.sun_status !== 'normal' && !isPolar) {
      errorFields.push(`${prefix}.sun_status`);
    }
    for (const field of ['sunrise', 'sunset', 'golden_hour'] as const) {
      const time = this[field];
      if (isPolar && (time === null)) {
        continue;
      }
      if (!DailyDetails.isValidTime(time)) {
        errorFields.push(`${prefix}.${field}`);
      }
    }

    return [errorFields.length === 0, errorFields];
  }

  private static isValidDate(date: unknown): boolean {
    if (typeof date !== 'string') {
      return false;
    }

    try {
      LocalDate.parse(date);
      return true;
    }
    catch {
      return false;
    }
  }

  private static isValidTime(time: unknown): boolean {
    if (typeof time !== 'string') {
      return false;
    }

    try {
      LocalTime.parse(time);
      return true;
    }
    catch {
      return false;
    }
  }
}

class SunEventsResponse implements Validatable {

  static readonly OK: string = 'OK';

  @Type(DailyDetails)
    results!: DailyDetails;

  status!: string;

  isValid(prefix: string): [boolean, string[]] {
    const errorFields: string[] = [];

    if (this.status !== SunEventsResponse.OK) {
      errorFields.push(`${prefix}.status`);
    }

    if (this.results instanceof DailyDetails) {
      const [, resultErrors] = this.results.isValid(`${prefix}.results`);
      errorFields.push(...resultErrors);
    }
    else {
      errorFields.push(`${prefix}.results`);
    }

    return [errorFields.length === 0, errorFields];
  }
}
