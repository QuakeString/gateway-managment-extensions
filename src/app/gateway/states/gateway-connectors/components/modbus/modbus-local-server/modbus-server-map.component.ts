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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { PageEvent } from '@angular/material/paginator';
import { TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, take } from 'rxjs/operators';
import { DialogService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { csvLine, LocalServerStore, saveFile, shownValue, valueRefId } from '../../../../../shared/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import {
  freeAddress,
  isBitTable,
  isWritableTable,
  missingForWrite,
  MODBUS_TABLES,
  ModbusServerRegister,
  ModbusServerState,
  ModbusTable,
  modbusTypeId,
  overlaps,
  registerId,
  registerLength,
  registerName,
  registerNumber,
  registerRange,
  registerRef,
} from '../../../models/public-api';
import { ModbusServerAddTagsData, ModbusServerAddTagsDialogComponent } from './modbus-server-add-tags-dialog.component';
import { ModbusServerRegisterData, ModbusServerRegisterDialogComponent } from './modbus-server-register-dialog.component';

interface RegisterRow {
  register: ModbusServerRegister;
  range: string;
  name: string;
  /** The device, or a text for a fixed value. */
  under: string;
  type: string;
  value: string;
  offline: boolean;
  writable: boolean;
  missing: '' | 'method' | 'limits';
  clash: string;
}

/** Addresses between two registers that hold nothing. */
interface GapRow {
  gap: number;
  range: string;
}

const DIALOG = { disableClose: true, panelClass: ['tb-dialog', 'tb-fullscreen-dialog'], autoFocus: false };

