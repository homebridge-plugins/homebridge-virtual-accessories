import type { CharacteristicValue, PlatformAccessory } from 'homebridge';

import { CharacteristicType, ServiceType, VirtualAccessoriesPlatform } from '../platform.js';
import { AccessoryConfiguration } from '../configuration/configurationAccessory.js';
import { Accessory } from './accessory.js';

/**
 * Slat - Accessory implementation
 */
export class Slat extends Accessory {

  private static readonly DEFAULT_TILT_ANGLE: number = 0;   // degrees

  private static readonly SWING_MODE_STORAGE_KEY: string = 'SwingMode';
  private static readonly TILT_ANGLE_STORAGE_KEY: string = 'TiltAngle';

  constructor(
    platform: VirtualAccessoriesPlatform,
    accessory: PlatformAccessory,
    accessoryConfiguration: AccessoryConfiguration,
  ) {
    super(platform, accessory, accessoryConfiguration, ServiceType.Slats);

    let SlatType: number = Slat.HORIZONTAL;
    let SwingMode: number = Slat.SWING_DISABLED;
    let TiltAngle: number = Slat.DEFAULT_TILT_ANGLE;

    // First configure the device based on the accessory details
    const slatConfiguration = this.accessoryConfiguration.slat;
    SlatType = (slatConfiguration.slatType === 'vertical') ? Slat.VERTICAL : Slat.HORIZONTAL;
    if (slatConfiguration.hasSwingMode === true) {
      SwingMode = (slatConfiguration.defaultSwingMode === 'enabled') ? Slat.SWING_ENABLED : Slat.SWING_DISABLED;
    }
    if (slatConfiguration.hasTiltAngle === true) {
      TiltAngle = slatConfiguration.defaultTiltAngle ?? Slat.DEFAULT_TILT_ANGLE;
    }

    // If the accessory is stateful retrieve stored state
    if (this.accessoryConfiguration.accessoryIsStateful) {
      const accessoryState = this.loadAccessoryState(this.storagePath);
      const cachedSwingMode: number = accessoryState[Slat.SWING_MODE_STORAGE_KEY] as number;
      const cachedTiltAngle: number = accessoryState[Slat.TILT_ANGLE_STORAGE_KEY] as number;

      if (slatConfiguration.hasSwingMode === true && cachedSwingMode !== undefined) {
        SwingMode = cachedSwingMode;
      }
      if (slatConfiguration.hasTiltAngle === true && cachedTiltAngle !== undefined) {
        TiltAngle = cachedTiltAngle;
      }
    }

    // Update the initial state of the accessory
    this.setSlatType(SlatType);
    this.setCurrentSlatState(slatConfiguration.hasSwingMode === true ? Slat.slatStateForSwingMode(SwingMode) : Slat.FIXED);
    if (slatConfiguration.hasSwingMode === true) {
      // Cached services may still have the previous instance's write handler.
      this.service.getCharacteristic(CharacteristicType.SwingMode).removeOnSet();
      this.setSwingMode(SwingMode);
    }
    if (slatConfiguration.hasTiltAngle === true) {
      this.service.getCharacteristic(CharacteristicType.TargetTiltAngle).removeOnSet();
      this.setCurrentTiltAngle(TiltAngle);
      this.setTargetTiltAngle(TiltAngle);
    }

    // Last register handlers

    this.service.getCharacteristic(CharacteristicType.SlatType)
      .onGet(this.getSlatTypeHandler.bind(this));

    this.service.getCharacteristic(CharacteristicType.CurrentSlatState)
      .onGet(this.getCurrentSlatStateHandler.bind(this));

    if (slatConfiguration.hasSwingMode === true) {
      this.service.getCharacteristic(CharacteristicType.SwingMode)
        .onSet(this.setSwingModeHandler.bind(this))
        .onGet(this.getSwingModeHandler.bind(this));
    }
    else {
      if (this.service.testCharacteristic(CharacteristicType.SwingMode)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.SwingMode));
      }
    }

    if (slatConfiguration.hasTiltAngle === true) {
      this.service.getCharacteristic(CharacteristicType.CurrentTiltAngle)
        .onGet(this.getCurrentTiltAngleHandler.bind(this));

      this.service.getCharacteristic(CharacteristicType.TargetTiltAngle)
        .onSet(this.setTargetTiltAngleHandler.bind(this))
        .onGet(this.getTargetTiltAngleHandler.bind(this));
    }
    else {
      if (this.service.testCharacteristic(CharacteristicType.CurrentTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.CurrentTiltAngle));
      }
      if (this.service.testCharacteristic(CharacteristicType.TargetTiltAngle)) {
        this.removeCharacteristic(this.service.getCharacteristic(CharacteristicType.TargetTiltAngle));
      }
    }
  }

  //
  // ****************************** Handlers ******************************
  //

  // SlatType

  async getSlatTypeHandler(): Promise<CharacteristicValue> {
    const SlatType: number = this.getSlatType();
    this.log.debug(`[${this.accessoryName}] Getting Slat Type: ${Slat.getSlatTypeName(SlatType)}`);

    return SlatType;
  }

  // CurrentSlatState

  async getCurrentSlatStateHandler(): Promise<CharacteristicValue> {
    const CurrentSlatState: number = this.getCurrentSlatState();
    this.log.debug(`[${this.accessoryName}] Getting Current Slat State: ${Slat.getSlatStateName(CurrentSlatState)}`);

    return CurrentSlatState;
  }

  // SwingMode

  async getSwingModeHandler(): Promise<CharacteristicValue> {
    const SwingMode: number = this.getSwingMode();
    this.log.debug(`[${this.accessoryName}] Getting Swing Mode: ${Slat.getSwingModeName(SwingMode)}`);

    return SwingMode;
  }

  async setSwingModeHandler(value: CharacteristicValue) {
    // HAP commits the swing mode value once this handler returns
    const SwingMode: number = value as number;
    this.log.info(`[${this.accessoryName}] Setting Swing Mode: ${Slat.getSwingModeName(SwingMode)}`);

    // Slats are swinging while swing mode is enabled, otherwise they are fixed
    const CurrentSlatState: number = this.updateCurrentSlatState(Slat.slatStateForSwingMode(SwingMode));
    this.log.info(`[${this.accessoryName}] Setting Current Slat State: ${Slat.getSlatStateName(CurrentSlatState)}`);

    this.saveState();
  }

  // CurrentTiltAngle

  async getCurrentTiltAngleHandler(): Promise<CharacteristicValue> {
    const CurrentTiltAngle: number = this.getCurrentTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Current Tilt Angle: ${CurrentTiltAngle}°`);

    return CurrentTiltAngle;
  }

  // TargetTiltAngle

  async getTargetTiltAngleHandler(): Promise<CharacteristicValue> {
    const TargetTiltAngle: number = this.getTargetTiltAngle();
    this.log.debug(`[${this.accessoryName}] Getting Target Tilt Angle: ${TargetTiltAngle}°`);

    return TargetTiltAngle;
  }

  async setTargetTiltAngleHandler(value: CharacteristicValue) {
    // HAP commits the target value once this handler returns
    const TargetTiltAngle: number = value as number;
    this.log.info(`[${this.accessoryName}] Setting Target Tilt Angle: ${TargetTiltAngle}°`);

    // Virtual slats tilt instantly
    const CurrentTiltAngle: number = this.updateCurrentTiltAngle(TargetTiltAngle);
    this.log.info(`[${this.accessoryName}] Setting Current Tilt Angle: ${CurrentTiltAngle}°`);

    this.saveState();
  }

  //

  protected getJsonState(): string {
    // The swing mode is derived from the slat state, which is already updated when a swing mode write
    // is saved, before HAP commits the SwingMode value itself
    const state: Record<string, number> = {};
    if (this.accessoryConfiguration.slat.hasSwingMode === true) {
      state[Slat.SWING_MODE_STORAGE_KEY] = Slat.swingModeForSlatState(this.getCurrentSlatState());
    }
    if (this.accessoryConfiguration.slat.hasTiltAngle === true) {
      state[Slat.TILT_ANGLE_STORAGE_KEY] = this.getCurrentTiltAngle();
    }
    return JSON.stringify(state);
  }

  //
  // ****************************** Characteristics ******************************
  //

  // Lazy static getters

  static get HORIZONTAL(): number     { return CharacteristicType.SlatType.HORIZONTAL; }
  static get VERTICAL(): number       { return CharacteristicType.SlatType.VERTICAL; }

  static get FIXED(): number          { return CharacteristicType.CurrentSlatState.FIXED; }
  static get JAMMED(): number         { return CharacteristicType.CurrentSlatState.JAMMED; }
  static get SWINGING(): number       { return CharacteristicType.CurrentSlatState.SWINGING; }

  static get SWING_DISABLED(): number { return CharacteristicType.SwingMode.SWING_DISABLED; }
  static get SWING_ENABLED(): number  { return CharacteristicType.SwingMode.SWING_ENABLED; }

  private static slatStateForSwingMode(swingMode: number): number {
    return (swingMode === Slat.SWING_ENABLED) ? Slat.SWINGING : Slat.FIXED;
  }

  private static swingModeForSlatState(slatState: number): number {
    return (slatState === Slat.SWINGING) ? Slat.SWING_ENABLED : Slat.SWING_DISABLED;
  }

  static getSlatTypeName(type: number): string {
    let name: string;

    switch (type) {
    case undefined: { name = 'undefined'; break; }
    case Slat.HORIZONTAL: { name = 'HORIZONTAL'; break; }
    case Slat.VERTICAL: { name = 'VERTICAL'; break; }
    default: { name = type.toString(); }
    }

    return name;
  }

  static getSlatStateName(state: number): string {
    let name: string;

    switch (state) {
    case undefined: { name = 'undefined'; break; }
    case Slat.FIXED: { name = 'FIXED'; break; }
    case Slat.JAMMED: { name = 'JAMMED'; break; }
    case Slat.SWINGING: { name = 'SWINGING'; break; }
    default: { name = state.toString(); }
    }

    return name;
  }

  static getSwingModeName(mode: number): string {
    let name: string;

    switch (mode) {
    case undefined: { name = 'undefined'; break; }
    case Slat.SWING_DISABLED: { name = 'DISABLED'; break; }
    case Slat.SWING_ENABLED: { name = 'ENABLED'; break; }
    default: { name = mode.toString(); }
    }

    return name;
  }
}
