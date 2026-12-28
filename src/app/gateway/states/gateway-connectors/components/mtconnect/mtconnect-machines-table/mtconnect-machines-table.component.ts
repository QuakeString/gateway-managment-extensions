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

import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, forwardRef, inject, input, signal, untracked } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { from, of, Subscription } from 'rxjs';
import { catchError, filter, map, mergeMap, take } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceService, DialogService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { MtConnectDeviceConfig, MtConnectGateway, mtconnectCall } from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import { MtConnectMachineDialogComponent, MtConnectMachineDialogData } from '../mtconnect-machine-dialog/mtconnect-machine-dialog.component';

/** Time between two looks at the machines' states, ms. */
const REFRESH = 5000;
/** Machines asked at the same time. */
const PARALLEL = 4;

interface MachineState {
  value?: string;
  /** Why there is none, in the gateway's words. */
  problem?: string;
}

interface MachineRow {
  device: MtConnectDeviceConfig;
  state: string;
  dot: string;
  problem: string;
}

const DOTS: Record<string, string> = {
  RUNNING: 'good', HOLD: 'wait', STOPPED: 'wait', ALARM: 'bad', EMERGENCY: 'bad',
};

@Component({
  selector: 'st-mtconnect-machines-table',
  templateUrl: './mtconnect-machines-table.component.html',
  styleUrls: ['./mtconnect-machines-table.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => MtConnectMachinesTableComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class MtConnectMachinesTableComponent implements ControlValueAccessor {

  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  /** Whether the user is looking at the table. */
  readonly active = input(false);

  readonly displayedColumns = ['device', 'agent', 'state', 'keys', 'actions'];

  readonly byName = (_: number, row: MachineRow) => row.device.deviceName;

  readonly search = signal('');
  /** The gateway did not answer at all. */
  readonly error = signal(false);
  readonly rows = computed(() => this.devices().map(device => this.row(device, this.states().get(device.deviceName))));
  readonly visibleRows = computed(() => {
    const search = this.search().trim();
    return search
      ? searchFilter(this.rows(), search, r => [r.device.deviceName, r.device.url, r.device.machineName, r.state])
      : this.rows();
  });

  private readonly devices = signal<MtConnectDeviceConfig[]>([]);
  private readonly states = signal(new Map<string, MachineState>());
  /** Counts the looks, each of which plans the next. */
  private readonly looks = signal(0);

  private readonly dialog = inject(MatDialog);
  private readonly deviceService = inject(DeviceService);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  private onChange: (value: MtConnectDeviceConfig[]) => void;
  private request: Subscription;

  constructor() {
    effect((onCleanup) => {
      if (this.active() && this.gatewayDeviceId() && this.devices().length) {
        const timer = setTimeout(() => untracked(() => this.look()), this.looks() ? REFRESH : 0);
        onCleanup(() => clearTimeout(timer));
      }
    });
  }

  writeValue(devices: MtConnectDeviceConfig[]): void {
    this.devices.set(devices ?? []);
  }

  registerOnChange(fn: (value: MtConnectDeviceConfig[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(_: () => void): void {}

  edit(device?: MtConnectDeviceConfig): void {
    this.dialog.open<MtConnectMachineDialogComponent, MtConnectMachineDialogData, MtConnectDeviceConfig>(
      MtConnectMachineDialogComponent, {
        data: {
          gateway: this.gateway(),
          device,
          others: this.devices().filter(d => d !== device),
        },
        disableClose: true,
        panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
        autoFocus: false,
      }
    ).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe((edited) => {
      this.change(device ? this.devices().map(d => d === device ? edited : d) : [...this.devices(), edited]);
    });
  }

  remove(device: MtConnectDeviceConfig): void {
    this.dialogService.confirm(
      this.translate.instant('gateway.mtconnect.remove-title', { name: device.deviceName }),
      this.translate.instant('gateway.mtconnect.remove-text'),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(() => this.change(this.devices().filter(d => d !== device)));
  }

  private change(devices: MtConnectDeviceConfig[]): void {
    this.devices.set(devices);
    this.onChange?.(devices);
  }

  private gateway(): MtConnectGateway {
    return { gatewayDeviceId: this.gatewayDeviceId(), connectorName: this.connectorName() };
  }

  /** What each machine does now. */
  private look(): void {
    if (document.hidden || this.dialog.openDialogs.length) {
      this.looks.update(n => n + 1);
      return;
    }
    let silent = 0;
    const names = this.devices().map(d => d.deviceName);
    this.request?.unsubscribe();
    this.request = from(names).pipe(
      mergeMap(name => mtconnectCall<string>(this.deviceService, this.gateway(), 'get', { deviceName: name, address: '@state' }).pipe(
        map((value): MachineState => ({ value })),
        catchError((e) => {
          const unanswered = !!e?.status || !e?.message;
          silent += unanswered ? 1 : 0;
          return of<MachineState>({ problem: unanswered ? '' : e.message });
        }),
        map(state => [name, state] as const),
      ), PARALLEL),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: ([name, state]) => this.states.update(states => new Map(states).set(name, state)),
      complete: () => {
        this.error.set(silent === names.length);
        this.looks.update(n => n + 1);
      },
    });
  }

  private row(device: MtConnectDeviceConfig, state: MachineState | undefined): MachineRow {
    const unsaved = state?.problem === 'Device not found';
    const word = state?.value ?? (unsaved ? 'unsaved' : state?.problem ? 'unreachable' : '');
    return {
      device,
      state: word ? this.translate.instant(`gateway.mtconnect.states.${word}`) : '–',
      dot: DOTS[state?.value] ?? (word === 'unreachable' ? 'bad' : ''),
      problem: unsaved ? '' : state?.problem ?? '',
    };
  }
}
