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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { FormControl } from '@angular/forms';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { catchError, map, startWith, switchMap } from 'rxjs/operators';
import { AttributeService, DeviceService } from '@core/public-api';
import { AttributeScope, EntityType, SharedModule } from '@shared/public-api';
import { searchFilter } from '../../models/fuzzy-search';
import { gatewayCall, GatewayDeviceInfo, writeMethodsOf } from './local-server.models';

/** The write method (RPC) of a device, offered from its connector's configuration. */
@Component({
  selector: 'st-write-method-field',
  template: `
    <mat-form-field class="tb-flex no-gap w-full" appearance="outline" subscriptSizing="dynamic">
      <input matInput [formControl]="control()" [matAutocomplete]="auto" [placeholder]="'gateway.local-server.write-method' | translate"/>
      <mat-autocomplete #auto="matAutocomplete" class="tb-autocomplete">
        @for (method of options(); track method) { <mat-option [value]="method">{{ method }}</mat-option> }
      </mat-autocomplete>
    </mat-form-field>`,
  styles: ':host { display: flex; min-width: 0; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule],
})
export class WriteMethodFieldComponent implements OnInit {

  readonly control = input.required<FormControl<string>>();
  readonly gatewayDeviceId = input.required<string>();
  readonly device = input.required<string>();

  private readonly typed = toSignal(toObservable(this.control).pipe(
    switchMap(control => control.valueChanges.pipe(startWith(control.value)))), { initialValue: '' });
  private readonly methods = signal<string[]>([]);
  readonly options = computed(() => {
    const typed = (this.typed() ?? '').trim();
    return !typed || this.methods().includes(typed) ? this.methods() : searchFilter(this.methods(), typed, m => [m]);
  });

  private readonly deviceService = inject(DeviceService);
  private readonly attributes = inject(AttributeService);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    const id = this.gatewayDeviceId();
    gatewayCall<{ devices: GatewayDeviceInfo[] }>(this.deviceService, id, 'gateway_latest_values').pipe(
      map(({ devices }) => devices?.find(d => d.name === this.device())?.connector),
      switchMap(connector => connector
        ? this.attributes.getEntityAttributes({ entityType: EntityType.DEVICE, id }, AttributeScope.SHARED_SCOPE,
          [connector], { ignoreErrors: true, ignoreLoading: true })
        : of([])),
      map(([found]) => {
        const config = typeof found?.value === 'string' ? JSON.parse(found.value) : found?.value;
        return writeMethodsOf(config?.configurationJson, this.device());
      }),
      catchError(() => of([])),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(methods => this.methods.set(methods));
  }
}
