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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, model, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PageEvent } from '@angular/material/paginator';
import { TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { DeviceService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { searchFilter } from '../../models/fuzzy-search';
import { gatewayCall, GatewayDeviceInfo, GatewayValue, shownValue, ValueRef, valueRefId } from './local-server.models';

export interface PickedValue extends ValueRef {
  value: any;
}

interface ValueRow extends PickedValue {
  id: string;
  shown: string;
  added: boolean;
  refused: string;
  stale: boolean;
}

/** Choose from every value the gateway's connectors have read, device by device. */
@Component({
  selector: 'st-gateway-value-picker',
  templateUrl: './gateway-value-picker.component.html',
  styleUrls: ['./local-server.scss', './gateway-value-picker.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class GatewayValuePickerComponent implements OnInit {

  readonly pageSize = 50;

  readonly gatewayDeviceId = input.required<string>();
  /** The ids (`valueRefId`) that are in the list already. */
  readonly added = input<ReadonlySet<string>>(new Set());
  /** Why a value cannot be added; empty: it can. */
  readonly refuse = input<(value: any) => string>(() => '');
  /** One more column: a title, and a text for some of the ids. */
  readonly noteTitle = input('');
  readonly notes = input<ReadonlyMap<string, string>>(new Map());
  readonly picked = model<PickedValue[]>([]);
  /** The device whose values are shown. */
  readonly device = model<string | null>(null);

  readonly devices = signal<GatewayDeviceInfo[] | null>(null);
  readonly values = signal<GatewayValue[] | null>(null);
  readonly total = signal(0);
  readonly error = signal('');
  readonly search = signal('');
  readonly page = signal(0);

  readonly pickedIds = computed(() => new Set(this.picked().map(valueRefId)));
  readonly pickedPerDevice = computed(() => {
    const counts: Record<string, number> = {};
    this.picked().forEach(({ device }) => counts[device] = (counts[device] ?? 0) + 1);
    return counts;
  });
  readonly columns = computed(() => ['pick', 'key', 'live', ...(this.noteTitle() ? ['note'] : [])]);
  readonly rows = computed(() => (this.values() ?? []).map((v): ValueRow => {
    const ref = { device: this.device(), scope: v.scope, key: v.key };
    const id = valueRefId(ref);
    return { ...ref, id, value: v.value, shown: shownValue(v.value), stale: !!v.stale, added: this.added().has(id),
      refused: this.added().has(id) ? '' : this.refuse()(v.value) };
  }));
  readonly found = computed(() => {
    const search = this.search().trim();
    return search ? searchFilter(this.rows(), search, r => [r.key, r.device]) : this.rows();
  });
  readonly visible = computed(() => this.found().slice(this.page() * this.pageSize, (this.page() + 1) * this.pageSize));
  readonly free = computed(() => this.found().filter(r => !r.added && !r.refused));
  readonly allPicked = computed(() => !!this.free().length && this.free().every(r => this.pickedIds().has(r.id)));
  readonly somePicked = computed(() => !this.allPicked() && this.free().some(r => this.pickedIds().has(r.id)));

  private readonly deviceService = inject(DeviceService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private request: Subscription;

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.error.set('');
    this.devices.set(null);
    this.ask<{ devices: GatewayDeviceInfo[] }>({}, ({ devices }) => {
      const sorted = [...(devices ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      this.devices.set(sorted);
      if (sorted.length) {
        this.open(sorted[0].name);
      }
    });
  }

  open(device: string): void {
    this.device.set(device);
    this.search.set('');
    this.page.set(0);
    this.values.set(null);
    this.error.set('');
    this.ask<{ values: GatewayValue[]; total: number }>({ device }, ({ values, total }) => {
      this.values.set(values ?? []);
      this.total.set(total ?? 0);
    });
  }

  searched(text: string): void {
    this.search.set(text);
    this.page.set(0);
  }

  turned(event: PageEvent): void {
    this.page.set(event.pageIndex);
  }

  toggle(row: ValueRow): void {
    if (!row.added && !row.refused) {
      this.picked.update(picked => this.pickedIds().has(row.id)
        ? picked.filter(p => valueRefId(p) !== row.id) : [...picked, this.pickedValue(row)]);
    }
  }

  toggleAll(): void {
    const free = this.free();
    const ids = new Set(free.map(r => r.id));
    const others = this.picked().filter(p => !ids.has(valueRefId(p)));
    this.picked.set(this.allPicked() ? others : [...others, ...free.map(r => this.pickedValue(r))]);
  }

  private pickedValue({ device, scope, key, value }: ValueRow): PickedValue {
    return { device, scope, key, value };
  }

  private ask<T>(params: object, done: (answer: T) => void): void {
    this.request?.unsubscribe();
    this.request = gatewayCall<T>(this.deviceService, this.gatewayDeviceId(), 'gateway_latest_values', params)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: done,
        error: (e) => this.error.set(e?.status || !e?.message
          ? this.translate.instant('gateway.local-server.gateway-unreachable') : e.message),
      });
  }
}
