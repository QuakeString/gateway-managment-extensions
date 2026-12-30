///
/// Copyright © 2016-2026 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///
/// Unless required by applicable law or agreed to in writing, software
/// distributed under the License is distributed on an "AS IS" BASIS,
/// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
/// See the License for the specific language governing permissions and
/// limitations under the License.
///

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AbstractControl, FormBuilder, ValidationErrors, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AppState } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { WriteMethodFieldComponent } from '../../../../../shared/public-api';
import {
  freeAddress,
  isBitTable,
  isWritableTable,
  MODBUS_TABLES,
  MODBUS_TYPE_IDS,
  ModbusServerRegister,
  ModbusTable,
  modbusTypeId,
  modbusTypeOf,
  overlaps,
  registerAddress,
  registerLength,
  registerName,
  registerNumber,
  registerRange,
} from '../../../models/public-api';

export interface ModbusServerRegisterData {
  register: ModbusServerRegister;
  others: ModbusServerRegister[];
  isNew: boolean;
  fromZero: boolean;
  gatewayDeviceId: string;
}

@Component({
  selector: 'st-modbus-server-register-dialog',
  templateUrl: './modbus-server-register-dialog.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', '../../../../../shared/components/local-server/local-server-dialog.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule, WriteMethodFieldComponent],
})
export class ModbusServerRegisterDialogComponent extends DialogComponent<ModbusServerRegisterDialogComponent, ModbusServerRegister> {

  readonly data = inject<ModbusServerRegisterData>(MAT_DIALOG_DATA);
  readonly fixed = this.data.register.source === 'fixed';
  readonly status = this.data.register.source === 'status';
  // The state of a device is one bit.
  readonly tables = MODBUS_TABLES.filter(t => !this.status || isBitTable(t.id));

  private readonly fb = inject(FormBuilder);

  readonly form = this.fb.group({
    name: [registerName(this.data.register), Validators.required],
    table: [this.data.register.table],
    register: [registerNumber(this.data.register.table, this.data.register.address, this.data.fromZero)],
    type: [modbusTypeId(this.data.register)],
    unit: [this.data.register.unit ?? ''],
    value: [Number(this.data.register.value ?? 0), Validators.required],
    on: [this.data.register.value === true],
    access: [this.data.register.access ?? 'read'],
    writeMethod: [this.data.register.writeMethod ?? '', Validators.required],
    min: [this.data.register.min ?? null, Validators.required],
    max: [this.data.register.max ?? null, Validators.required],
  }, { validators: [
    ({ value: { min, max } }: AbstractControl): ValidationErrors | null => min != null && max != null && min > max ? { limits: true } : null,
    (form: AbstractControl): ValidationErrors | null => {
      const register = this.placed(form.value);
      return !register || register.address + registerLength(register) > 65536 ? { register: true }
        : this.data.others.some(other => overlaps(register, other)) ? { overlap: true } : null;
    },
  ] });

  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });

  readonly bits = computed(() => isBitTable(this.value().table));
  readonly types = computed(() => {
    const own = modbusTypeId(this.data.register);
    return this.bits() ? ['Boolean'] : MODBUS_TYPE_IDS.includes(own) ? MODBUS_TYPE_IDS : [own, ...MODBUS_TYPE_IDS];
  });
  readonly canWrite = computed(() => isWritableTable(this.value().table) && !this.status);
  readonly numeric = computed(() => !this.bits() && this.value().type !== 'Boolean');
  readonly writable = computed(() => this.canWrite() && this.value().access === 'readWrite');
  readonly used = computed(() => {
    const register = this.placed(this.value());
    return register ? registerRange(register, this.data.fromZero) : '';
  });
  readonly overlap = computed(() => {
    const register = this.placed(this.value());
    const other = register && this.data.others.find(o => overlaps(register, o));
    return other ? { name: registerName(other), range: registerRange(other, this.data.fromZero) } : null;
  });

  constructor(protected store: Store<AppState>, protected router: Router,
              public dialogRef: MatDialogRef<ModbusServerRegisterDialogComponent, ModbusServerRegister>) {
    super(store, router, dialogRef);
    this.form.controls.table.valueChanges.pipe(takeUntilDestroyed()).subscribe(table => this.moved(table));
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.enableFields());
    this.enableFields();
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  apply(): void {
    const v = this.form.getRawValue();
    const { scale: _, ...old } = this.data.register;
    const register: ModbusServerRegister = { ...old, ...this.placed(v), access: this.canWrite() ? v.access : 'read' };
    const set = (key: 'name' | 'unit' | 'writeMethod' | 'min' | 'max' | 'value', value: any) => {
      if (value === '' || value === null || value === undefined) {
        delete register[key];
      } else {
        (register as any)[key] = value;
      }
    };
    set('name', this.status || v.name.trim() === register.key ? '' : v.name.trim());
    set('unit', v.unit?.trim());
    // Kept while the register is read only, for when writing is allowed again.
    set('writeMethod', this.fixed ? '' : v.writeMethod?.trim());
    set('min', this.numeric() ? v.min : null);
    set('max', this.numeric() ? v.max : null);
    set('value', !this.fixed ? null : this.numeric() ? v.value : v.on);
    this.dialogRef.close(register);
  }

  /** The table, address and type that are chosen now. */
  private placed({ table, register, type }: { table?: ModbusTable; register?: string; type?: string }): ModbusServerRegister | null {
    const address = registerAddress(table, register, this.data.fromZero);
    return address === null ? null : { table, address, ...modbusTypeOf(isBitTable(table) ? 'Boolean' : type) };
  }

  /** Another table has other numbers: its next free ones. */
  private moved(table: ModbusTable): void {
    const { register, type } = this.form.controls;
    if (!isBitTable(table) && type.value === 'Boolean' && !this.fixed) {
      type.setValue('UInt16', { emitEvent: false });
    }
    register.setValue(registerNumber(table, table === this.data.register.table ? this.data.register.address
      : freeAddress(this.data.others, table), this.data.fromZero), { emitEvent: false });
  }

  private enableFields(): void {
    const { table, type, name, value, writeMethod, access, min, max } = this.form.controls;
    const numeric = !isBitTable(table.value) && type.value !== 'Boolean';
    const writable = isWritableTable(table.value) && !this.status && access.value === 'readWrite';
    const enable = (control: AbstractControl, on: boolean) =>
      control.enabled === on || (on ? control.enable({ emitEvent: false }) : control.disable({ emitEvent: false }));
    enable(name, !this.status);
    enable(value, this.fixed && numeric);
    enable(writeMethod, writable && !this.fixed);
    enable(min, writable && numeric);
    enable(max, writable && numeric);
    // Nothing behind a fixed value that could be harmed.
    [min, max].forEach(control => {
      control.setValidators(this.fixed ? null : Validators.required);
      control.updateValueAndValidity({ emitEvent: false });
    });
    this.form.updateValueAndValidity({ emitEvent: false });
  }
}
