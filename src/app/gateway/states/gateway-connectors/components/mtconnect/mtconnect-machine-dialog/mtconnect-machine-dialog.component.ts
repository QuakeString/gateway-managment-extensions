///
/// Copyright © 2016-2025 The SENTIENT Authors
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

import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { FormBuilder, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AppState, DeviceService } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { DeviceProfileNameAutocompleteComponent } from '../../../../../shared/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import {
  MTCONNECT_DEFAULT_ALARMS,
  MTCONNECT_DEFAULT_POLL_PERIOD,
  MTCONNECT_DEFAULT_TIMEOUT,
  MtConnectConnection,
  MtConnectDeviceConfig,
  MtConnectGateway,
  MtConnectKey,
  MtConnectMachine,
  MtConnectSeverity,
  MtConnectValue,
  mtconnectCall,
  mtconnectConnection,
  mtconnectFormat,
  mtconnectLabel,
  mtconnectMachineModel,
  mtconnectPlace,
  mtconnectStandardKeys,
  mtconnectSuggestKey,
} from '../../../models/public-api';

export interface MtConnectMachineDialogData {
  gateway: MtConnectGateway;
  /** What was set up before. */
  device?: MtConnectDeviceConfig;
  /** The other machines of the connector. */
  others: MtConnectDeviceConfig[];
}

interface ValueRow {
  id: number;
  address: string;
  /** The address by the item's id: a saved one may have its name. */
  source: string;
  label: string;
  place: string;
  unit?: string;
  live: string;
  key: string;
  on: boolean;
  as: 'timeseries' | 'attributes';
  /** The saved key, for what this dialog does not show. */
  saved: Partial<MtConnectKey>;
}

interface MachineValues {
  /** Whether the machine itself answers its agent. */
  available: boolean;
  values: MtConnectValue[];
}

/** How long after an answer the live values are asked for again, ms. */
const REFRESH = 2000;