/** What the server gives to its clients, register by register. */
@Component({
  selector: 'st-modbus-server-map',
  templateUrl: './modbus-server-map.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', './modbus-server-map.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class ModbusServerMapComponent {

  readonly registers = input.required<ModbusServerRegister[]>();
  readonly store = input.required<LocalServerStore<ModbusServerState>>();
  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  readonly registersChange = output<ModbusServerRegister[]>();

  readonly tables = MODBUS_TABLES;
  readonly columns = ['register', 'tag', 'type', 'value', 'access', 'actions'];
  readonly table = signal<ModbusTable>('holding');
  /** Addresses from 0, in place of 40001. */
  readonly fromZero = signal(false);
  /** An example of the usual numbering of the open table. */
  readonly firstNumber = computed(() => registerNumber(this.table(), 0, false));
  readonly search = signal('');
  readonly page = signal(0);
  readonly pageSize = signal(20);

  readonly counts = computed(() => {
    const counts: Record<ModbusTable, number> = { holding: 0, input: 0, coil: 0, discrete: 0 };
    this.registers().forEach(r => counts[r.table]++);
    return counts;
  });
  readonly inTable = computed(() => this.registers().filter(r => r.table === this.table()).sort((a, b) => a.address - b.address));
  readonly rows = computed(() => {
    const registers = this.inTable();
    const values = this.store().values();
    const state = this.store().gatewayActive() === false ? null : this.store().state();
    const bad = new Set(state?.running ? state.badTags ?? [] : []);
    // A device whose every value is bad is not connected.
    const online = new Map<string, boolean>();
    this.registers().filter(registerRef).forEach(r => online.set(r.device, online.get(r.device) || !bad.has(registerId(r))));
    return registers.map((register, i): RegisterRow => {
      const ref = registerRef(register);
      const value = ref ? values.get(valueRefId(ref)) : undefined;
      const fixed = register.source === 'fixed';
      const status = register.source === 'status';
      const clash = [registers[i - 1], registers[i + 1]].find(other => other && overlaps(register, other));
      return {
        register,
        range: registerRange(register, this.fromZero()),
        name: status ? this.text('device-connected') : registerName(register),
        under: fixed ? this.text('fixed-value') : register.device,
        type: isBitTable(register.table) ? 'Boolean' : modbusTypeId(register),
        value: fixed ? this.withUnit(register.value ?? 0, register) :
          status ? (state?.running && online.has(register.device) ? online.get(register.device) ? '1' : '0' : '') :
          value === undefined ? '' : this.withUnit(value, register),
        offline: bad.has(registerId(register)),
        writable: register.access === 'readWrite' && isWritableTable(register.table),
        missing: missingForWrite(register),
        clash: clash ? registerName(clash) : '',
      };
    });
  });
  readonly found = computed((): Array<RegisterRow | GapRow> => {
    const search = this.search().trim();
    const rows = this.rows();
    if (search) {
      return searchFilter(rows, search, r => [r.name, r.under, r.range, r.register.key]);
    }
    const all: Array<RegisterRow | GapRow> = [];
    let next = rows[0]?.register.address ?? 0;
    for (const row of rows) {
      const { table, address } = row.register;
      if (address > next) {
        const [first, last] = [next, address - 1].map(a => registerNumber(table, a, this.fromZero()));
        all.push({ gap: address - next, range: first === last ? first : `${first} - ${last}` });
      }
      all.push(row);
      next = Math.max(next, address + registerLength(row.register));
    }
    return all;
  });
  readonly lastPage = computed(() => Math.max(0, Math.ceil(this.found().length / this.pageSize()) - 1));
  readonly visible = computed(() => {
    const start = Math.min(this.page(), this.lastPage()) * this.pageSize();
    return this.found().slice(start, start + this.pageSize());
  });

  readonly isGap = (_: number, row: RegisterRow | GapRow) => 'gap' in row;
  readonly byId = (_: number, row: RegisterRow | GapRow) => 'gap' in row ? row.range : registerId(row.register);

  private readonly dialog = inject(MatDialog);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  open(table: ModbusTable): void {
    this.table.set(table);
    this.page.set(0);
  }

  searched(text: string): void {
    this.search.set(text);
    this.page.set(0);
  }

  turned(event: PageEvent): void {
    this.page.set(event.pageIndex);
    this.pageSize.set(event.pageSize);
  }

  add(): void {
    this.dialog.open<ModbusServerAddTagsDialogComponent, ModbusServerAddTagsData, ModbusServerRegister[]>(ModbusServerAddTagsDialogComponent, {
      ...DIALOG,
      data: { gatewayDeviceId: this.gatewayDeviceId(), registers: this.registers(), fromZero: this.fromZero(), table: this.table() },
    }).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(added => {
      this.show(added);
      this.registersChange.emit([...this.registers(), ...added]);
    });
  }

  addFixed(): void {
    const table = this.table();
    this.edit({
      table, address: freeAddress(this.registers(), table), dataType: isBitTable(table) ? 'Boolean' : 'UInt16',
      source: 'fixed', name: '', value: isBitTable(table) ? false : 0, access: 'read',
    }, true);
  }

  edit(register: ModbusServerRegister, isNew = false): void {
    this.dialog.open<ModbusServerRegisterDialogComponent, ModbusServerRegisterData, ModbusServerRegister>(ModbusServerRegisterDialogComponent, {
      ...DIALOG,
      data: {
        register, isNew, fromZero: this.fromZero(), gatewayDeviceId: this.gatewayDeviceId(),
        others: this.registers().filter(r => r !== register),
      },
    }).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(edited => {
      this.show([edited]);
      this.registersChange.emit(isNew ? [...this.registers(), edited] : this.registers().map(r => r === register ? edited : r));
    });
  }

  remove(register: ModbusServerRegister): void {
    const name = register.source === 'status' ? register.device : registerName(register);
    this.dialogService.confirm(
      this.translate.instant('gateway.local-server.remove-tag-title', { name }),
      this.translate.instant('gateway.local-server.remove-register-text'),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(() => this.registersChange.emit(this.registers().filter(r => r !== register)));
  }

  /** What the person who sets up the client needs. */
  download(): void {
    const order = MODBUS_TABLES.map(t => t.id);
    const lines = [
      ['table', 'register', 'address-from-0', 'registers', 'tag', 'device', 'data-type', 'unit', 'access'].map(key => this.text(key)),
      ...[...this.registers()].sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table) || a.address - b.address).map(r => [
        this.translate.instant(MODBUS_TABLES.find(t => t.id === r.table).one),
        registerNumber(r.table, r.address, false),
        r.address,
        registerLength(r),
        r.source === 'status' ? this.text('device-connected') : registerName(r),
        r.device ?? '',
        isBitTable(r.table) ? 'Boolean' : modbusTypeId(r),
        r.unit ?? '',
        this.text(r.access === 'readWrite' && !missingForWrite(r) ? 'read-write' : 'read-only'),
      ]),
    ].map(csvLine);
    // The mark makes a spreadsheet read the units as UTF-8.
    saveFile(`${this.connectorName() || 'modbus'}-registers.csv`, '\ufeff' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  }

  /** Go where the change is. */
  private show(changed: ModbusServerRegister[]): void {
    if (changed.length && !changed.some(r => r.table === this.table())) {
      this.open(changed[0].table);
    }
  }

  private withUnit(value: any, { unit }: ModbusServerRegister): string {
    return `${shownValue(value)}${unit ? ' ' + unit : ''}`;
  }

  private text(key: string): string {
    return this.translate.instant(`gateway.local-server.${key}`);
  }
}
