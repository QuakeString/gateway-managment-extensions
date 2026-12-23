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
import { HttpClient } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of, Subscription } from 'rxjs';
import { catchError, filter, retry, switchMap, take } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceService, DialogService, defaultHttpOptions } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import {
  AddMachineDialogComponent,
  AddMachineDialogData,
  AddMachineDialogResult,
  FreeSensor,
  PlacementMachine,
} from '@home/components/widget/lib/condition-monitoring/add-machine-dialog.component';
import {
  IoLinkConnection,
  IoLinkDeviceConfig,
  IoLinkGateway,
  IoLinkPort,
  IoLinkScan,
  iolinkCall,
  iolinkForHealth,
  iolinkNamedValue,
  iolinkSortValues,
} from '../../../models/public-api';
import { searchFilter } from '../../../../../shared/models/fuzzy-search';
import { IoLinkSensorDialogComponent, IoLinkSensorDialogData } from '../iolink-sensor-dialog/iolink-sensor-dialog.component';

/** Time between two looks at the live values, in ms. */
const REFRESH = 5000;

/** Where the sensors sit, and what one can be put on. */
interface Placements {
  sensors: (FreeSensor & { machine?: PlacementMachine | null; position?: string | null })[];
  plants: { id: string; name: string }[];
  machines: PlacementMachine[];
}

interface SensorRow {
  port: number;
  found?: IoLinkPort;
  device?: IoLinkDeviceConfig;
  readable: boolean;
  dot: string;
  sensor: string;
  statusText: string;
  note: string;
  warn: boolean;
  live: string[];
  liveTitle: string;
  /** For a sensor of Asset Health: the machine it is on. */
  machine: string;
  /** Not on a machine yet: whether it can be put on one now. */
  place: 'yes' | 'later' | '';
}

/**
 * The master's ports with the sensors on them: what is plugged in now, and
 * what has been set up. A sensor that is set up stays in the list while it
 * is unplugged or the master cannot be asked.
 */