@Component({
  selector: 'st-mtconnect-machine-dialog',
  templateUrl: './mtconnect-machine-dialog.component.html',
  styleUrls: ['./mtconnect-machine-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule, DeviceProfileNameAutocompleteComponent],
})
export class MtConnectMachineDialogComponent extends DialogComponent<MtConnectMachineDialogComponent, MtConnectDeviceConfig> implements OnInit {

  readonly severities: MtConnectSeverity[] = ['CRITICAL', 'MAJOR', 'MINOR', 'WARNING', 'INDETERMINATE'];

  readonly data = inject<MtConnectMachineDialogData>(MAT_DIALOG_DATA);
  private readonly fb = inject(FormBuilder);

  readonly form = this.createForm(this.data.device);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  readonly signIn = computed(() => this.value().security?.type === 'basic');
  readonly alarmsOn = computed(() => !!this.value().alarms?.enabled);

  readonly finding = signal(false);
  readonly error = signal<string | null>(null);
  readonly machines = signal<MtConnectMachine[]>([]);
  readonly selected = signal<MtConnectMachine | null>(null);

  readonly rows = signal<ValueRow[]>([]);
  readonly loading = signal(false);
  readonly switchedOff = signal(false);
  readonly search = signal('');
  readonly view = signal<'selected' | 'all'>('selected');
  readonly selectedCount = computed(() => this.rows().filter(r => r.on).length);
  readonly visibleRows = computed(() => {
    const search = this.search().trim();
    const kept = this.kept();
    return search ? searchFilter(this.rows(), search, r => [r.label, r.place, r.key])
      : this.view() === 'all' ? this.rows() : this.rows().filter(r => r.on || kept.has(r.id));
  });
  readonly hint = computed(() => `gateway.mtconnect.${this.search().trim() ? 'no-match'
    : !this.selected() ? 'find-first' : this.loading() ? 'reading' : this.rows().length ? 'none-selected' : 'no-values'}`);
  readonly problems = computed(() => this.findProblems(this.rows()));

  readonly byId = (_: number, row: ValueRow) => row.id;

  /** Rows that stay in the list of the selected ones though just unticked. */
  private readonly kept = signal(new Set<number>());
  private nextId = 0;
  private refresh: ReturnType<typeof setTimeout>;
  private search$: Subscription;
  private read$: Subscription;
  /** The connection `machines` belongs to. */
  private asked = '';

  constructor(
    protected store: Store<AppState>,
    protected router: Router,
    public dialogRef: MatDialogRef<MtConnectMachineDialogComponent, MtConnectDeviceConfig>,
    private translate: TranslateService,
    private deviceService: DeviceService,
    private destroyRef: DestroyRef,
  ) {
    super(store, router, dialogRef);
    const { device } = this.data;
    if (device) {
      if (device.machine || device.machineName) {
        const machine = { machine: device.machine, machineName: device.machineName };
        this.machines.set([machine]);
        this.selected.set(machine);
      }
      const saved = (keys: MtConnectKey[], as: ValueRow['as']) => (keys ?? []).map(key =>
        this.row({ address: key.address, label: key.address, key: key.tag, on: true, as, saved: key }));
      this.rows.set([...saved(device.timeseries, 'timeseries'), ...saved(device.attributes, 'attributes')]);
    }
    this.form.valueChanges.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => {
      if (this.asked && this.asked !== JSON.stringify(this.connection())) {
        // What was found belongs to the agent before.
        this.forget();
      }
    });
    destroyRef.onDestroy(() => clearTimeout(this.refresh));
  }

  ngOnInit(): void {
    if (this.data.device?.url) {
      this.find();
    }
  }

  find(): void {
    if (this.form.controls.url.invalid) {
      this.form.controls.url.markAsTouched();
      return;
    }
    const connection = this.connection();
    this.search$?.unsubscribe();
    this.asked = JSON.stringify(connection);
    this.finding.set(true);
    this.error.set(null);
    this.search$ = mtconnectCall<{ machines: MtConnectMachine[] }>(this.deviceService, this.data.gateway, 'scan', { connection })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ machines }) => {
          this.finding.set(false);
          this.found(machines);
        },
        error: (e) => {
          this.finding.set(false);
          this.error.set(this.words(e));
        },
      });
  }

  pick(uuid: string): void {
    const machine = this.machines().find(m => m.machine === uuid);
    if (!machine || machine.machine === this.selected()?.machine) {
      return;
    }
    // The values of the machine before that nobody asked for.
    this.rows.update(rows => this.data.device ? rows.filter(r => r.on) : []);
    this.use(machine);
  }

  describe(machine: MtConnectMachine): string {
    const { machineName, serialNumber } = machine;
    const model = mtconnectMachineModel(machine);
    const details = [model,
      serialNumber ? this.translate.instant('gateway.mtconnect.serial', { serial: serialNumber }) : '',
      this.taken(machine) ? this.translate.instant('gateway.mtconnect.in-use') : ''].filter(Boolean);
    // `Mazak Integrex` says all that `Mazak` does.
    const named = !!machineName && model.toLowerCase().startsWith(machineName.toLowerCase());
    return (named ? details : [machineName || machine.machine, ...details]).join(' · ');
  }

  /** Whether another device of the connector reads this machine. */
  taken(machine: MtConnectMachine): boolean {
    return this.data.others.some(d => !!d.machine && d.machine === machine.machine && d.url === this.connection().url);
  }

  searchFor(text: string): void {
    this.search.set(text);
    if (text) {
      this.view.set('all');
    }
  }

  show(view: 'selected' | 'all'): void {
    this.kept.set(new Set());
    this.view.set(view);
    this.search.set('');
  }

  patch(row: ValueRow, change: Partial<ValueRow>): void {
    if (change.on === false) {
      this.kept.update(kept => new Set(kept).add(row.id));
    }
    this.rows.update(rows => rows.map(r => r.id === row.id ? { ...r, ...change } : r));
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  invalid(): boolean {
    return this.form.invalid || !this.selected() || this.problems().size > 0;
  }

  save(): void {
    if (this.invalid()) {
      return;
    }
    const { deviceName, deviceType, pollPeriod, alarms } = this.form.getRawValue();
    const keys = (as: ValueRow['as']) => this.rows().filter(r => r.on && r.as === as)
      .map((r): MtConnectKey => ({ ...r.saved, tag: r.key.trim(), address: r.address }));
    this.dialogRef.close({
      ...this.data.device,
      ...this.connection(),
      machine: this.selected().machine,
      machineName: this.selected().machineName,
      deviceName: deviceName.trim(),
      deviceType: deviceType || 'default',
      pollPeriod,
      alarms: { ...this.data.device?.alarms, ...alarms },
      timeseries: keys('timeseries'),
      attributes: keys('attributes'),
    });
  }

  private createForm(device?: MtConnectDeviceConfig) {
    const text = (value: string) => this.fb.nonNullable.control(value);
    return this.fb.nonNullable.group({
      url: [device?.url ?? '', [Validators.required, Validators.pattern(/^\s*\S+\s*$/)]],
      security: this.fb.nonNullable.group({
        type: this.fb.nonNullable.control<'anonymous' | 'basic'>(device?.security?.type === 'basic' ? 'basic' : 'anonymous'),
        username: text(device?.security?.username ?? ''),
        password: text(device?.security?.password ?? ''),
      }),
      sslVerify: [!!device?.sslVerify],
      timeoutMs: [device?.timeoutMs ?? MTCONNECT_DEFAULT_TIMEOUT, [Validators.required, Validators.min(100)]],
      pollPeriod: [device?.pollPeriod ?? MTCONNECT_DEFAULT_POLL_PERIOD, [Validators.required, Validators.min(100)]],
      deviceName: [device?.deviceName ?? '', [Validators.required, Validators.pattern(/\S/),
        c => this.data.others.some(d => d.deviceName === (c.value ?? '').trim()) ? { taken: true } : null]],
      deviceType: text(device?.deviceType ?? 'default'),
      alarms: this.fb.nonNullable.group({
        enabled: [device?.alarms?.enabled ?? MTCONNECT_DEFAULT_ALARMS.enabled],
        severity: this.fb.nonNullable.control<MtConnectSeverity>(device?.alarms?.severity ?? MTCONNECT_DEFAULT_ALARMS.severity),
        warnings: [device?.alarms?.warnings ?? MTCONNECT_DEFAULT_ALARMS.warnings],
      }),
    });
  }

  private connection(): MtConnectConnection {
    return mtconnectConnection(this.form.getRawValue());
  }

  private words(e: any): string {
    return e?.status || !e?.message ? this.translate.instant('gateway.mtconnect.gateway-unreachable') : e.message;
  }

  private forget(): void {
    this.asked = '';
    this.search$?.unsubscribe();
    this.read$?.unsubscribe();
    clearTimeout(this.refresh);
    this.finding.set(false);
    this.loading.set(false);
    this.error.set(null);
    this.switchedOff.set(false);
    if (!this.data.device) {
      this.machines.set([]);
      this.selected.set(null);
      this.rows.set([]);
    }
  }

  private found(machines: MtConnectMachine[]): void {
    const before = this.selected();
    const same = before && (machines.find(m => m.machine === before.machine)
      ?? machines.find(m => !!m.machineName && m.machineName === before.machineName));
    this.machines.set(machines);
    const free = machines.filter(m => !this.taken(m));
    if (same) {
      this.use(same);
    } else if (!before && free.length === 1) {
      this.use(free[0]);
    } else if (!machines.length) {
      this.error.set(this.translate.instant('gateway.mtconnect.no-machine-found'));
    } else if (before) {
      this.selected.set(null);
      this.error.set(this.translate.instant('gateway.mtconnect.machine-gone', { name: before.machineName || before.machine }));
    }
  }

  private use(machine: MtConnectMachine): void {
    this.selected.set(machine);
    this.error.set(null);
    const name = this.form.controls.deviceName;
    if (!this.data.device && !name.dirty) {
      name.setValue(machine.machineName || mtconnectMachineModel(machine) || machine.machine);
      name.markAsTouched();
    }
    this.loading.set(true);
    this.read(true);
  }

  /** The machine's values; once with their descriptions, then again and again without. */
  private read(describe: boolean): void {
    clearTimeout(this.refresh);
    this.read$?.unsubscribe();
    const { machine, machineName } = this.selected();
    this.read$ = mtconnectCall<MachineValues>(this.deviceService, this.data.gateway, 'values',
      { connection: this.connection(), machine, machineName, describe }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ available, values }) => {
        this.loading.set(false);
        this.error.set(null);
        this.switchedOff.set(!available);
        if (describe) {
          this.fill(values);
        } else {
          this.renew(values);
        }
        this.refresh = setTimeout(() => this.read(false), REFRESH);
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(this.words(e));
        this.refresh = setTimeout(() => this.read(describe), 2 * REFRESH);
      },
    });
  }

  /** All the machine has into the list. A new machine starts with the standard keys. */
  private fill(values: MtConnectValue[]): void {
    const standard = mtconnectStandardKeys(values);
    const before = this.rows();
    const fresh = !this.data.device && !before.length;
    const taken = new Set([...before.map(r => r.key), ...[...standard.values()].map(k => k.tag)]);
    const sources = new Map(before.map(r => [r.id, this.itemId(r.address, values)]));
    const added: ValueRow[] = [];
    const now = new Map<number, Partial<ValueRow>>();
    for (const value of values) {
      const described = {
        source: value.address,
        label: value.category === 'DERIVED' ? this.translate.instant(`gateway.mtconnect.derived.${value.address.slice(1)}`) : mtconnectLabel(value),
        place: value.category === 'DERIVED' ? '' : mtconnectPlace(value),
        unit: value.unit,
      };
      const rows = before.filter(r => sources.get(r.id) === value.address);
      if (rows.length) {
        rows.forEach(r => now.set(r.id, { ...described, live: mtconnectFormat(value, r.saved.multiplier) }));
        continue;
      }
      const { tag, ...saved } = standard.get(value.address) ?? { tag: mtconnectSuggestKey(value, taken) };
      taken.add(tag);
      added.push(this.row({
        ...described, address: value.address, key: tag, saved, on: fresh && standard.has(value.address),
        as: 'timeseries', live: mtconnectFormat(value, (saved as Partial<MtConnectKey>).multiplier),
      }));
    }
    const order = [...standard.keys()];
    const rank = (r: ValueRow) => order.includes(r.address) ? order.indexOf(r.address) : order.length;
    this.rows.set([...before.map(r => ({ ...r, ...now.get(r.id) })), ...added.sort((a, b) => rank(a) - rank(b))]);
  }

  private renew(values: MtConnectValue[]): void {
    const now = new Map(values.map(v => [v.address, v.value]));
    this.rows.update(rows => rows.map(r => ({
      ...r, live: mtconnectFormat({ value: now.get(r.source), unit: r.unit }, r.saved.multiplier),
    })));
  }

  private itemId(address: string, values: MtConnectValue[]): string {
    if (values.some(v => v.address === address)) {
      return address;
    }
    const [item, part] = [address.split('[')[0], address.match(/\[([^\]]+)\]$/)?.[1]];
    return values.find(v => v.name === item && (v.part ?? undefined) === part)?.address ?? address;
  }

  private row(row: Partial<ValueRow> & Pick<ValueRow, 'address' | 'key'>): ValueRow {
    return { id: this.nextId++, source: row.address, label: '', place: '', live: '', on: false, as: 'timeseries', saved: {}, ...row };
  }

  private findProblems(rows: ValueRow[]): Map<number, string> {
    const problems = new Map<number, string>();
    const seen = new Set<string>();
    for (const row of rows.filter(r => r.on)) {
      const key = row.key.trim();
      const name = `${row.as}/${key}`;
      if (!key) {
        problems.set(row.id, 'gateway.mtconnect.key-required');
      } else if (seen.has(name)) {
        problems.set(row.id, 'gateway.mtconnect.key-taken');
      }
      seen.add(name);
    }
    return problems;
  }
}
