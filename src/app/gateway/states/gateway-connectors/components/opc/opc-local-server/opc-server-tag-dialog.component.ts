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
import { AbstractControl, FormBuilder, ValidationErrors, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { AppState, AttributeService, DeviceService } from '@core/public-api';
import { AttributeScope, DialogComponent, EntityType, SharedModule } from '@shared/public-api';
import { gatewayCall, GatewayDeviceInfo, writeMethodsOf } from '../../../../../shared/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import { isNumericType, OPC_SERVER_DATA_TYPES, OpcServerTag, opcTagName, opcTagNodeId } from '../../../models/public-api';

export interface OpcServerTagDialogData {
  tag: OpcServerTag;
  others: OpcServerTag[];
  gatewayDeviceId: string;
}

@Component({
  selector: 'st-opc-server-tag-dialog',
  templateUrl: './opc-server-tag-dialog.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', './opc-server-dialogs.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule],
})
export class OpcServerTagDialogComponent extends DialogComponent<OpcServerTagDialogComponent, OpcServerTag> {

  readonly dataTypes = OPC_SERVER_DATA_TYPES;
  readonly data = inject<OpcServerTagDialogData>(MAT_DIALOG_DATA);
  readonly nodeId = opcTagNodeId(this.data.tag);

  private readonly fb = inject(FormBuilder);
  private readonly names = new Set(this.data.others.filter(t => t.device === this.data.tag.device).map(opcTagName));

  readonly form = this.fb.group({
    name: [opcTagName(this.data.tag), [Validators.required,
      ({ value }: AbstractControl): ValidationErrors | null => this.names.has(value?.trim()) ? { used: true } : null]],
    dataType: [this.data.tag.dataType, Validators.required],
    unit: [this.data.tag.unit ?? ''],
    description: [this.data.tag.description ?? ''],
    access: [this.data.tag.access],
    writeMethod: [this.data.tag.writeMethod ?? '', Validators.required],
    min: [this.data.tag.min ?? null, Validators.required],
    max: [this.data.tag.max ?? null, Validators.required],
  }, { validators: ({ value: { min, max } }: AbstractControl): ValidationErrors | null =>
    min != null && max != null && min > max ? { limits: true } : null });

  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  readonly writable = computed(() => this.value().access === 'readWrite');
  readonly numeric = computed(() => isNumericType(this.value().dataType));

  /** The write methods the device's connector has. */
  private readonly methods = signal<string[]>([]);
  readonly methodOptions = computed(() => {
    const typed = (this.value().writeMethod ?? '').trim();
    return !typed || this.methods().includes(typed) ? this.methods() : searchFilter(this.methods(), typed, m => [m]);
  });

  constructor(protected store: Store<AppState>, protected router: Router,
              public dialogRef: MatDialogRef<OpcServerTagDialogComponent, OpcServerTag>) {
    super(store, router, dialogRef);
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.enableFields());
    this.enableFields();
    this.findMethods();
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  apply(): void {
    const { name, unit, description, dataType, access, writeMethod, min, max } = this.form.getRawValue();
    const tag: OpcServerTag = { ...this.data.tag, dataType, access };
    const set = (key: 'name' | 'unit' | 'description' | 'writeMethod' | 'min' | 'max', value: any) => {
      if (value === '' || value === null || value === undefined) {
        delete tag[key];
      } else {
        (tag as any)[key] = value;
      }
    };
    set('name', name.trim() === tag.key ? '' : name.trim());
    set('unit', unit?.trim());
    set('description', description?.trim());
    // Kept while the tag is read only, for when writing is allowed again.
    set('writeMethod', writeMethod?.trim());
    set('min', isNumericType(dataType) ? min : null);
    set('max', isNumericType(dataType) ? max : null);
    this.dialogRef.close(tag);
  }

  private enableFields(): void {
    const { access, dataType, writeMethod, min, max } = this.form.controls;
    const writable = access.value === 'readWrite';
    const enable = (control: AbstractControl, on: boolean) => {
      if (control.enabled !== on) {
        on ? control.enable({ emitEvent: false }) : control.disable({ emitEvent: false });
      }
    };
    enable(writeMethod, writable);
    enable(min, writable && isNumericType(dataType.value));
    enable(max, writable && isNumericType(dataType.value));
  }

  /** From the configuration of the connector that reads the device. */
  private findMethods(): void {
    const { gatewayDeviceId, tag } = this.data;
    const attributes = inject(AttributeService);
    gatewayCall<{ devices: GatewayDeviceInfo[] }>(inject(DeviceService), gatewayDeviceId, 'gateway_latest_values').pipe(
      map(({ devices }) => devices?.find(d => d.name === tag.device)?.connector),
      switchMap(connector => connector
        ? attributes.getEntityAttributes({ entityType: EntityType.DEVICE, id: gatewayDeviceId }, AttributeScope.SHARED_SCOPE,
          [connector], { ignoreErrors: true, ignoreLoading: true })
        : of([])),
      map(([found]) => {
        const config = typeof found?.value === 'string' ? JSON.parse(found.value) : found?.value;
        return writeMethodsOf(config?.configurationJson, tag.device);
      }),
      catchError(() => of([])),
      takeUntilDestroyed()
    ).subscribe(methods => this.methods.set(methods));
  }
}
