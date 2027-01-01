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

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AbstractControl, FormBuilder, ValidationErrors, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { toSignal } from '@angular/core/rxjs-interop';
import { AppState } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { OnvifDeviceConfig, OnvifFound, onvifAddressOf } from '../../../models/public-api';

export interface OnvifCameraDialogData {
  /** What was set up before. */
  device?: OnvifDeviceConfig;
  /** A camera the search found, to add. */
  found?: OnvifFound;
  /** The other cameras of the connector. */
  others: OnvifDeviceConfig[];
}

@Component({
  selector: 'st-onvif-camera-dialog',
  templateUrl: './onvif-camera-dialog.component.html',
  styleUrls: ['./onvif-camera-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class OnvifCameraDialogComponent extends DialogComponent<OnvifCameraDialogComponent, OnvifDeviceConfig> {

  readonly data = inject<OnvifCameraDialogData>(MAT_DIALOG_DATA);
  private readonly fb = inject(FormBuilder);

  readonly form = this.fb.group({
    deviceName: [this.initialName(), [Validators.required, (c: AbstractControl) => this.unique(c)]],
    address: [this.data.device?.address ?? (this.data.found ? onvifAddressOf(this.data.found) : ''), Validators.required],
    username: [this.data.device?.username ?? ''],
    password: [this.data.device?.password ?? ''],
    events: [this.data.device?.events ?? true],
    allEvents: [this.data.device?.allEvents ?? false],
    ptz: [this.data.device?.ptz ?? true],
  });
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  readonly eventsOn = computed(() => !!this.value().events);
  readonly showPassword = signal(false);

  constructor() {
    super(inject(Store) as Store<AppState>, inject(Router), inject(MatDialogRef));
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.dialogRef.close({
      ...(this.data.device ?? {}),
      deviceName: v.deviceName.trim(),
      deviceType: this.data.device?.deviceType ?? 'Camera',
      address: v.address.trim(),
      username: v.username.trim(),
      password: v.password,
      events: v.events,
      allEvents: v.events && v.allEvents,
      ptz: v.ptz,
    });
  }

  private initialName(): string {
    if (this.data.device) {
      return this.data.device.deviceName;
    }
    const found = this.data.found;
    return found ? (found.name || found.hardware || `Camera ${found.ip}`) : '';
  }

  private unique(control: AbstractControl): ValidationErrors | null {
    const name = String(control.value ?? '').trim().toLowerCase();
    return name && this.data?.others.some(d => d.deviceName?.trim().toLowerCase() === name) ? { taken: true } : null;
  }
}
