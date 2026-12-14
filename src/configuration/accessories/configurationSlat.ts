/* eslint-disable curly */

import { Validatable } from '../validatable.js';
import { SlatSwingMode, SlatType } from '../schema.js';

import { Utils } from '../../utils/utils.js';

/**
 * 
 */
export class SlatConfiguration implements Validatable {
  slatType!: string;
  hasSwingMode: boolean = false;
  defaultSwingMode!: string;
  hasTiltAngle: boolean = false;
  defaultTiltAngle!: number;

  private errorFields: string[] = [];

  readonly fieldNames = Utils.proxiedPropertiesOf(this);

  isValid(prefix: string): [boolean, string[]] {
    const isValidSlatType: boolean = (
      Utils.required(this.slatType) &&
      SlatType.Types.includes(this.slatType)
    );

    const isValidHasSwingMode: boolean = (
      this.hasSwingMode !== undefined ? typeof this.hasSwingMode === 'boolean' : true
    );

    const isValidHasTiltAngle: boolean = (
      this.hasTiltAngle !== undefined ? typeof this.hasTiltAngle === 'boolean' : true
    );

    const isValidDefaultSwingMode: boolean = (
      this.hasSwingMode === true && this.defaultSwingMode !== undefined ?
        SlatSwingMode.Modes.includes(this.defaultSwingMode) :
        true
    );

    const isValidDefaultTiltAngle: boolean = (
      this.hasTiltAngle === true && this.defaultTiltAngle !== undefined ?
        Utils.isTiltAngle(this.defaultTiltAngle) :
        true
    );

    // Store fields failing validation
    if (!isValidSlatType) this.errorFields.push(prefix + '.' + this.fieldNames.slatType);
    if (!isValidHasSwingMode) this.errorFields.push(prefix + '.' + this.fieldNames.hasSwingMode);
    if (!isValidHasTiltAngle) this.errorFields.push(prefix + '.' + this.fieldNames.hasTiltAngle);
    if (!isValidDefaultSwingMode) this.errorFields.push(prefix + '.' + this.fieldNames.defaultSwingMode);
    if (!isValidDefaultTiltAngle) this.errorFields.push(prefix + '.' + this.fieldNames.defaultTiltAngle);

    return [
      (isValidSlatType &&
        isValidHasSwingMode &&
        isValidHasTiltAngle &&
        isValidDefaultSwingMode &&
        isValidDefaultTiltAngle),
      this.errorFields,
    ];
  }
}
