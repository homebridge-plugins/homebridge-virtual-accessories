/* eslint-disable curly */

import { Validatable } from '../validatable.js';

import { Utils } from '../../utils/utils.js';

import { LocalDateTime, ZoneId } from '@js-joda/core';
import '@js-joda/timezone';
import { Cron } from 'croner';

/**
 * 
 */
export class CronTriggerConfiguration implements Validatable {
  pattern!: string;
  zoneId!: string;
  startDateTime!: string;
  endDateTime!: string;
  disableTriggerEventLogging: boolean = false;
  isDisabled: boolean = false;

  // 5: minutes granularity
  // 6: seconds granularity
  // Keep this pattern in sync with config.schema.json.
  // eslint-disable-next-line max-len
  private static cronMinutesGranularityPattern = '^(?![\\s\\S]*/0+(?!\\d))(?!(?:[\\s\\S]*\\D)?(?:0?1-(?:0?[0-0])|0?2-(?:0?[0-1])|0?3-(?:0?[0-2])|0?4-(?:0?[0-3])|0?5-(?:0?[0-4])|0?6-(?:0?[0-5])|0?7-(?:0?[0-6])|0?8-(?:0?[0-7])|0?9-(?:0?[0-8])|10-(?:0?[0-9])|11-(?:0?[0-9]|1[0-0])|12-(?:0?[0-9]|1[0-1])|13-(?:0?[0-9]|1[0-2])|14-(?:0?[0-9]|1[0-3])|15-(?:0?[0-9]|1[0-4])|16-(?:0?[0-9]|1[0-5])|17-(?:0?[0-9]|1[0-6])|18-(?:0?[0-9]|1[0-7])|19-(?:0?[0-9]|1[0-8])|20-(?:0?[0-9]|1[0-9])|21-(?:0?[0-9]|1[0-9]|2[0-0])|22-(?:0?[0-9]|1[0-9]|2[0-1])|23-(?:0?[0-9]|1[0-9]|2[0-2])|24-(?:0?[0-9]|1[0-9]|2[0-3])|25-(?:0?[0-9]|1[0-9]|2[0-4])|26-(?:0?[0-9]|1[0-9]|2[0-5])|27-(?:0?[0-9]|1[0-9]|2[0-6])|28-(?:0?[0-9]|1[0-9]|2[0-7])|29-(?:0?[0-9]|1[0-9]|2[0-8])|30-(?:0?[0-9]|1[0-9]|2[0-9])|31-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-0])|32-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-1])|33-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-2])|34-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-3])|35-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-4])|36-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-5])|37-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-6])|38-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-7])|39-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-8])|40-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9])|41-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-0])|42-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-1])|43-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-2])|44-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-3])|45-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-4])|46-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-5])|47-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-6])|48-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-7])|49-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-8])|50-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9])|51-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-0])|52-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-1])|53-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-2])|54-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-3])|55-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-4])|56-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-5])|57-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-6])|58-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-7])|59-(?:0?[0-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-8]))(?!\\d))((\\*\\/)?([0-5]?[0-9])((,|-|\\/)([0-5]?[0-9]))*|\\*)\\s((\\*\\/)?((2[0-3]|1[0-9]|[0-9]|00))((,|-|\\/)(2[0-3]|1[0-9]|[0-9]|00))*|\\*)\\s((\\*\\/)?([1-9]|[12][0-9]|3[01])((,|-|\\/)([1-9]|[12][0-9]|3[01]))*|\\*)\\s((\\*\\/)?([1-9]|1[0-2])((,|-|\\/)([1-9]|1[0-2]))*|\\*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\\s((\\*\\/)?[0-6]((,|-|\\/)[0-6])*|\\*|00|(sun|mon|tue|wed|thu|fri|sat))$';
  private static isoTimeNoMillisPattern = '^\\d{4}-[01]\\d-[0-3]\\dT[0-2]\\d:[0-5]\\d(:[0-5]\\d|)$';

  private errorFields: string[] = [];

  readonly fieldNames = Utils.proxiedPropertiesOf(this);

  isValid(prefix: string): [boolean, string[]] {
    const patternRegex = new RegExp(CronTriggerConfiguration.cronMinutesGranularityPattern, 'u');
    const isValidPattern: boolean = (
      typeof this.pattern === 'string' &&
      patternRegex.test(this.pattern) &&
      Cron.validate(this.pattern, { mode: '5-part' }).valid
    );

    const isValidZoneId = (this.zoneId === undefined) || this.isValidZoneId(this.zoneId);

    const isoTimeRegex = new RegExp(CronTriggerConfiguration.isoTimeNoMillisPattern);
    const isValidStartDateTime = (
      (this.startDateTime !== undefined) ?
        isoTimeRegex.test(this.startDateTime):
        true
    );
    const isValidEndDateTime = (
      (this.endDateTime !== undefined) ?
        isoTimeRegex.test(this.endDateTime):
        true
    );

    let isValidExecutionRangeDateTime = true;
    if (this.startDateTime !== undefined && this.endDateTime !== undefined) {
      const startDate = LocalDateTime.parse(this.startDateTime);
      const endDate = LocalDateTime.parse(this.endDateTime);
      isValidExecutionRangeDateTime = endDate.isAfter(startDate);
    }

    if (!isValidPattern) this.errorFields.push(prefix + '.' + this.fieldNames.pattern!);
    if (!isValidZoneId) this.errorFields.push(prefix + '.' + this.fieldNames.zoneId!);
    if (!isValidStartDateTime) this.errorFields.push(prefix + '.' + this.fieldNames.startDateTime!);
    if (!isValidEndDateTime) this.errorFields.push(prefix + '.' + this.fieldNames.endDateTime!);
    if (!isValidExecutionRangeDateTime) this.errorFields.push(prefix + '.' + this.fieldNames.startDateTime!, prefix + '.' + this.fieldNames.endDateTime!);

    return [
      (isValidPattern &&
        isValidZoneId &&
        isValidStartDateTime &&
        isValidEndDateTime &&
        isValidExecutionRangeDateTime),
      this.errorFields,
    ];
  }

  private isValidZoneId(zoneId: string): boolean {
    const availableZoneIds: string[] = ZoneId.getAvailableZoneIds();

    const isValidZoneId: boolean = availableZoneIds.includes(zoneId);

    return isValidZoneId;
  }
}
