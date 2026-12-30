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
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { AppState } from '@core/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { GatewayValuePickerComponent, PickedValue, valueRefId } from '../../../../../shared/public-api';
import { OpcServerTag, opcTagName, opcTypeOf } from '../../../models/public-api';

export interface OpcServerAddTagsData {
  gatewayDeviceId: string;
  tags: OpcServerTag[];
  autoDevices: string[];
}

export interface OpcServerAddTagsResult {
  tags: OpcServerTag[];
  autoDevices: string[];
}

@Component({
  selector: 'st-opc-server-add-tags-dialog',
  templateUrl: './opc-server-add-tags-dialog.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', '../../../../../shared/components/local-server/local-server-dialog.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule, GatewayValuePickerComponent],
})
export class OpcServerAddTagsDialogComponent extends DialogComponent<OpcServerAddTagsDialogComponent, OpcServerAddTagsResult> {

  readonly data = inject<OpcServerAddTagsData>(MAT_DIALOG_DATA);
  readonly added = new Set(this.data.tags.map(valueRefId));

  readonly picked = signal<PickedValue[]>([]);
  readonly device = signal<string | null>(null);
  readonly autoDevices = signal(this.data.autoDevices);
  readonly auto = computed(() => this.autoDevices().includes(this.device()));
  readonly changed = computed(() => !!this.picked().length ||
    [...this.autoDevices()].sort().join('\n') !== [...this.data.autoDevices].sort().join('\n'));

  constructor(protected store: Store<AppState>, protected router: Router,
              public dialogRef: MatDialogRef<OpcServerAddTagsDialogComponent, OpcServerAddTagsResult>) {
    super(store, router, dialogRef);
  }

  setAuto(on: boolean): void {
    const device = this.device();
    this.autoDevices.update(devices => on ? [...devices, device] : devices.filter(d => d !== device));
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  apply(): void {
    const names = new Set(this.data.tags.map(t => JSON.stringify([t.device, opcTagName(t)])));
    const tags = this.picked().map(({ device, scope, key, value }): OpcServerTag => {
      const tag: OpcServerTag = { device, scope, key, dataType: opcTypeOf(value), access: 'read' };
      // A key can be both telemetry and an attribute; a name only once in a device.
      if (names.has(JSON.stringify([device, key]))) {
        tag.name = `${key} (${scope})`;
      }
      names.add(JSON.stringify([device, opcTagName(tag)]));
      return tag;
    });
    this.dialogRef.close({ tags, autoDevices: this.autoDevices() });
  }
}
