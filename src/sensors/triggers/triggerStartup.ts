import { StartupTriggerConfiguration } from '../../configuration/triggers/configurationStartupTrigger.js';
import { BinarySensor } from '../binarySensor.js';
import { Trigger } from './trigger.js';
import { Utils } from '../../utils/utils.js';

/**
 * StartupTrigger - Trigger implementation
 */
export class StartupTrigger extends Trigger {

  constructor(
    sensor: BinarySensor,
    name: string,
  ) {
    super(sensor, name);

    const triggerConfig: StartupTriggerConfiguration | undefined = this.sensorConfig.startupTrigger;

    if (triggerConfig?.isDisabled) {
      this.log.info(`[${this.accessoryName}] Startup trigger is disabled`);
      return;
    }

    // Hardcode reset delay
    const resetDelayMillis: number = 3 * 1000;     // 3 second reset delay

    this.start(resetDelayMillis);
  }

  async start(
    resetDelayMillis: number,
  ) {
    await Utils.delay(
      3000,
      this.accessoryName,
      this.log,
    );  // 3 second delay

    this.log.debug(`[${this.accessoryName}] Triggering sensor`);
    this.sensor.triggerSensorState(BinarySensor.TRIGGERED, this);
    await Utils.delay(
      resetDelayMillis,
      this.accessoryName,
      this.log,
    );
    this.log.debug(`[${this.accessoryName}] Resetting sensor`);
    this.sensor.triggerSensorState(BinarySensor.NORMAL, this);
  }
}
