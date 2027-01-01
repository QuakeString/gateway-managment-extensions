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

import { ChangeDetectionStrategy, Component, DestroyRef, computed, forwardRef, inject, input, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { filter, take } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DialogService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { OnvifDeviceConfig, OnvifFound, OnvifGateway } from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import { OnvifCameraDialogComponent, OnvifCameraDialogData } from '../onvif-camera-dialog/onvif-camera-dialog.component';
import { OnvifFindDialogComponent, OnvifFindDialogData } from '../onvif-find-dialog/onvif-find-dialog.component';

@Component({
  selector: 'st-onvif-cameras-table',
  templateUrl: './onvif-cameras-table.component.html',
  styleUrls: ['./onvif-cameras-table.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => OnvifCamerasTableComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class OnvifCamerasTableComponent implements ControlValueAccessor {

  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();

  readonly displayedColumns = ['device', 'address', 'sends', 'actions'];

  readonly byName = (_: number, device: OnvifDeviceConfig) => device.deviceName;

  readonly search = signal('');
  readonly devices = signal<OnvifDeviceConfig[]>([]);
  readonly visibleDevices = computed(() => {
    const search = this.search().trim();
    return search ? searchFilter(this.devices(), search, d => [d.deviceName, d.address]) : this.devices();
  });

  private readonly dialog = inject(MatDialog);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  private onChange: (value: OnvifDeviceConfig[]) => void;

  writeValue(devices: OnvifDeviceConfig[]): void {
    this.devices.set(devices ?? []);
  }

  registerOnChange(fn: (value: OnvifDeviceConfig[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(_: () => void): void {}

  /** What the camera sends, in a few words. */
  sends(device: OnvifDeviceConfig): string {
    const parts: string[] = [];
    if (device.events !== false) {
      parts.push(this.translate.instant(device.allEvents ? 'gateway.onvif.all-events' : 'gateway.onvif.events'));
    }
    if (device.ptz !== false) {
      parts.push(this.translate.instant('gateway.onvif.ptz'));
    }
    return parts.join(' · ') || '–';
  }

  edit(device?: OnvifDeviceConfig, found?: OnvifFound): void {
    this.dialog.open<OnvifCameraDialogComponent, OnvifCameraDialogData, OnvifDeviceConfig>(
      OnvifCameraDialogComponent, {
        data: { device, found, others: this.devices().filter(d => d !== device) },
        disableClose: true,
        panelClass: ['tb-dialog'],
        autoFocus: false,
      }
    ).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe((edited) => {
      this.change(device ? this.devices().map(d => d === device ? edited : d) : [...this.devices(), edited]);
    });
  }

  find(): void {
    this.dialog.open<OnvifFindDialogComponent, OnvifFindDialogData, OnvifFound>(
      OnvifFindDialogComponent, {
        data: { gateway: this.gateway(), devices: this.devices() },
        disableClose: true,
        panelClass: ['tb-dialog'],
        autoFocus: false,
      }
    ).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(found => this.edit(undefined, found));
  }

  remove(device: OnvifDeviceConfig): void {
    this.dialogService.confirm(
      this.translate.instant('gateway.onvif.remove-title', { name: device.deviceName }),
      this.translate.instant('gateway.onvif.remove-text'),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(() => this.change(this.devices().filter(d => d !== device)));
  }

  private change(devices: OnvifDeviceConfig[]): void {
    this.devices.set(devices);
    this.onChange?.(devices);
  }

  private gateway(): OnvifGateway {
    return { gatewayDeviceId: this.gatewayDeviceId(), connectorName: this.connectorName() };
  }
}
