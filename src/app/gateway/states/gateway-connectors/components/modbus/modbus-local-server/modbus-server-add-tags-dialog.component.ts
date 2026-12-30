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

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { AppState } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { GatewayValuePickerComponent, PickedValue, valueRefId } from '../../../../../shared/public-api';
import {
  freeAddress,
  ModbusServerRegister,
  ModbusTable,
  placeRegisters,
  registerAddress,
  registerNumber,
  registerRange,
  registerRef,
} from '../../../models/public-api';

export interface ModbusServerAddTagsData {
  gatewayDeviceId: string;
  registers: ModbusServerRegister[];
  fromZero: boolean;
  /** The table that is open. */
  table: ModbusTable;
}

/** A number, also one that is sent as a text. */
const isNumber = (value: any): boolean =>
  typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));

@Component({
  selector: 'st-modbus-server-add-tags-dialog',
  templateUrl: './modbus-server-add-tags-dialog.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', '../../../../../shared/components/local-server/local-server-dialog.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule, GatewayValuePickerComponent],
})
export class ModbusServerAddTagsDialogComponent extends DialogComponent<ModbusServerAddTagsDialogComponent, ModbusServerRegister[]> {

  readonly data = inject<ModbusServerAddTagsData>(MAT_DIALOG_DATA);

  readonly picked = signal<PickedValue[]>([]);
  /** Where numbers go; on/off values go to the coils or discrete inputs beside it. */
  readonly table = signal<'holding' | 'input'>(this.data.table === 'input' || this.data.table === 'discrete' ? 'input' : 'holding');
  readonly access = signal<'read' | 'readWrite'>('read');
  readonly start = signal(this.free());

  readonly address = computed(() => registerAddress(this.table(), this.start(), this.data.fromZero));
  /** In this table; the same value may also be in another one. */
  readonly added = computed(() => {
    const tables: ModbusTable[] = this.table() === 'input' ? ['input', 'discrete'] : ['holding', 'coil'];
    return new Set(this.data.registers.filter(r => tables.includes(r.table)).map(registerRef).filter(Boolean).map(valueRefId));
  });
  readonly plan = computed(() => {
    const bits = this.table() === 'input' ? 'discrete' : 'coil';
    const registers = this.picked().filter(p => !this.added().has(valueRefId(p))).map(({ device, scope, key, value }): ModbusServerRegister => ({
      table: typeof value === 'boolean' ? bits : this.table(),
      address: 0,
      // A Float has seven digits; a larger number, such as a total, needs more.
      dataType: typeof value === 'boolean' ? 'Boolean' : Math.abs(Number(value)) > 9999999 ? 'Double' : 'Float',
      device, scope, key,
      access: this.table() === 'input' ? 'read' : this.access(),
    }));
    return placeRegisters(this.data.registers, registers, { [this.table()]: this.address() ?? 0 });
  });
  readonly notes = computed(() => new Map(this.plan().map(r => [valueRefId(registerRef(r)), registerRange(r, this.data.fromZero)])));
  readonly full = computed(() => this.plan().some(r => r.address > 65532));

  readonly refuse = (value: any): string => typeof value === 'boolean' || isNumber(value) ? '' : 'gateway.local-server.not-a-number';

  constructor(protected store: Store<AppState>, protected router: Router,
              public dialogRef: MatDialogRef<ModbusServerAddTagsDialogComponent, ModbusServerRegister[]>) {
    super(store, router, dialogRef);
  }

  setTable(table: 'holding' | 'input'): void {
    this.table.set(table);
    this.start.set(this.free());
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  apply(): void {
    this.dialogRef.close(this.plan());
  }

  private free(): string {
    return registerNumber(this.table(), freeAddress(this.data.registers, this.table()), this.data.fromZero);
  }
}
