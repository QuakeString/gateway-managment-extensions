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

import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AppState, DeviceService } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { OnvifDeviceConfig, OnvifFound, OnvifGateway, onvifHostOf, onvifScan } from '../../../models/public-api';

export interface OnvifFindDialogData {
  gateway: OnvifGateway;
  /** The cameras set up already. */
  devices: OnvifDeviceConfig[];
}

@Component({
  selector: 'st-onvif-find-dialog',
  templateUrl: './onvif-find-dialog.component.html',
  styleUrls: ['./onvif-find-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class OnvifFindDialogComponent extends DialogComponent<OnvifFindDialogComponent, OnvifFound> {

  readonly data = inject<OnvifFindDialogData>(MAT_DIALOG_DATA);
  private readonly deviceService = inject(DeviceService);
  private readonly destroyRef = inject(DestroyRef);

  readonly ranges = signal('');
  readonly searching = signal(false);
  readonly searched = signal(false);
  readonly found = signal<OnvifFound[]>([]);
  readonly error = signal('');

  private readonly hosts = new Set(this.data.devices.map(d => onvifHostOf(d.address)));
  private search$: Subscription;

  constructor() {
    super(inject(Store) as Store<AppState>, inject(Router), inject(MatDialogRef));
    this.search();
  }

  added(found: OnvifFound): boolean {
    return this.hosts.has(found.ip.toLowerCase()) || found.xaddrs?.some(x => this.hosts.has(onvifHostOf(x)));
  }

  search(): void {
    this.search$?.unsubscribe();
    const ranges = this.ranges().split(/[\s,;]+/).map(r => r.trim()).filter(Boolean);
    this.searching.set(true);
    this.error.set('');
    this.search$ = onvifScan(this.deviceService, this.data.gateway, ranges).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: (found) => {
        // Cameras first, then recorders, each by address.
        this.found.set([...found].sort((a, b) => (a.kind === 'nvr' ? 1 : 0) - (b.kind === 'nvr' ? 1 : 0)
          || a.ip.localeCompare(b.ip, undefined, { numeric: true })));
        this.searching.set(false);
        this.searched.set(true);
      },
      error: (e) => {
        // An HTTP failure means the gateway did not answer; a message is the gateway's own.
        this.error.set(e instanceof HttpErrorResponse || !e?.message ? 'gateway.onvif.no-answer' : e.message);
        this.found.set([]);
        this.searching.set(false);
        this.searched.set(true);
      },
    });
  }

  add(found: OnvifFound): void {
    this.dialogRef.close(found);
  }

  cancel(): void {
    this.dialogRef.close(null);
  }
}
