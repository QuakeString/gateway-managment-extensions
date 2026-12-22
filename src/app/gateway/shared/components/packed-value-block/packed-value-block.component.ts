///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///

import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  forwardRef,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ControlValueAccessor,
  FormBuilder,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ReactiveFormsModule,
  ValidationErrors,
  Validator,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import {
  PACKED_DATA_TYPES,
  packedConfig,
  packedDataType,
  packedFields,
  PackedValueConfig,
} from './packed-value-block.models';
import { bitValidator, byteNumberValidator } from './packed-value-block.validators';

/**
 * "Part of a packed value" — one expansion panel that names the bytes a key
 * reads. ControlValueAccessor over the key's `extract` block; null means the
 * key takes the whole value.
 */
@Component({
  selector: 'st-packed-value-block',
  templateUrl: './packed-value-block.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule, ReactiveFormsModule],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PackedValueBlockComponent), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => PackedValueBlockComponent), multi: true },
  ],
})
export class PackedValueBlockComponent implements ControlValueAccessor, Validator {

  readonly dataTypes = PACKED_DATA_TYPES;

  private readonly fb = inject(FormBuilder);
  private readonly cd = inject(ChangeDetectorRef);

  readonly form = this.fb.group({
    dataType: [''],
    byteOffset: [0 as number | null, [byteNumberValidator]],
    byteOrder: ['big'],
    bit: [null as number | null, [bitValidator]],
    length: [null as number | null, [byteNumberValidator]],
  });

  private onChange: (value: PackedValueConfig | null) => void = () => {};
  private onTouched: () => void = () => {};

  constructor() {
    this.form.controls.dataType.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.applyEnableState());
    this.form.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => {
      this.onChange(packedConfig(this.form.getRawValue() as PackedValueConfig));
      this.onTouched();
    });
  }

  get used(): boolean {
    return !!this.form.controls.dataType.value;
  }

  get hasByteOrder(): boolean {
    return packedDataType(this.form.controls.dataType.value)?.bytes > 1;
  }

  get isInteger(): boolean {
    return !!packedDataType(this.form.controls.dataType.value)?.integer;
  }

  get hasLength(): boolean {
    const type = packedDataType(this.form.controls.dataType.value);
    return !!type && !type.bytes;
  }

  writeValue(value: PackedValueConfig | null): void {
    this.form.patchValue(packedFields(value), { emitEvent: false });
    this.applyEnableState();
    this.cd.markForCheck();
  }

  registerOnChange(fn: (value: PackedValueConfig | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  validate(): ValidationErrors | null {
    return this.form.invalid ? { packedValue: true } : null;
  }

  /** A field the data type does not use must not keep the key invalid. */
  private applyEnableState(): void {
    const { byteOffset, bit, length } = this.form.controls;
    const states: Array<[typeof byteOffset, boolean]> = [
      [byteOffset, this.used], [bit, this.isInteger], [length, this.hasLength],
    ];
    states.forEach(([control, on]) => on ? control.enable({ emitEvent: false }) : control.disable({ emitEvent: false }));
  }
}
