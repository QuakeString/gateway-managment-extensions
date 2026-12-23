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

import { ChangeDetectionStrategy, Component, computed, inject, signal, Signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { SharedModule } from '@shared/public-api';
import { ProfinetIolinkRead, ProfinetKey, ProfinetSensorFile, ProfinetValueType } from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import { decodeGsdml } from '../profinet-gsdml';
import {
  ioddIsSpare,
  ioddKey,
  ioddRead,
  ioddSuggestKey,
  ioddSuggestParameterKey,
  IoddDocument,
  IoddParameter,
  IoddValue,
  packIodd,
  parseIodd,
  readIoddFile,
  unpackIodd,
} from '../iodd';

/** A port of an IO-Link master, configured in the device. */
export interface IoLinkPort {
  slot: number;
  subslot: number;
  inputLength: number;
  name: string;
}

/** `Port S1` of `Port S1: IO-Link 32I / 0O + PQI`. */
export function portShortName(port: IoLinkPort): string {
  return port.name.split(':')[0];
}

export function isAtPort(place: { slot: number; subslot?: number | string }, port: IoLinkPort): boolean {
  return place.slot === port.slot && Number(place.subslot ?? 1) === port.subslot;
}

export interface ProfinetSensorDialogData {
  port: IoLinkPort;
  /** The sensor's order number as the device reports it; it may come later. */
  sensor: Signal<string | undefined>;
  /** The device's time series and schedule, those of other ports included. */
  keys: ProfinetKey[];
  reads: ProfinetIolinkRead[];
  /** An IODD just chosen, or the one remembered for the port. */
  file?: File;
  remembered?: ProfinetSensorFile;
}

/** The device's lists with the port's values as chosen. */
export interface ProfinetSensorDialogResult {
  keys: ProfinetKey[];
  reads: ProfinetIolinkRead[];
  file: ProfinetSensorFile;
}

interface ValueRow {
  value: IoddValue;
  place: string;
  key: string;
  selected: boolean;
  /** The key that reads this value already; its other settings are kept. */
  source?: Partial<ProfinetKey>;
}

interface ParameterRow {
  parameter: IoddParameter;
  selected: boolean;
  period: number;
  /** Filled when it is selected. */
  values: ValueRow[];
  source?: ProfinetIolinkRead;
}

const DEFAULT_PERIOD_S = 60;
const MAX_PERIOD_S = 86400;

/**
 * The values of the sensor on an IO-Link port, by its description file
 * (IODD): the master's own GSDML gives a port's data as one block of bytes
 * only. Those the sensor sends get a key each; those it only gives when asked
 * can be put on a schedule. What is chosen already is ticked, so the same
 * dialog changes it later.
 */
@Component({
  selector: 'st-profinet-sensor-dialog',
  templateUrl: './profinet-sensor-dialog.component.html',
  styleUrls: ['./profinet-sensor-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, FormsModule, SharedModule],
  host: { '[class.st-full]': 'full()' },
})
export class ProfinetSensorDialogComponent {

  readonly data = inject<ProfinetSensorDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<MatDialogRef<ProfinetSensorDialogComponent, ProfinetSensorDialogResult>>(MatDialogRef);

  readonly port = this.data.port;
  readonly portName = portShortName(this.port);

  readonly view = signal<'live' | 'schedule'>('live');
  readonly full = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly iodd = signal<IoddDocument | null>(null);

  readonly variant = signal(0);
  readonly rows = signal<ValueRow[]>([]);
  readonly removeRaw = signal(true);
  /** Fields without a meaning are folded away. */
  readonly showSpare = signal(false);

  readonly parameters = signal<ParameterRow[]>([]);
  readonly search = signal('');
  readonly period = signal(DEFAULT_PERIOD_S);

  readonly processData = computed(() => this.iodd()?.processData[this.variant()]);

  /** The sensor on the port is not one the IODD is for. */
  readonly otherSensor = computed(() => {
    const sensor = this.data.sensor()?.trim().toLowerCase();
    const products = (this.iodd()?.products ?? []).map(p => p.toLowerCase());
    return !!sensor && !!products.length && !products.some(p => sensor.startsWith(p) || p.startsWith(sensor));
  });

  readonly tooLong = computed(() => (this.processData()?.length ?? 0) > this.port.inputLength);

  /** The IODD names what a field holds unless the sensor was set otherwise. */
  readonly byDefault = computed(() => this.rows().some(r => r.selected && /\bdefault:/i.test(r.value.name)));

  readonly rawKeys = this.data.keys.filter(k => this.atPort(k) && k.type === ProfinetValueType.BYTES && !k.offset);

  readonly shownRows = computed(() => this.rows().filter(r => this.showSpare() || r.selected || !ioddIsSpare(r.value)));

  readonly spareCount = computed(() => this.showSpare() ? 0 : this.rows().length - this.shownRows().length);

  readonly shownParameters = computed(() => searchFilter(this.parameters(), this.search(),
    r => [r.parameter.name, ...r.parameter.values.map(v => v.name)]));

  readonly liveChosen = computed(() => this.rows().filter(r => r.selected));

  readonly readsChosen = computed(() => this.parameters()
    .map(row => ({ row, values: row.selected ? row.values.filter(v => v.selected) : [] }))
    .filter(r => r.values.length));

  readonly scheduleCount = computed(() => this.readsChosen().reduce((sum, r) => sum + r.values.length, 0));

  /** Names that may not be used: of keys this dialog does not show, or shown twice. */
  private readonly takenNames = computed(() => {
    const own = new Set<unknown>([
      ...this.rows().map(r => r.source),
      ...this.parameters().flatMap(p => p.source?.timeseries ?? []),
      ...(this.rawRemoved() ? this.rawKeys : []),
    ]);
    const count = new Map<string, number>();
    for (const r of [...this.liveChosen(), ...this.readsChosen().flatMap(p => p.values)]) {
      const name = r.key.trim();
      count.set(name, (count.get(name) ?? 0) + 1);
    }
    return new Set([
      ...[...this.data.keys, ...this.data.reads.flatMap(r => r.timeseries)].filter(k => !own.has(k)).map(k => k.key),
      ...[...count].filter(([, n]) => n > 1).map(([name]) => name),
    ]);
  });

  /** The raw key goes only when named ones take its place. */
  readonly rawRemoved = computed(() => this.removeRaw() && this.liveChosen().length > 0);

  readonly canApply = computed(() => !!this.iodd() && !this.busy()
    && !(this.tooLong() && this.liveChosen().length)
    && [...this.liveChosen(), ...this.readsChosen().flatMap(p => p.values)].every(r => !this.nameError(r))
    && this.readsChosen().every(p => this.validPeriod(p.row.period)));

  constructor() {
    if (this.data.file) {
      this.load(this.data.file.arrayBuffer()
        .then(buffer => readIoddFile(new Uint8Array(buffer)))
        .then(xml => parseIodd(decodeGsdml(xml))));
    } else if (this.data.remembered) {
      this.load(unpackIodd(this.data.remembered.data));
    }
  }

  onFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.load(file.arrayBuffer()
        .then(buffer => readIoddFile(new Uint8Array(buffer)))
        .then(xml => parseIodd(decodeGsdml(xml))));
    }
  }

  private load(reading: Promise<IoddDocument>): void {
    this.error.set('');
    this.busy.set(true);
    reading
      .then(doc => {
        if (!doc.processData.some(pd => pd.values.length) && !doc.parameters.length) {
          throw new Error('it describes no values of the sensor');
        }
        this.iodd.set(doc);
        // The setting whose places the port's keys have.
        const uses = doc.processData.map(pd => pd.values.filter(v => this.sourceOf(v)).length);
        this.showVariant(Math.max(0, uses.indexOf(Math.max(...uses))));
        this.parameters.set(doc.parameters.map(p => this.parameterRow(p)));
        this.search.set('');
        if (!this.rows().length) {
          this.view.set('schedule');
        }
      })
      .catch((e: Error) => this.error.set(e.message))
      .finally(() => this.busy.set(false));
  }

  showVariant(index: number): void {
    this.variant.set(index);
    this.showSpare.set(false);
    const taken = this.existingNames();
    const values = this.processData()?.values ?? [];
    const first = !values.some(v => this.sourceOf(v));
    const rank = (v: IoddValue) => ioddIsSpare(v) ? 2 : v.place?.type === ProfinetValueType.BOOL ? 1 : 0;
    this.removeRaw.set(first);
    this.rows.set([...values]
      .sort((a, b) => rank(a) - rank(b))
      .map(value => {
        const source = this.sourceOf(value);
        return {
          value,
          source,
          place: this.placeText(value),
          key: source?.key ?? this.unique(ioddSuggestKey(value), taken),
          selected: !!source || (first && !!value.place && !ioddIsSpare(value)),
        };
      }));
  }

  change(row: ValueRow, patch: Partial<ValueRow>): void {
    this.rows.update(rows => rows.map(r => r === row ? { ...r, ...patch } : r));
  }

  selectParameter(row: ParameterRow, selected: boolean): void {
    const taken = this.existingNames();
    [...this.liveChosen(), ...this.readsChosen().flatMap(p => p.values)].forEach(r => taken.add(r.key.trim()));
    const values = row.values.length ? row.values : row.parameter.values.map((value): ValueRow => ({
      value,
      place: value.place.type,
      key: this.unique(ioddSuggestParameterKey(row.parameter, value), taken),
      selected: !ioddIsSpare(value),
    }));
    this.changeParameter(row, { selected, values, ...(row.source ? {} : { period: this.period() }) });
  }

  changeParameter(row: ParameterRow, patch: Partial<ParameterRow>): void {
    this.parameters.update(rows => rows.map(r => r === row ? { ...r, ...patch } : r));
  }

  changeValue(row: ParameterRow, value: ValueRow, patch: Partial<ValueRow>): void {
    this.changeParameter(row, { values: row.values.map(v => v === value ? { ...v, ...patch } : v) });
  }

  /** For all that are ticked, and the next ones. */
  setPeriod(seconds: number): void {
    this.period.set(seconds);
    this.parameters.update(rows => rows.map(r => r.selected ? { ...r, period: seconds } : r));
  }

  validPeriod(seconds: number): boolean {
    return Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_PERIOD_S;
  }

  /** Why a chosen value's key cannot be used, as a text's key. */
  nameError(row: ValueRow): string {
    const name = row.key.trim();
    return !row.selected ? '' : !name ? 'gateway.key-required'
      : this.takenNames().has(name) ? 'gateway.profinet-iodd-duplicate' : '';
  }

  toggleFull(): void {
    this.full.update(full => !full);
    this.dialogRef.updateSize(this.full() ? '100vw' : '', this.full() ? '100vh' : '');
  }

  cancel(): void {
    this.dialogRef.close();
  }

  apply(): void {
    if (!this.canApply()) {
      return;
    }
    const live = this.rows();
    const raw = this.rawRemoved() ? this.rawKeys : [];
    const keys = this.data.keys.filter(k => !raw.includes(k)).flatMap(k => {
      const row = live.find(r => r.source === k);
      return !row ? [k] : row.selected ? [{ ...k, key: row.key.trim() }] : [];
    });
    keys.push(...live.filter(r => r.selected && !r.source)
      .map(r => ioddKey(r.value, r.key.trim(), this.port.slot, this.port.subslot)));
    const chosen = this.readsChosen().map(({ row, values }) => ({
      source: row.source,
      read: {
        ...row.source,
        ...ioddRead(row.parameter, values.map(v => ({ value: v.value, key: v.key.trim(), source: v.source })),
          this.port, row.period),
      },
    }));
    const shown = this.parameters().map(p => p.source);
    const reads = this.data.reads.flatMap(r => {
      const now = chosen.find(c => c.source === r);
      return now ? [now.read] : shown.includes(r) ? [] : [r];
    });
    reads.push(...chosen.filter(c => !c.source).map(c => c.read));
    this.busy.set(true);
    const doc = this.iodd();
    packIodd(doc).then(packed => this.dialogRef.close({
      keys,
      reads,
      file: { slot: this.port.slot, subslot: this.port.subslot, sensor: doc.products[0] || doc.deviceName, data: packed },
    })).catch((e: Error) => {
      this.busy.set(false);
      this.error.set(e.message);
    });
  }

  private parameterRow(parameter: IoddParameter): ParameterRow {
    const source = this.data.reads.find(r => isAtPort(r, this.port) && r.index === parameter.index);
    if (!source) {
      return { parameter, selected: false, period: this.period(), values: [] };
    }
    const taken = this.existingNames();
    return {
      parameter,
      source,
      selected: true,
      period: source.periodSeconds ?? DEFAULT_PERIOD_S,
      values: parameter.values.map(value => {
        const key = source.timeseries.find(k => this.samePlace(k, value));
        return {
          value,
          source: key,
          place: value.place.type,
          key: key?.key ?? this.unique(ioddSuggestParameterKey(parameter, value), taken),
          selected: !!key,
        };
      }),
    };
  }

  private sourceOf(value: IoddValue): ProfinetKey | undefined {
    return this.data.keys.find(k => this.atPort(k) && this.samePlace(k, value));
  }

  private samePlace(k: Partial<ProfinetKey>, value: IoddValue): boolean {
    return !!value.place && k.type === value.place.type && (k.offset ?? 0) === value.place.offset
      && (k.bit ?? null) === (value.place.bit ?? null);
  }

  private atPort(k: ProfinetKey): boolean {
    return isAtPort(k, this.port) && (k.area ?? 'input') === 'input';
  }

  private existingNames(): Set<string> {
    return new Set([...this.data.keys, ...this.data.reads.flatMap(r => r.timeseries)].map(k => k.key));
  }

  /** Another port has the same sensor: its keys carry the port's name. */
  private unique(base: string, taken: Set<string>): string {
    const port = this.portName.replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
    let key = taken.has(base) ? `${port}_${base}` : base;
    for (let n = 2; taken.has(key); n++) {
      key = `${port}_${base}_${n}`;
    }
    taken.add(key);
    return key;
  }

  private placeText(value: IoddValue): string {
    const p = value.place;
    return p ? `${p.offset}${p.bit !== undefined ? `.${p.bit}` : ''} · ${p.type}` : '';
  }
}