@Component({
  selector: 'st-iolink-sensors-table',
  templateUrl: './iolink-sensors-table.component.html',
  styleUrls: ['./iolink-sensors-table.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IoLinkSensorsTableComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class IoLinkSensorsTableComponent implements ControlValueAccessor {

  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  readonly connection = input<IoLinkConnection>({ host: '' });
  /** Whether the user is looking at the table. */
  readonly active = input(false);

  readonly displayedColumns = ['port', 'sensor', 'device', 'live', 'actions'];

  readonly byPort = (_: number, row: SensorRow) => row.port;

  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly search = signal('');
  readonly rows = computed(() => this.buildRows(this.ports(), this.devices(), this.placements()));
  readonly visibleRows = computed(() => {
    const search = this.search().trim();
    return search
      ? searchFilter(this.rows(), search, r => [`${r.port}`, r.sensor, r.note, r.device?.deviceName, r.statusText])
      : this.rows();
  });

  private readonly ports = signal<IoLinkPort[] | null>(null);
  private readonly devices = signal<IoLinkDeviceConfig[]>([]);

  private readonly placements = signal<Placements | null>(null);
  private readonly healthNames = computed(() => this.devices().filter(iolinkForHealth).map(d => d.deviceName));

  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly deviceService = inject(DeviceService);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  private onChange: (value: IoLinkDeviceConfig[]) => void;
  private request: Subscription;
  private placementsRequest: Subscription;

  constructor() {
    // Live values stay live while the user looks at them.
    effect((onCleanup) => {
      if (this.active() && this.ports() && !this.busy()) {
        const timer = setTimeout(() => untracked(() => this.refresh()), REFRESH);
        onCleanup(() => clearTimeout(timer));
      }
    });
    // Where the sensors sit; again with the live values until SENTIENT knows
    // them all, as a new device appears a moment after the connector is saved.
    effect(() => {
      this.ports();
      const names = this.healthNames();
      if (this.active() && names.length) {
        untracked(() => {
          const known = this.placements()?.sensors.map(s => s.name);
          if (!known || names.some(n => !known.includes(n))) {
            this.readPlacements();
          }
        });
      }
    });
    // What was found belongs to the master before.
    effect(() => {
      this.connection();
      untracked(() => this.forget());
    });
    // Look as soon as the user does, unless that was done.
    effect(() => {
      if (this.active() && this.connection().host && this.gatewayDeviceId()) {
        untracked(() => {
          if (!this.ports() && !this.busy()) {
            this.scan(true);
          }
        });
      }
    });
  }

  writeValue(devices: IoLinkDeviceConfig[]): void {
    this.devices.set(devices ?? []);
  }

  registerOnChange(fn: (value: IoLinkDeviceConfig[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(_: () => void): void {}

  /** `again`: once more on a failure, as the connector restarts when it is saved. */
  scan(again = false): void {
    this.request?.unsubscribe();
    this.busy.set(true);
    this.error.set(null);
    this.request = iolinkCall<IoLinkScan>(this.deviceService, this.gateway(), 'scan')
      .pipe(retry({ count: again ? 1 : 0, delay: 1500 }), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (scan) => {
          this.ports.set(scan.ports);
          this.busy.set(false);
        },
        error: (e) => this.failed(e),
      });
  }

  /** Look again without a word; what was found stays when that fails. */
  private refresh(): void {
    const again = () => this.ports.update(ports => ports && [...ports]);
    if (document.hidden || this.dialog.openDialogs.length) {
      again();
      return;
    }
    this.request?.unsubscribe();
    this.request = iolinkCall<IoLinkScan>(this.deviceService, this.gateway(), 'scan')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: scan => this.ports.set(scan.ports), error: again });
  }

  turnOn(row: SensorRow): void {
    this.dialogService.confirm(
      this.translate.instant('gateway.iolink-turn-on-title', { port: row.port }),
      this.translate.instant('gateway.iolink-turn-on-text'),
      this.translate.instant('action.cancel'),
      this.translate.instant('gateway.iolink-turn-on'),
      true
    ).pipe(
      take(1),
      filter(Boolean),
      switchMap(() => {
        this.busy.set(true);
        this.error.set(null);
        return iolinkCall(this.deviceService, this.gateway(), 'turnOnPort', { port: row.port });
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: () => {
        // The master needs a moment to find the sensor.
        setTimeout(() => this.scan(), 2000);
      },
      error: (e) => this.failed(e),
    });
  }

  edit(row: SensorRow): void {
    if (!row.device && !row.readable) {
      return;
    }
    this.dialog.open<IoLinkSensorDialogComponent, IoLinkSensorDialogData, IoLinkDeviceConfig>(
      IoLinkSensorDialogComponent, {
        data: {
          gateway: this.gateway(),
          port: row.port,
          found: row.found,
          device: row.device,
          takenNames: this.devices().filter(d => d !== row.device).map(d => d.deviceName),
        },
        disableClose: true,
        panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
        autoFocus: false,
      }
    ).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((device) => {
      if (device) {
        this.change([...this.devices().filter(d => d.port !== row.port), device].sort((a, b) => a.port - b.port));
      }
    });
  }

  /** Puts the sensor on a machine, in SENTIENT's own window. */
  place(row: SensorRow): void {
    // Asked again: Asset Health may have been installed, or machines added,
    // since this page was opened.
    this.placementsRequest?.unsubscribe();
    this.placementsRequest = this.fetchPlacements().pipe(catchError(() => of(this.placements()))).subscribe(known => {
      this.placements.set(known);
      const sensor = known?.sensors.find(s => s.name === row.device.deviceName);
      if (sensor) {
        this.placeOn(row, sensor, known);
      }
    });
  }

  private placeOn(row: SensorRow, sensor: Placements['sensors'][number], known: Placements): void {
    if (!known.plants.length && !known.machines.length) {
      this.dialogService.confirm(
        this.translate.instant('gateway.iolink-no-health-title'),
        this.translate.instant('gateway.iolink-no-health-text'),
        this.translate.instant('action.cancel'),
        this.translate.instant('gateway.iolink-open-solutions'),
        true
      ).pipe(take(1), filter(Boolean)).subscribe(() => window.open('/solutions/templates', '_blank'));
      return;
    }
    this.dialog.open<AddMachineDialogComponent, AddMachineDialogData, AddMachineDialogResult>(AddMachineDialogComponent, {
      data: {
        plant: known.plants.length === 1 ? known.plants[0] : undefined,
        machines: known.machines,
        // Its axes are X, Y and Z: show which way each one faces.
        sensors: [{ sensor, axisOrientation: sensor.axisOrientation || 'HVA' }],
      },
      disableClose: true,
      panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      autoFocus: false,
    }).afterClosed().pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.readPlacements();
      if (row.device.waveform) {
        // The machine's first diagnosis need not wait for the next period.
        this.deviceService.sendOneWayRpcCommand(sensor.id, { method: 'captureNow', params: {} }, { ignoreErrors: true, ignoreLoading: true })
          .subscribe({ error: () => {} });
      }
    });
  }

  remove(row: SensorRow): void {
    this.dialogService.confirm(
      this.translate.instant('gateway.iolink-remove-title', { name: row.device.deviceName }),
      this.translate.instant('gateway.iolink-remove-text'),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(() => this.change(this.devices().filter(d => d.port !== row.port)));
  }

  private readPlacements(): void {
    this.placementsRequest?.unsubscribe();
    this.placementsRequest = this.fetchPlacements()
      .subscribe({ next: placements => this.placements.set(placements), error: () => {} });
  }

  private fetchPlacements(): Observable<Placements> {
    return this.http.post<Placements>('/api/machine/placements', { sensors: this.healthNames() },
      defaultHttpOptions(true, true)).pipe(takeUntilDestroyed(this.destroyRef));
  }

  private change(devices: IoLinkDeviceConfig[]): void {
    this.devices.set(devices);
    this.onChange?.(devices);
  }

  private gateway(): IoLinkGateway {
    return {
      gatewayDeviceId: this.gatewayDeviceId(),
      connectorName: this.connectorName(),
      connection: this.connection(),
    };
  }

  private forget(): void {
    this.request?.unsubscribe();
    this.ports.set(null);
    this.busy.set(false);
    this.error.set(null);
  }

  private failed(e: any): void {
    this.busy.set(false);
    this.error.set(e?.status || !e?.message ? this.translate.instant('gateway.iolink-gateway-unreachable') : e.message);
  }

  private buildRows(ports: IoLinkPort[] | null, devices: IoLinkDeviceConfig[], placements: Placements | null): SensorRow[] {
    const numbers = new Set([...(ports ?? []).map(p => p.port), ...devices.map(d => d.port)]);
    return [...numbers].sort((a, b) => a - b).map((port) => {
      const found = ports?.find(p => p.port === port);
      const device = devices.find(d => d.port === port);
      const readable = found?.status === 'online' || found?.status === 'input';
      const other = !!device && !!found?.deviceId && !!device.deviceId
        && (found.deviceId !== device.deviceId || found.vendorId !== device.vendorId);
      const status = found?.status ?? 'unknown';
      let note = found?.serialNumber ? this.translate.instant('gateway.iolink-serial', { serial: found.serialNumber }) : '';
      let warn = false;
      if (other) {
        note = this.translate.instant('gateway.iolink-other-sensor', { model: device.sensorModel || device.deviceId });
        warn = true;
      } else if (found?.error) {
        note = found.error;
        warn = true;
      } else if (device && found && !readable) {
        note = this.translate.instant(`gateway.iolink-status.${status}`);
      }
      const forHealth = iolinkForHealth(device);
      const placed = forHealth && placements?.sensors.find(s => s.name === device.deviceName);
      const values = found?.hasDescription ? iolinkSortValues(found.values ?? []).map(v => iolinkNamedValue(v)) : [];
      return {
        port,
        found,
        device,
        readable,
        dot: other || found?.error ? 'bad' : !readable ? '' : device ? 'on' : 'new',
        sensor: status === 'input' ? this.translate.instant('gateway.iolink-status.input')
          : found?.productName || device?.sensorModel || (status === 'online' ? this.translate.instant('gateway.iolink-sensor') : ''),
        statusText: this.translate.instant(`gateway.iolink-status.${status}`),
        note,
        warn,
        live: values.slice(0, 2),
        liveTitle: values.join('\n'),
        machine: placed && placed.machine ? [placed.machine.name, placed.position].filter(Boolean).join(' · ') : '',
        place: !forHealth || !placements || (placed && placed.machine) ? '' : placed ? 'yes' : 'later',
      };
    });
  }

}
