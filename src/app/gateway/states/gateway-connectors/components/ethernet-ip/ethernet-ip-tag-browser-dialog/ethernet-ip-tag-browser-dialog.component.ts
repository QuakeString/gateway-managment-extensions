///
/// Copyright © 2016-2025 The Thingsboard Authors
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

import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, Inject,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { FormControl } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { DeviceService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { SelectionModel } from '@angular/cdk/collections';
import { EthernetIPDataKey } from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';

export interface PlcTagDefinition {
  tagName: string;
  dataType: string;
  tagType: string;
  dim: number;
  dimensions: number[];
  externalAccess: string;
  alias?: boolean;
  /** The members of a structure, nested ones included (`Conveyor_1.Speed`). */
  members?: PlcTagDefinition[];
  /** How deep a member lies in its structure; 0 for a tag. */
  level?: number;
}

export interface EthernetIPTagBrowserDialogData {
  gatewayDeviceId: string;
  deviceName: string;
  targetCategory: 'timeseries' | 'attributes';
  existingTags: string[];
}

export interface EthernetIPTagBrowserResult {
  selectedTags: EthernetIPDataKey[];
  category: 'timeseries' | 'attributes';
}

@Component({
  selector: 'tb-ethernet-ip-tag-browser-dialog',
  templateUrl: './ethernet-ip-tag-browser-dialog.component.html',
  styleUrls: ['./ethernet-ip-tag-browser-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class EthernetIPTagBrowserDialogComponent {

  readonly displayedColumns = ['select', 'tagName', 'dataType', 'tagType', 'dim', 'externalAccess'];
  allTags: PlcTagDefinition[] = [];
  filteredTags: PlcTagDefinition[] = [];
  selection = new SelectionModel<PlcTagDefinition>(true, []);
  textSearch = new FormControl('');
  targetCategory: 'timeseries' | 'attributes';
  existingTagSet: Set<string>;

  loading = true;
  private expanded = new Set<PlcTagDefinition>();
  error: string = null;

  constructor(
    private dialogRef: MatDialogRef<EthernetIPTagBrowserDialogComponent, EthernetIPTagBrowserResult>,
    @Inject(MAT_DIALOG_DATA) private data: EthernetIPTagBrowserDialogData,
    private cd: ChangeDetectorRef,
    private deviceService: DeviceService,
    private translate: TranslateService,
  ) {
    this.targetCategory = data.targetCategory || 'timeseries';
    this.existingTagSet = new Set(data.existingTags || []);

    this.textSearch.valueChanges.subscribe(() => {
      this.applyFilter();
    });
    this.load();
  }

  /** Asks the PLC for its tags, through the gateway. */
  load(): void {
    this.loading = true;
    this.error = null;
    this.deviceService.sendTwoWayRpcCommand(this.data.gatewayDeviceId, {
      method: 'ethernet_ip_browseTags',
      params: { deviceName: this.data.deviceName },
      timeout: 30000,
    }, { ignoreErrors: true, ignoreLoading: true }).subscribe({
      next: (reply: any) => {
        const body = reply?.result ?? reply ?? {};
        this.loading = false;
        if (body.success === false || !Array.isArray(body.tags)) {
          this.error = body.error === 'Device not found' || !body.error
            ? this.translate.instant('gateway.eip-browse-not-saved') : body.error;
        } else {
          this.allTags = body.tags;
          for (const tag of this.allTags) {
            tag.members?.forEach(m => m.level = m.tagName.slice(tag.tagName.length).split('.').length - 1);
          }
          this.applyFilter();
        }
        this.cd.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.error = this.translate.instant('gateway.eip-browse-failed');
        this.cd.markForCheck();
      },
    });
  }

  isOpen(tag: PlcTagDefinition): boolean {
    return this.expanded.has(tag);
  }

  toggleMembers(tag: PlcTagDefinition): void {
    if (!this.expanded.delete(tag)) {
      this.expanded.add(tag);
    }
    this.applyFilter();
  }

  isAllSelected(): boolean {
    const free = this.filteredTags.filter(t => !this.isExisting(t));
    return free.length > 0 && free.every(t => this.selection.isSelected(t));
  }

  toggleAllRows(): void {
    if (this.isAllSelected()) {
      this.selection.clear();
    } else {
      this.selection.select(...this.filteredTags.filter(t => !this.isExisting(t)));
    }
  }

  isExisting(tag: PlcTagDefinition): boolean {
    return this.existingTagSet.has(tag.tagName);
  }

  applyFilter(): void {
    const search = (this.textSearch.value || '').toLowerCase().trim();
    if (!search) {
      this.filteredTags = this.allTags.flatMap(t => this.expanded.has(t) ? [t, ...t.members] : [t]);
    } else {
      // A search looks into the structures too, opened or not.
      const all = this.allTags.flatMap(t => t.members ? [t, ...t.members] : [t]);
      this.filteredTags = searchFilter(all, search, t => [t.tagName, t.dataType, t.tagType]);
    }
    this.cd.markForCheck();
  }

  getDimensionsDisplay(tag: PlcTagDefinition): string {
    if (!tag.dim || tag.dim === 0) {
      return '-';
    }
    return tag.dimensions?.filter(d => d > 0).join(' x ') || String(tag.dim) + 'D';
  }

  addSelected(): void {
    const selectedTags: EthernetIPDataKey[] = this.selection.selected
      .filter(t => !this.isExisting(t))
      .map(t => ({
        tag: this.toTagName(t.tagName),
        plcTag: t.tagName,
      }));

    this.dialogRef.close({
      selectedTags,
      category: this.targetCategory,
    });
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  private toTagName(plcTag: string): string {
    // Convert PLC tag to a clean platform tag name
    // "Program:MainProgram.Temperature" → "Temperature"
    // "Conveyor_1.Speed" stays: "Speed" alone would be the same for Conveyor_2
    // "MyTag[0]" → "MyTag_0"
    return plcTag.replace(/^Program:[^.]+\./, '').replace(/[\[\]]/g, '_').replace(/_+$/, '');
  }
}
