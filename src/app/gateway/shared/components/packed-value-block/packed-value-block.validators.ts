///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///

import { AbstractControl, ValidationErrors } from '@angular/forms';
import { PACKED_MAX, packedMaxBit, wholeOrNull } from './packed-value-block.models';

/** Empty, or a whole number from 0 to 65535. */
export function byteNumberValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value;
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = wholeOrNull(value);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= PACKED_MAX ? null : { byteNumber: true };
}

/** Empty, or a bit the `dataType` control beside it has. */
export function bitValidator(control: AbstractControl): ValidationErrors | null {
  const error = byteNumberValidator(control);
  const max = packedMaxBit(control.parent?.get('dataType')?.value);
  return error || (max !== undefined && Number(control.value ?? 0) > max) ? { bit: { max } } : null;
}
