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

import { ChangeDetectionStrategy, Component, DestroyRef, Inject, OnInit, computed, effect, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subscription, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AppState, DeviceService } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import {
  IoLinkGateway,
  IoLinkValue,
  iolinkCall,
  iolinkFormatValue,
  iolinkSuggestKey,
  iolinkValueName,
} from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';

export interface IoLinkAddValueDialogData {
  gateway: IoLinkGateway;
  port: number;
  /** A part of the live data, or one of the sensor's settings. */
  what: 'value' | 'setting';
  takenAddresses: string[];
  takenKeys: string[];
}

export interface IoLinkAddedValue {
  address: string;
  label: string;
  live: string;
  key: string;
  multiplier?: number;
}

type RawKind = 'bool' | 'uint' | 'int' | 'float' | 'string' | 'hex';

const DEFAULT_BITS: Record<RawKind, number> = { bool: 1, uint: 16, int: 16, float: 32, string: 128, hex: 32 };

@Component({
  selector: 'st-iolink-add-value-dialog',
  templateUrl: './iolink-add-value-dialog.component.html',
  styleUrls: ['./iolink-add-value-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class IoLinkAddValueDialogComponent extends DialogComponent<IoLinkAddValueDialogComponent, IoLinkAddedValue[]> implements OnInit {

  readonly isSetting: boolean;
  readonly kinds: RawKind[] = ['uint', 'int', 'bool', 'float', 'string', 'hex'];

  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly settingText = signal('');
  readonly known = signal<{ index: number; label: string }[]>([]);
  readonly options = computed(() => {
    const text = this.settingText().trim();
    return (text ? searchFilter(this.known(), text, p => [p.label]) : this.known()).slice(0, 100);
  });
  readonly index = computed<number | null>(() => {
    const text = this.settingText().trim();
    const named = this.known().find(p => p.label === text);
    const number = named?.index ?? (/^\d{1,5}$/.test(text) ? Number(text) : null);
    return number !== null && number <= 65535 ? number : null;
  });
  readonly found = signal<(IoLinkAddedValue & { on: boolean })[] | null>(null);

  /** The sensor's description is missing: the user says where the value is. */
  readonly raw = signal(false);
  readonly octets = signal<number[]>([]);
  readonly bytes = computed(() => this.octets().map(o => o.toString(16).padStart(2, '0').toUpperCase()).join(' '));
  readonly key = signal('');
  readonly kind = signal<RawKind>('uint');
  readonly bit = signal(0);
  readonly bits = signal(16);
  readonly multiplier = signal(1);
  readonly isNumber = computed(() => ['uint', 'int', 'float'].includes(this.kind()));
  readonly address = computed(() => {
    const kind = this.kind();
    const source = this.isSetting ? `param:${this.index()}` : 'pd';
    return `${source}@${this.bit()}:${kind}${kind === 'bool' ? '' : `:${this.bits()}`}`;
  });
  readonly preview = signal('');

  readonly valid = computed(() => this.raw()
    ? !!this.key().trim() && !this.data.takenKeys.includes(this.key().trim()) && !!this.preview()
    : !!this.found()?.some(f => f.on));

  private previewing: Subscription;
  private reading: Subscription;

  constructor(
    protected store: Store<AppState>,
    protected router: Router,
    @Inject(MAT_DIALOG_DATA) public data: IoLinkAddValueDialogData,
    public dialogRef: MatDialogRef<IoLinkAddValueDialogComponent, IoLinkAddedValue[]>,
    private translate: TranslateService,
    private deviceService: DeviceService,
    private destroyRef: DestroyRef,
  ) {
    super(store, router, dialogRef);
    this.isSetting = data.what === 'setting';
    this.raw.set(!this.isSetting);
    effect(() => {
      if (this.raw() && (!this.isSetting || this.index() !== null)) {
        this.look(this.address(), this.isNumber() && !this.isSetting ? this.multiplier() : 1);
      }
    });
  }

  ngOnInit(): void {
    const { gateway, port } = this.data;
    if (this.isSetting) {
      iolinkCall<{ index: number; name?: string }[]>(this.deviceService, gateway, 'parameters', { port })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: list => this.known.set((list ?? []).map(p => ({
            index: p.index,
            label: p.name ? `${iolinkValueName({ name: p.name, address: '' })} (${p.index})` : `${p.index}`,
          }))),
          // The list is a help only: the number can be typed.
          error: () => {},
        });
    } else {
      iolinkCall<string>(this.deviceService, gateway, 'get', { port, address: 'pd@0:hex' })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: hex => this.octets.set(this.fromHex(hex)), error: () => {} });
    }
  }

  typed(text: string): void {
    this.reading?.unsubscribe();
    this.previewing?.unsubscribe();
    this.busy.set(false);
    this.settingText.set(text);
    this.found.set(null);
    this.raw.set(false);
    this.preview.set('');
    this.error.set(null);
  }

  picked(label: string): void {
    this.typed(label);
    this.read();
  }

  read(): void {
    const index = this.index();
    if (index === null) {
      return;
    }
    const { gateway, port, takenAddresses, takenKeys } = this.data;
    this.reading?.unsubscribe();
    this.busy.set(true);
    this.error.set(null);
    this.reading = iolinkCall<IoLinkValue[]>(this.deviceService, gateway, 'readParameter', { port, index })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (values) => {
          this.busy.set(false);
          const [only] = values;
          if (values.length === 1 && only.address.endsWith('@0:hex')) {
            this.octets.set(this.fromHex(only.value as string));
            this.key.set(iolinkSuggestKey({ name: `setting_${index}`, address: '' }, takenKeys));
            this.raw.set(true);
            return;
          }
          const name = this.known().find(p => p.index === index)?.label.replace(/ \(\d+\)$/, '') ?? '';
          const keys = [...takenKeys];
          this.found.set(values.filter(v => !takenAddresses.includes(v.address)).map((value) => {
            const label = iolinkValueName(value) || name || this.translate.instant('gateway.iolink-setting-n', { index });
            const key = iolinkSuggestKey({ name: value.name || name || `setting_${index}`, address: '' }, keys);
            keys.push(key);
            return { address: value.address, label, live: iolinkFormatValue(value), key, on: true };
          }));
          if (!this.found().length) {
            this.error.set(this.translate.instant('gateway.iolink-setting-taken'));
          }
        },
        error: e => this.failed(e),
      });
  }

  toggle(address: string, on: boolean): void {
    this.found.update(list => list.map(f => f.address === address ? { ...f, on } : f));
  }

  kindChanged(kind: RawKind): void {
    this.kind.set(kind);
    this.bits.set(DEFAULT_BITS[kind]);
  }

  save(): void {
    if (!this.valid()) {
      return;
    }
    if (!this.raw()) {
      this.dialogRef.close(this.found().filter(f => f.on));
      return;
    }
    const multiplier = !this.isSetting && this.isNumber() && this.multiplier() && this.multiplier() !== 1 ? this.multiplier() : undefined;
    this.dialogRef.close([{
      address: this.address(),
      label: this.isSetting ? this.translate.instant('gateway.iolink-setting-n', { index: this.index() })
        : this.translate.instant('gateway.iolink-raw-part', { address: this.address().split('@')[1] }),
      live: this.preview(),
      key: this.key().trim(),
      multiplier,
    }]);
  }

  /** What the address gives now, a moment after the last change. */
  private look(address: string, multiplier: number): void {
    const { gateway, port } = this.data;
    this.previewing?.unsubscribe();
    this.preview.set('');
    this.error.set(null);
    this.previewing = timer(300).pipe(
      switchMap(() => iolinkCall(this.deviceService, gateway, 'get', { port, address })),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: value => this.preview.set(iolinkFormatValue({
        value: typeof value === 'number' ? value * (multiplier || 1) : value,
      })),
      error: e => this.failed(e),
    });
  }

  private fromHex(hex: string): number[] {
    return (`${hex ?? ''}`.match(/[0-9a-f]{2}/gi) ?? []).map(o => parseInt(o, 16));
  }

  private failed(e: any): void {
    this.busy.set(false);
    this.error.set(e?.status || !e?.message ? this.translate.instant('gateway.iolink-gateway-unreachable') : e.message);
  }
}
