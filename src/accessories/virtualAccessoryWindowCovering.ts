import type { CharacteristicValue, PlatformAccessory } from 'homebridge';

import { CharacteristicType, ServiceType, VirtualAccessoriesPlatform } from '../platform.js';
import { AccessoryConfiguration } from '../configuration/configurationAccessory.js';
import { PositionAccessory } from './positionAccessory.js';

import { OpenableAccessoryConfiguration } from '../configuration/configurationOpenableAccesory.js';

/**
 * WindowCovering - Accessory implementation
 */
export class WindowCovering extends PositionAccessory {

  private static readonly DEFAULT_TILT_ANGLE: number = 0;   // degrees

  private static readonly HORIZONTAL_TILT_STORAGE_KEY: string = 'HorizontalTiltAngle';
  private static readonly VERTICAL_TILT_STORAGE_KEY: string = 'VerticalTiltAngle';

  constructor(
    platform: VirtualAccessoriesPlatform,
    accessory: PlatformAccessory,
    accessoryConfiguration: AccessoryConfiguration,
  ) {
    super(platform, accessory, accessoryConfiguration, ServiceType.WindowCovering);

    let HorizontalTiltAngle: number = WindowCovering.DEFAULT_TILT_ANGLE;
    let VerticalTiltAngle: number = WindowCovering.DEFAULT_TILT_ANGLE;

    // First configure the device based on the accessory details
    const windowCoveringConfiguration = this.accessoryConfiguration.windowCovering;
    if (windowCoveringConfiguration.hasHorizontalTilt === true) {
      HorizontalTiltAngle = windowCoveringConfiguration.defaultHorizontalTiltAngle ?? WindowCovering.DEFAULT_TILT_ANGLE;
    }
    if (windowCoveringConfiguration.hasVerticalTilt === true) {
      VerticalTiltAngle = windowCoveringConfiguration.defaultVerticalTiltAngle ?? WindowCovering.DEFAULT_TILT_ANGLE;
    }

    // If the accessory is stateful retrieve stored state
    if (this.accessoryConfiguration.accessoryIsStateful) {
      const accessoryState = this.loadAccessoryState(this.storagePath);

      if (!this.isEmptyAccessoryState(accessoryState)) {
        const cachedHorizontalTiltAngle: number = accessoryState[WindowCovering.HORIZONTAL_TILT_STORAGE_KEY] as number;
        const cachedVerticalTiltAngle: number = accessoryState[WindowCovering.VERTICAL_TILT_STORAGE_KEY] as number;

        if (windowCoveringConfiguration.hasHorizontalTilt === true && cachedHorizontalTiltAngle !== undefined) {
          HorizontalTiltAngle = cachedHorizontalTiltAngle;
        }
        if (windowCoveringConfiguration.hasVerticalTilt === true && cachedVerticalTiltAngle !== undefined) {
          VerticalTiltAngle = cachedVerticalTiltAngle;
        }
      }
    }

    // Update the initial state of the accessory
    if (windowCoveringConfiguration.hasHorizontalTilt === true) {
      // Cached services may still have the previous instance's write handler.
      this.service.getCharacteristic(CharacteristicType.TargetHorizontalTiltAngle).removeOnSet();
      this.setCurrentHorizontalTiltAngle(HorizontalTiltAngle);
      this.setTargetHorizontalTiltAngle(HorizontalTiltAngle);
    }
    if (windowCoveringConfiguration.hasVerticalTilt === true) {
      this.service.getCharacteristic(CharacteristicType.TargetVerticalTiltAngle).removeOnSet();
      this.setCurrentVerticalTiltAngle(VerticalTiltAngle);
      this.setTargetVerticalTiltAngle(VerticalTiltAngle);
    }

    // Last register handlers

    if (windowCoveringConfiguration.hasHorizontalTilt === true) {
      this.service.getCharacteristic(CharacteristicType.CurrentHorizontalTiltAngle)
        .onGet(this.getCurrentHorizontalTiltAngleHandler.bind(this));

      this.service.getCharacteristic(CharacteristicType.TargetHorizontalTiltAngle)
        .onSet(this.setTargetHorizontalTiltAngleHandler.bind(this))
        .onGet(this.getTargetHorizontalTiltAngleHandler.bind(this));
    }
    else {
      if (this.service.testCharacteristic(CharacteristicType.CurrentHorizontalTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.CurrentHorizontalTiltAngle));
      }
      if (this.service.testCharacteristic(CharacteristicType.TargetHorizontalTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.TargetHorizontalTiltAngle));
      }
    }

    if (windowCoveringConfiguration.hasVerticalTilt === true) {
      this.service.getCharacteristic(CharacteristicType.CurrentVerticalTiltAngle)
        .onGet(this.getCurrentVerticalTiltAngleHandler.bind(this));

      this.service.getCharacteristic(CharacteristicType.TargetVerticalTiltAngle)
        .onSet(this.setTargetVerticalTiltAngleHandler.bind(this))
        .onGet(this.getTargetVerticalTiltAngleHandler.bind(this));
    }
    else {
      if (this.service.testCharacteristic(CharacteristicType.CurrentVerticalTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.CurrentVerticalTiltAngle));
      }
      if (this.service.testCharacteristic(CharacteristicType.TargetVerticalTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.TargetVerticalTiltAngle));
      }
    }
  }

  //
  // ****************************** Handlers ******************************
  //

  // CurrentHorizontalTiltAngle

  async getCurrentHorizontalTiltAngleHandler(): Promise<CharacteristicValue> {
    const CurrentHorizontalTiltAngle: number = this.getCurrentHorizontalTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Current Horizontal Tilt Angle: ${CurrentHorizontalTiltAngle}°`);

    return CurrentHorizontalTiltAngle;
  }

  // TargetHorizontalTiltAngle

  async getTargetHorizontalTiltAngleHandler(): Promise<CharacteristicValue> {
    const TargetHorizontalTiltAngle: number = this.getTargetHorizontalTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Target Horizontal Tilt Angle: ${TargetHorizontalTiltAngle}°`);

    return TargetHorizontalTiltAngle;
  }

  async setTargetHorizontalTiltAngleHandler(value: CharacteristicValue) {
    // HAP commits the target value once this handler returns
    const TargetHorizontalTiltAngle: number = value as number;
    this.log.info(`[${this.accessoryName}] Setting Target Horizontal Tilt Angle: ${TargetHorizontalTiltAngle}°`);

    // Virtual blinds tilt instantly
    const CurrentHorizontalTiltAngle: number = this.updateCurrentHorizontalTiltAngle(TargetHorizontalTiltAngle);
    this.log.info(`[${this.accessoryName}] Setting Current Horizontal Tilt Angle: ${CurrentHorizontalTiltAngle}°`);

    this.saveState();
  }

  // CurrentVerticalTiltAngle

  async getCurrentVerticalTiltAngleHandler(): Promise<CharacteristicValue> {
    const CurrentVerticalTiltAngle: number = this.getCurrentVerticalTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Current Vertical Tilt Angle: ${CurrentVerticalTiltAngle}°`);

    return CurrentVerticalTiltAngle;
  }

  // TargetVerticalTiltAngle

  async getTargetVerticalTiltAngleHandler(): Promise<CharacteristicValue> {
    const TargetVerticalTiltAngle: number = this.getTargetVerticalTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Target Vertical Tilt Angle: ${TargetVerticalTiltAngle}°`);

    return TargetVerticalTiltAngle;
  }

  async setTargetVerticalTiltAngleHandler(value: CharacteristicValue) {
    // HAP commits the target value once this handler returns
    const TargetVerticalTiltAngle: number = value as number;
    this.log.info(`[${this.accessoryName}] Setting Target Vertical Tilt Angle: ${TargetVerticalTiltAngle}°`);

    // Virtual blinds tilt instantly
    const CurrentVerticalTiltAngle: number = this.updateCurrentVerticalTiltAngle(TargetVerticalTiltAngle);
    this.log.info(`[${this.accessoryName}] Setting Current Vertical Tilt Angle: ${CurrentVerticalTiltAngle}°`);

    this.saveState();
  }

  //

  protected getJsonState(): string {
    // The position is only persisted when a move completes. While the blinds are moving, keep the last
    // persisted state so that saving a tilt change doesn't persist an interim position
    const isMoving: boolean = (this.getPositionState() !== WindowCovering.STOPPED);
    const state = isMoving ?
      this.loadAccessoryState(this.storagePath) :
      JSON.parse(super.getJsonState());

    if (this.accessoryConfiguration.windowCovering.hasHorizontalTilt === true) {
      state[WindowCovering.HORIZONTAL_TILT_STORAGE_KEY] = this.getCurrentHorizontalTiltAngle();
    }
    if (this.accessoryConfiguration.windowCovering.hasVerticalTilt === true) {
      state[WindowCovering.VERTICAL_TILT_STORAGE_KEY] = this.getCurrentVerticalTiltAngle();
    }

    return JSON.stringify(state);
  }

  protected getOpenableAccessoryConfiguration(): OpenableAccessoryConfiguration {
    return this.accessoryConfiguration.windowCovering;
  }
}
