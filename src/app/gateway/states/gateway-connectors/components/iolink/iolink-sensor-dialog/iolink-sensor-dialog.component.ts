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

import { ChangeDetectionStrategy, Component, DestroyRef, Inject, OnInit, computed, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { FormControl, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Observable, from, of } from 'rxjs';
import { catchError, concatMap, map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AppState, DeviceService } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { DeviceProfileNameAutocompleteComponent } from '../../../../../shared/public-api';
import {
  IOLINK_DEFAULT_PARAMETER_PERIOD,
  IOLINK_DEFAULT_POLL_PERIOD,
  IOLINK_DEFAULT_WAVEFORM_PERIOD,
  IOLINK_HEALTH_VALUES,
  IoLinkDeviceConfig,
  IoLinkGateway,
  IoLinkKey,
  IoLinkPort,
  IoLinkValue,
  iolinkCall,
  iolinkForHealth,
  iolinkFormatValue,
  iolinkIsSpare,
  iolinkSortValues,
  iolinkSuggestKey,
  iolinkValueName,
} from '../../../models/public-api';
import {
  IoLinkAddValueDialogComponent,
  IoLinkAddValueDialogData,
  IoLinkAddedValue,
} from '../iolink-add-value-dialog/iolink-add-value-dialog.component';

export interface IoLinkSensorDialogData {
  gateway: IoLinkGateway;
  port: number;
  /** The sensor on the port now, when the master could be asked. */
  found?: IoLinkPort;
  /** What was set up before. */
  device?: IoLinkDeviceConfig;
  takenNames: string[];
}

interface ValueRow {
  id: number;
  address: string;
  label: string;
  live: string;
  key: string;
  on: boolean;
  as: 'timeseries' | 'attributes';
  /** Not one the sensor offers by itself: the user can take it away. */
  own: boolean;
  setting: boolean;
  writable: boolean;
  /** The saved key, for what this dialog does not show. */
  saved: Partial<IoLinkKey>;
  savedUpdate?: IoLinkKey;
}

/** How long after an answer the live values are asked for again, ms. */
const REFRESH = 2000;

@Component({
  selector: 'st-iolink-sensor-dialog',
  templateUrl: './iolink-sensor-dialog.component.html',
  styleUrls: ['./iolink-sensor-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule, DeviceProfileNameAutocompleteComponent],
})
export class IoLinkSensorDialogComponent extends DialogComponent<IoLinkSensorDialogComponent, IoLinkDeviceConfig> implements OnInit {

  readonly isInput: boolean;
  readonly title: string;
  readonly notice: string;

  readonly deviceName: FormControl<string>;
  readonly deviceType: FormControl<string>;
  readonly pollPeriod: FormControl<number>;
  readonly parameterPeriod: FormControl<number>;

  /** Minutes between two waveforms; only for a sensor that has one. */
  readonly waveformPeriod: FormControl<number>;

  readonly rows = signal<ValueRow[]>([]);
  readonly values = computed(() => this.rows().filter(r => !r.setting));
  readonly settings = computed(() => this.rows().filter(r => r.setting));
  readonly someOn = computed(() => this.values().some(r => r.on));
  readonly allOn = computed(() => this.values().every(r => r.on));
  readonly healthValues = IOLINK_HEALTH_VALUES;
  readonly hasWaveform: boolean;
  readonly health = signal(false);
  /** The address each Asset Health key is read from. */
  readonly healthFrom = signal<Record<string, string>>({});
  /** Offered for a vibration sensor, and where it was turned on before. */
  readonly healthOffered = computed(() => !this.isInput
    && (this.hasWaveform || this.health() || this.values().some(r => IOLINK_HEALTH_VALUES[0].name.test(r.label))));
  /** The measurements; the ones in use also while the sensor cannot be asked. */
  readonly healthChoices = computed(() => {
    const choices = new Map<string, string>();
    for (const row of this.values().filter(r => r.live !== 'On' && r.live !== 'Off')) {
      choices.set(row.address, row.live ? `${row.label} (${row.live})` : row.label);
    }
    for (const address of Object.values(this.healthFrom()).filter(a => a && !choices.has(a))) {
      choices.set(address, this.addressLabel(address));
    }
    return [...choices].map(([address, label]) => ({ address, label }));
  });
  readonly healthMissing = computed(() => this.health() && !this.hasWaveform
    && !IOLINK_HEALTH_VALUES.some(v => v.key !== 'temperature' && this.healthFrom()[v.key]));
  readonly problems = computed(() => this.findProblems(this.rows()));
  readonly anyProblem = computed(() => this.problems().size > 0);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly noDescription = signal(false);

  readonly byId = (_: number, row: ValueRow) => row.id;

  private nextId = 0;
  private refresh: ReturnType<typeof setTimeout>;
  /** The Asset Health keys as they were saved. */
  private readonly savedHealth = new Map<string, IoLinkKey>();
  /** Rows the Asset Health switch took out of the list below it. */
  private untickedByHealth: number[] = [];
  /** The keys the dialog cannot show, kept as they were. */
  private readonly otherUpdates: IoLinkKey[];

  constructor(
    protected store: Store<AppState>,
    protected router: Router,
    @Inject(MAT_DIALOG_DATA) public data: IoLinkSensorDialogData,
    public dialogRef: MatDialogRef<IoLinkSensorDialogComponent, IoLinkDeviceConfig>,
    private translate: TranslateService,
    private deviceService: DeviceService,
    private dialog: MatDialog,
    private destroyRef: DestroyRef,
  ) {
    super(store, router, dialogRef);
    const { device, found, port } = data;
    this.isInput = found ? found.status === 'input'
      : !!device && [...device.timeseries ?? [], ...device.attributes ?? []].some(k => /^input2?$/.test(k.address));
    const model = found?.productName || device?.sensorModel
      || translate.instant(this.isInput ? 'gateway.iolink-status.input' : 'gateway.iolink-sensor');
    this.title = translate.instant('gateway.iolink-sensor-title', { model, port });
    this.notice = device?.deviceId && found?.deviceId
      && (device.deviceId !== found.deviceId || device.vendorId !== found.vendorId)
      ? translate.instant('gateway.iolink-replace-notice', { before: device.sensorModel || device.deviceId, now: model }) : '';

    const suggested = found?.productName
      ? `${found.productName} ${found.serialNumber || translate.instant('gateway.iolink-port-n', { port })}`
      : `${data.gateway.connectorName} ${translate.instant('gateway.iolink-port-n', { port })}`;
    this.deviceName = new FormControl(device?.deviceName ?? suggested, {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/),
        c => data.takenNames.includes((c.value ?? '').trim()) ? { taken: true } : null],
    });
    this.deviceType = new FormControl(device?.deviceType ?? 'default', { nonNullable: true });
    this.pollPeriod = new FormControl(device?.pollPeriod ?? IOLINK_DEFAULT_POLL_PERIOD, {
      nonNullable: true, validators: [Validators.required, Validators.min(50)],
    });
    this.parameterPeriod = new FormControl(device?.parameterPeriod ?? IOLINK_DEFAULT_PARAMETER_PERIOD, {
      nonNullable: true, validators: [Validators.required, Validators.min(1000)],
    });

    this.hasWaveform = !!found?.hasWaveform || !!device?.waveform;
    this.waveformPeriod = new FormControl(device?.waveform?.periodMinutes ?? IOLINK_DEFAULT_WAVEFORM_PERIOD, {
      nonNullable: true, validators: [Validators.required, Validators.min(0)],
    });
    if (iolinkForHealth(device)) {
      this.health.set(true);
      for (const key of (device.timeseries ?? []).filter(k => IOLINK_HEALTH_VALUES.some(v => v.key === k.tag))) {
        this.savedHealth.set(key.tag, key);
      }
      this.healthFrom.set(Object.fromEntries([...this.savedHealth].map(([tag, key]) => [tag, key.address])));
    }

    const updates = [...device?.attributeUpdates ?? []];
    const saved = (keys: IoLinkKey[], as: ValueRow['as']): ValueRow[] => (keys ?? []).map((key) => {
      const setting = as === 'attributes' && key.address.startsWith('param:');
      const update = setting ? updates.findIndex(u => u.tag === key.tag && u.address === key.address) : -1;
      return this.row({
        address: key.address,
        label: key.name || this.addressLabel(key.address),
        key: key.tag,
        on: true,
        as,
        own: true,
        setting,
        writable: update >= 0,
        saved: key,
        savedUpdate: update >= 0 ? updates.splice(update, 1)[0] : undefined,
      });
    });
    this.rows.set([...saved((device?.timeseries ?? []).filter(k => this.savedHealth.get(k.tag) !== k), 'timeseries'), ...saved(device?.attributes, 'attributes')]);
    this.otherUpdates = updates;
    destroyRef.onDestroy(() => clearTimeout(this.refresh));
  }

  ngOnInit(): void {
    if (this.data.found?.values) {
      this.show(this.data.found.values, this.data.found.hasDescription);
    }
    this.readSettings();
    this.readLive();
  }

  patch(row: ValueRow, change: Partial<ValueRow>): void {
    this.rows.update(rows => rows.map(r => r.id === row.id ? { ...r, ...change } : r));
  }

  /**
   * The values Asset Health reads go out under its own keys. For a sensor
   * that is set up for the first time they are not sent a second time.
   */
  setHealth(on: boolean): void {
    this.health.set(on);
    if (!on) {
      this.rows.update(rows => rows.map(r => this.untickedByHealth.includes(r.id) ? { ...r, on: true } : r));
      this.untickedByHealth = [];
      return;
    }
    const from = { ...this.healthFrom() };
    for (const { key, name } of IOLINK_HEALTH_VALUES) {
      from[key] ||= this.values().find(r => name.test(r.label) && r.live !== 'On' && r.live !== 'Off')?.address ?? '';
    }
    this.healthFrom.set(from);
    if (!this.data.device) {
      const used = new Set(Object.values(from).filter(Boolean));
      this.untickedByHealth = this.values().filter(r => r.on && !r.own && used.has(r.address)).map(r => r.id);
      this.rows.update(rows => rows.map(r => this.untickedByHealth.includes(r.id) ? { ...r, on: false } : r));
    }
  }

  setHealthFrom(key: string, address: string): void {
    this.healthFrom.update(from => ({ ...from, [key]: address }));
  }

  toggleAll(on: boolean): void {
    this.rows.update(rows => rows.map(r => r.setting ? r : { ...r, on }));
  }

  removeRow(row: ValueRow): void {
    this.rows.update(rows => rows.filter(r => r.id !== row.id));
  }

  problem(row: ValueRow): string | undefined {
    return this.problems().get(row.id);
  }

  add(what: 'value' | 'setting'): void {
    this.dialog.open<IoLinkAddValueDialogComponent, IoLinkAddValueDialogData, IoLinkAddedValue[]>(
      IoLinkAddValueDialogComponent, {
        data: {
          gateway: this.data.gateway,
          port: this.data.port,
          what,
          takenAddresses: this.rows().filter(r => r.setting === (what === 'setting')).map(r => r.address),
          takenKeys: this.rows().map(r => r.key),
        },
        disableClose: true,
        panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
        autoFocus: false,
      }
    ).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((added) => {
      if (added?.length) {
        this.rows.update(rows => [...rows, ...added.map(value => this.row({
          address: value.address,
          label: value.label,
          live: value.live,
          key: value.key,
          on: true,
          as: what === 'setting' ? 'attributes' : 'timeseries',
          own: true,
          setting: what === 'setting',
          saved: value.multiplier ? { multiplier: value.multiplier } : {},
        }))]);
      }
    });
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  invalid(): boolean {
    return this.deviceName.invalid || this.pollPeriod.invalid || this.parameterPeriod.invalid || this.anyProblem()
      || (this.health() && (this.healthMissing() || (this.hasWaveform && this.waveformPeriod.invalid)));
  }

  save(): void {
    if (this.invalid()) {
      return;
    }
    const { device, found, port } = this.data;
    const kept = this.rows().filter(r => r.on);
    const key = (row: ValueRow): IoLinkKey => ({
      ...row.saved, tag: row.key.trim(), address: row.address, ...(row.setting ? { name: row.label } : {}),
    });
    this.dialogRef.close({
      ...device,
      port,
      deviceName: this.deviceName.value.trim(),
      deviceType: this.deviceType.value || 'default',
      pollPeriod: this.pollPeriod.value,
      parameterPeriod: this.parameterPeriod.value,
      ...(found?.deviceId ? { vendorId: found.vendorId, deviceId: found.deviceId } : {}),
      ...(found?.productName ? { sensorModel: found.productName } : {}),
      waveform: this.health() && this.hasWaveform ? { ...device?.waveform, periodMinutes: this.waveformPeriod.value } : undefined,
      timeseries: [...kept.filter(r => r.as === 'timeseries').map(key), ...this.healthKeys()],
      attributes: kept.filter(r => r.as === 'attributes').map(key),
      attributeUpdates: [
        ...kept.filter(r => r.writable).map(r => ({ ...r.savedUpdate, tag: r.key.trim(), address: r.address })),
        ...this.otherUpdates,
      ],
      rpc: device?.rpc ?? [],
    });
  }

  private healthKeys(): IoLinkKey[] {
    if (!this.health()) {
      return [];
    }
    return IOLINK_HEALTH_VALUES.filter(({ key }) => this.healthFrom()[key]).map(({ key }) => {
      const address = this.healthFrom()[key];
      const saved = this.savedHealth.get(key);
      if (saved?.address === address) {
        return saved;
      }
      const multiplier = this.values().find(r => r.address === address)?.saved.multiplier;
      return { tag: key, address, ...(multiplier ? { multiplier } : {}) };
    });
  }

  private row(row: Partial<ValueRow> & Pick<ValueRow, 'address' | 'key'>): ValueRow {
    return {
      id: this.nextId++, label: '', live: '', on: false, as: 'timeseries', own: false,
      setting: false, writable: false, saved: {}, ...row,
    };
  }

  /** What a saved address says by itself, until the sensor names it. */
  private addressLabel(address: string): string {
    const field = address.match(/^(?:pd|param:[\d.]+):(.+)$/)?.[1];
    if (field) {
      return iolinkValueName({ name: field, address });
    }
    if (/^input2?$/.test(address)) {
      return iolinkValueName({ name: '', address });
    }
    const index = address.match(/^param:([\d.]+)/)?.[1];
    return index ? this.translate.instant('gateway.iolink-setting-n', { index })
      : this.translate.instant('gateway.iolink-raw-part', { address: address.split('@')[1] ?? address });
  }

  /** Live values into the rows; the ones not set up yet join the list. */
  private show(values: IoLinkValue[], described: boolean): void {
    this.noDescription.set(described === false);
    // A sensor that is set up for the first time starts with everything on
    // that means something.
    const fresh = !this.data.device;
    this.rows.update((rows) => {
      const result = [...rows];
      for (const value of iolinkSortValues(values)) {
        const label = iolinkValueName(value) || this.translate.instant('gateway.iolink-raw-data');
        const live = iolinkFormatValue(value);
        let known = false;
        result.forEach((row, i) => {
          if (!row.setting && row.address === value.address) {
            known = true;
            const calibrated = this.calibrated(row, value.value);
            result[i] = { ...row, label, own: false, live: iolinkFormatValue({ ...value, value: calibrated }) };
          }
        });
        if (!known) {
          result.push(this.row({
            address: value.address,
            label,
            live,
            key: iolinkSuggestKey({ ...value, name: value.name || 'raw_data' }, result.map(r => r.key)),
            on: fresh && !iolinkIsSpare(value),
          }));
        }
      }
      return result;
    });
  }

  private calibrated(row: ValueRow, value: unknown): unknown {
    return typeof value === 'number' && row.saved.multiplier ? value * row.saved.multiplier : value;
  }

  private readLive(): void {
    const { gateway, port } = this.data;
    iolinkCall<{ values: IoLinkValue[]; hasDescription: boolean }>(this.deviceService, gateway, 'values', { port }).pipe(
      concatMap(({ values, hasDescription }) => {
        const offered = new Set(values.map(v => v.address));
        const rest = this.values().filter(r => !offered.has(r.address)).map(r => r.address);
        return this.readEach(rest).pipe(map(read => ({ values, hasDescription, read })));
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: ({ values, hasDescription, read }) => {
        this.loading.set(false);
        this.error.set(null);
        this.show(values, hasDescription);
        this.fill(read, false);
        this.refresh = setTimeout(() => this.readLive(), REFRESH);
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(e?.status || !e?.message ? this.translate.instant('gateway.iolink-gateway-unreachable') : e.message);
        this.refresh = setTimeout(() => this.readLive(), 2 * REFRESH);
      },
    });
  }

  private readSettings(): void {
    const { gateway, port } = this.data;
    const addresses = this.settings().map(r => r.address);
    this.readEach(addresses.filter(a => a.includes('@')))
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe(read => this.fill(read, true));
    // With their units, and once for all the fields of one.
    const parameters = new Set(addresses.map(a => a.match(/^param:([\d.]+)(?!.*@)/)?.[1]).filter(Boolean));
    from(parameters).pipe(
      concatMap((parameter) => {
        const [index, subindex] = parameter.split('.').map(Number);
        return iolinkCall<IoLinkValue[]>(this.deviceService, gateway, 'readParameter', { port, index, subindex }).pipe(
          catchError(() => of([] as IoLinkValue[]))
        );
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(values => this.rows.update(rows => rows.map((row) => {
      const value = row.setting && values.find(v => v.address === row.address);
      return value ? { ...row, live: iolinkFormatValue(value) } : row;
    })));
  }

  /** The values at these addresses; one the sensor refuses is left out. */
  private readEach(addresses: string[]): Observable<Map<string, unknown>> {
    const read = new Map<string, unknown>();
    if (!addresses.length) {
      return of(read);
    }
    const { gateway, port } = this.data;
    return new Observable(subscriber => from(new Set(addresses)).pipe(
      concatMap(address => iolinkCall(this.deviceService, gateway, 'get', { port, address }).pipe(
        map(value => read.set(address, value)),
        catchError(() => of(read))
      ))
    ).subscribe({ error: e => subscriber.error(e), complete: () => { subscriber.next(read); subscriber.complete(); } }));
  }

  private fill(read: Map<string, unknown>, setting: boolean): void {
    if (read.size) {
      this.rows.update(rows => rows.map(r => r.setting === setting && read.has(r.address)
        ? { ...r, live: iolinkFormatValue({ value: this.calibrated(r, read.get(r.address)) }) } : r));
    }
  }

  private findProblems(rows: ValueRow[]): Map<number, string> {
    const problems = new Map<number, string>();
    const seen = new Set<string>(this.healthKeys().map(k => `timeseries/${k.tag}`));
    for (const row of rows.filter(r => r.on)) {
      const key = row.key.trim();
      const name = `${row.as}/${key}`;
      if (!key) {
        problems.set(row.id, 'gateway.iolink-key-required');
      } else if (seen.has(name)) {
        problems.set(row.id, 'gateway.iolink-key-taken');
      }
      seen.add(name);
    }
    return problems;
  }
}
