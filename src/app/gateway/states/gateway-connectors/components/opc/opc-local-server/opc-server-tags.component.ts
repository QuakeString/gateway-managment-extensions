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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { PageEvent } from '@angular/material/paginator';
import { TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, take } from 'rxjs/operators';
import { DialogService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { csvLine, LocalServerStore, saveFile, shownValue, valueRefId } from '../../../../../shared/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import {
  isNumericType,
  opcTagIdentifier,
  opcTagName,
  opcTagNodeId,
  OpcServerState,
  OpcServerTag,
} from '../../../models/public-api';
import { OpcServerTagDialogComponent, OpcServerTagDialogData } from './opc-server-tag-dialog.component';
import { OpcServerAddTagsDialogComponent, OpcServerAddTagsData, OpcServerAddTagsResult } from './opc-server-add-tags-dialog.component';

interface TagRow {
  tag: OpcServerTag;
  id: string;
  name: string;
  value: string;
  quality: '' | 'good' | 'bad';
  /** It is served read only though it should be writable. */
  incomplete: boolean;
}

/** The values the server gives to its clients. */
@Component({
  selector: 'st-opc-server-tags',
  templateUrl: './opc-server-tags.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class OpcServerTagsComponent {

  readonly tags = input.required<OpcServerTag[]>();
  readonly autoDevices = input.required<string[]>();
  readonly store = input.required<LocalServerStore<OpcServerState>>();
  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  readonly tagsChange = output<OpcServerTag[]>();
  readonly autoDevicesChange = output<string[]>();

  readonly columns = ['name', 'type', 'value', 'quality', 'access', 'actions'];
  readonly search = signal('');
  readonly page = signal(0);
  readonly pageSize = signal(20);

  readonly rows = computed(() => {
    const values = this.store().values();
    const state = this.store().gatewayActive() === false ? null : this.store().state();
    const bad = new Set(state?.badTags ?? []);
    return this.tags().map((tag): TagRow => {
      const id = valueRefId(tag);
      const value = values.get(id);
      return {
        tag, id,
        name: opcTagName(tag),
        value: value === undefined ? '' : `${shownValue(value)}${tag.unit ? ' ' + tag.unit : ''}`,
        quality: !state?.running ? '' : bad.has(opcTagIdentifier(tag)) ? 'bad' : value === undefined ? '' : 'good',
        incomplete: tag.access === 'readWrite' &&
          (!tag.writeMethod || (isNumericType(tag.dataType) && (tag.min == null || tag.max == null || tag.min > tag.max))),
      };
    });
  });
  readonly found = computed(() => {
    const search = this.search().trim();
    return search ? searchFilter(this.rows(), search, r => [r.name, r.tag.device, r.tag.key, r.tag.description]) : this.rows();
  });
  readonly lastPage = computed(() => Math.max(0, Math.ceil(this.found().length / this.pageSize()) - 1));
  readonly visible = computed(() => {
    const start = Math.min(this.page(), this.lastPage()) * this.pageSize();
    return this.found().slice(start, start + this.pageSize());
  });

  readonly byId = (_: number, row: TagRow) => row.id;

  private readonly dialog = inject(MatDialog);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  searched(text: string): void {
    this.search.set(text);
    this.page.set(0);
  }

  turned(event: PageEvent): void {
    this.page.set(event.pageIndex);
    this.pageSize.set(event.pageSize);
  }

  add(): void {
    this.dialog.open<OpcServerAddTagsDialogComponent, OpcServerAddTagsData, OpcServerAddTagsResult>(OpcServerAddTagsDialogComponent, {
      data: { gatewayDeviceId: this.gatewayDeviceId(), tags: this.tags(), autoDevices: this.autoDevices() },
      disableClose: true,
      panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      autoFocus: false,
    }).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(({ tags, autoDevices }) => {
      if (tags.length) {
        this.tagsChange.emit([...this.tags(), ...tags]);
      }
      if (autoDevices.join('\n') !== this.autoDevices().join('\n')) {
        this.autoDevicesChange.emit(autoDevices);
      }
    });
  }

  edit(tag: OpcServerTag): void {
    this.dialog.open<OpcServerTagDialogComponent, OpcServerTagDialogData, OpcServerTag>(OpcServerTagDialogComponent, {
      data: { tag, others: this.tags().filter(t => t !== tag), gatewayDeviceId: this.gatewayDeviceId() },
      disableClose: true,
      panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      autoFocus: false,
    }).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(edited =>
      this.tagsChange.emit(this.tags().map(t => t === tag ? edited : t)));
  }

  remove(tag: OpcServerTag): void {
    this.confirm('remove-tag', opcTagName(tag), () => this.tagsChange.emit(this.tags().filter(t => t !== tag)));
  }

  removeDevice(device: string): void {
    this.confirm('remove-device', device, () => this.autoDevicesChange.emit(this.autoDevices().filter(d => d !== device)));
  }

  /** What the person who sets up the client needs. */
  download(): void {
    const text = (key: string) => this.translate.instant(`gateway.local-server.${key}`);
    const lines = [
      [text('name'), text('node-id'), text('data-type'), text('unit'), text('access'), text('device'), text('description')],
      ...this.tags().map(tag => [opcTagName(tag), opcTagNodeId(tag), tag.dataType, tag.unit ?? '',
        text(tag.access === 'readWrite' ? 'read-write' : 'read-only'), tag.device, tag.description ?? '']),
    ].map(csvLine);
    // The mark makes a spreadsheet read the units as UTF-8.
    saveFile(`${this.connectorName() || 'opcua'}-tags.csv`, '\ufeff' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  }

  private confirm(what: string, name: string, done: () => void): void {
    this.dialogService.confirm(
      this.translate.instant(`gateway.local-server.${what}-title`, { name }),
      this.translate.instant(`gateway.local-server.${what}-text`),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(done);
  }
}
