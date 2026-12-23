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

import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { ProfinetKey, ProfinetValueType } from '../../../models/public-api';
import { decodeGsdml } from '../profinet-gsdml';
import {
  ioddIsSpare,
  ioddKey,
  ioddSuggestKey,
  IoddDocument,
  IoddValue,
  parseIodd,
  readIoddFile,
} from '../iodd';

/** A port of an IO-Link master, configured in the device. */
export interface IoLinkPort {
  slot: number;
  subslot: number;
  inputLength: number;
  name: string;
  /** The sensor's order number, if the device was asked for it. */
  sensor?: string;
}

/** The keys to add, and the port's raw ones they replace. */
export interface SensorKeys {
  add: ProfinetKey[];
  remove: ProfinetKey[];
}

interface ValueRow {
  value: IoddValue;
  place: string;
  key: string;
  selected: boolean;
  /** The key that reads this place already. */
  present?: string;
}

/**
 * Names the values of the sensor on an IO-Link port from its description
 * file (IODD): the master's own GSDML gives a port's data as one block of
 * bytes only.
 */
@Component({
  selector: 'st-profinet-sensor-import',
  templateUrl: './profinet-sensor-import.component.html',
  styleUrls: ['./profinet-sensor-import.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class ProfinetSensorImportComponent {

  readonly ports = input.required<IoLinkPort[]>();
  readonly keys = input.required<ProfinetKey[]>();

  readonly keysChosen = output<SensorKeys>();
  /** A file was opened: the sensor's order number is worth asking for. */
  readonly opened = output<void>();

  readonly port = signal<IoLinkPort | null>(null);
  readonly iodd = signal<IoddDocument | null>(null);
  readonly variant = signal(0);
  readonly rows = signal<ValueRow[]>([]);
  readonly removeRaw = signal(true);
  readonly error = signal('');
  readonly added = signal<{ port: string; count: number } | null>(null);

  /** The port as it is now: its sensor may be known only later. */
  readonly current = computed(() => {
    const port = this.port();
    return port && (this.ports().find(p => p.slot === port.slot && p.subslot === port.subslot) ?? null);
  });

  readonly processData = computed(() => this.iodd()?.processData[this.variant()]);

  /** The sensor on the port is not one the IODD is for. */
  readonly otherSensor = computed(() => {
    const sensor = this.current()?.sensor?.trim().toLowerCase();
    const products = (this.iodd()?.products ?? []).map(p => p.toLowerCase());
    return !!sensor && !!products.length && !products.some(p => sensor.startsWith(p) || p.startsWith(sensor));
  });

  readonly tooLong = computed(() => !!this.current() && (this.processData()?.length ?? 0) > this.current().inputLength);

  /** The IODD names what a field holds unless the sensor was set otherwise. */
  readonly byDefault = computed(() => this.rows().some(r => r.selected && /\bdefault:/i.test(r.value.name)));

  readonly rawKeys = computed(() => this.keys().filter(k => this.atPort(k)
    && k.type === ProfinetValueType.BYTES && !k.offset));

  readonly chosen = computed(() => this.rows().filter(r => r.selected));

  readonly canAdd = computed(() => {
    const names = this.chosen().map(r => r.key.trim());
    return !this.tooLong() && names.length > 0 && names.every(n => n) && !names.some((_, i) => this.nameTaken(i, names));
  });

  choose(port: IoLinkPort, file: HTMLInputElement): void {
    this.port.set(port);
    file.click();
  }

  onFile(file: HTMLInputElement): void {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) {
      return;
    }
    this.error.set('');
    this.added.set(null);
    this.iodd.set(null);
    this.opened.emit();
    chosen.arrayBuffer()
      .then(buffer => readIoddFile(new Uint8Array(buffer)))
      .then(xml => {
        const doc = parseIodd(decodeGsdml(xml));
        if (!doc.processData.some(pd => pd.values.length)) {
          throw new Error('it describes no values that the sensor sends');
        }
        this.iodd.set(doc);
        this.removeRaw.set(true);
        this.showVariant(0);
      })
      .catch((e: Error) => this.error.set(e.message));
  }

  showVariant(index: number): void {
    this.variant.set(index);
    const taken = new Set(this.keys().map(k => k.key));
    const rank = (v: IoddValue) => ioddIsSpare(v) ? 2 : v.place?.type === ProfinetValueType.BOOL ? 1 : 0;
    this.rows.set([...this.processData().values]
      .sort((a, b) => rank(a) - rank(b))
      .map(value => {
        const present = value.place && this.keys().find(k => this.atPort(k) && k.type === value.place.type
          && (k.offset ?? 0) === value.place.offset && (k.bit ?? null) === (value.place.bit ?? null))?.key;
        const key = present ?? this.unique(ioddSuggestKey(value), taken);
        return {
          value,
          place: this.placeText(value),
          key,
          present,
          selected: !!value.place && !present && !ioddIsSpare(value),
        };
      }));
  }

  change(row: ValueRow, patch: Partial<ValueRow>): void {
    this.rows.update(rows => rows.map(r => r === row ? { ...r, ...patch } : r));
  }

  /** The key's name is used twice. */
  duplicate(row: ValueRow): boolean {
    const chosen = this.chosen();
    const i = chosen.indexOf(row);
    return i >= 0 && this.nameTaken(i, chosen.map(r => r.key.trim()));
  }

  add(): void {
    const port = this.current();
    if (!port || !this.canAdd()) {
      return;
    }
    const add = this.chosen().map(r => ioddKey(r.value, r.key.trim(), port.slot, port.subslot));
    this.keysChosen.emit({ add, remove: this.removeRaw() ? this.rawKeys() : [] });
    this.added.set({ port: port.name, count: add.length });
    this.iodd.set(null);
  }

  private nameTaken(index: number, names: string[]): boolean {
    const removed = this.removeRaw() ? this.rawKeys() : [];
    return names.some((n, i) => i !== index && n === names[index])
      || this.keys().some(k => k.key === names[index] && !removed.includes(k));
  }

  private atPort(k: ProfinetKey): boolean {
    const port = this.port();
    return !!port && k.slot === port.slot && Number(k.subslot ?? 1) === port.subslot && (k.area ?? 'input') === 'input';
  }

  /** Another port has the same sensor: its keys carry the port's name. */
  private unique(base: string, taken: Set<string>): string {
    const port = this.port().name.split(':')[0].replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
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
