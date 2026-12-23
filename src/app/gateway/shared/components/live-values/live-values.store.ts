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

import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { FormArray, FormGroup } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import {
  AttributeScope,
  EntityType,
  LatestTelemetry,
  SubscriptionUpdate,
  TelemetrySubscriber,
  TelemetryType,
} from '@shared/public-api';
import { DeviceService, EntityRelationService, EntityService, TelemetryWebsocketService } from '@core/public-api';
import { EMPTY, Observable, of, Subject, Subscription } from 'rxjs';
import { catchError, debounceTime, map, switchMap, takeUntil } from 'rxjs/operators';
import { ConnectorLiveContext } from './connector-live-context.service';
import {
  ConnectorSnapshot,
  entryAddress,
  entryFingerprint,
  entryName,
  LiveCell,
  LiveDevice,
  LiveRowState,
  LiveValue,
  LiveValuesSource,
  sameSettings,
  savedEntries,
  templateMatches,
} from './live-values.models';

type LiveStatus = 'loading' | 'live' | 'missing' | 'error';

const HIDDEN_KEY = 'st-connector-live-values-hidden';
const MAX_DEVICES = 1000;
const TICK_MS = 1000;
const ROWS_DEBOUNCE_MS = 100;
const QUIET = { ignoreLoading: true, ignoreErrors: true };
const NO_CELL: LiveCell = { text: '', updated: '', style: '', changes: 0, tip: '', updatedTip: '' };

/**
 * The live values of one open keys panel. The panel's shell provides it and
 * hands over the rows; the spreadsheet starts it while it is on screen.
 * Values are pushed over the websocket; nothing is polled.
 */
@Injectable()
export class LiveValuesStore implements OnDestroy {

  private readonly context = inject(ConnectorLiveContext);
  private readonly deviceService = inject(DeviceService);
  private readonly entityService = inject(EntityService);
  private readonly relationService = inject(EntityRelationService);
  private readonly telemetryWs = inject(TelemetryWebsocketService);
  private readonly translate = inject(TranslateService);

  /** This panel's keys have values to show. */
  readonly available = signal(false);
  readonly hidden = signal(this.readHidden());
  readonly shown = computed(() => this.available() && !this.hidden());

  readonly devices = signal<LiveDevice[]>([]);
  readonly device = signal<LiveDevice | null>(null);

  private readonly status = signal<LiveStatus>('loading');
  private readonly loaded = signal(false);
  private readonly gatewayActive = signal<boolean | null>(null);
  private readonly connectorEnabled = signal(true);
  private readonly values = signal<ReadonlyMap<string, LiveValue>>(new Map());
  private readonly rows = signal<ReadonlyMap<FormGroup, LiveRowState>>(new Map());
  private readonly now = signal(Date.now());

  /** Values no longer arrive: the gateway or the connector is off. */
  private readonly stale = computed(() => this.gatewayActive() === false || !this.connectorEnabled());

  readonly live = computed(() => this.status() === 'live' && !this.stale());

  readonly statusText = computed(() => {
    const name = this.device()?.name || this.source?.device || '';
    const text = (key: string) => this.translate.instant(`gateway.live-${key}`, { device: name });
    switch (this.status()) {
      case 'loading':
        return text('loading');
      case 'error':
        return text('error');
      case 'missing':
        if (this.source?.deviceKind !== 'name') return text('no-device');
        if (!name) return text('unnamed');
        return this.saved ? text('waiting') : text('missing');
      case 'live':
        if (!this.connectorEnabled()) return text('connector-off');
        return this.gatewayActive() === false ? text('offline') : text('from');
    }
  });

  readonly withoutValue = computed(() => {
    if (this.status() !== 'live' || !this.loaded()) return 0;
    const values = this.values();
    let count = 0;
    this.rows().forEach(row => {
      if (row.kind === 'saved' && row.inSavedConfig && !values.has(row.valueKey)) count++;
    });
    return count;
  });

  private source: LiveValuesSource | null = null;
  private snapshot: ConnectorSnapshot | null = null;
  private saved: Map<string, any[]> | null = null;
  private keysFormArray: FormArray;
  private persistedKeys: () => any[];
  /** The rows as the panel opened, before any edit. */
  private readonly opened = new Map<FormGroup, { name: string; print: string; address: string }>();

  private readonly stop$ = new Subject<void>();
  private rowsSub: Subscription;
  private valuesSub: TelemetrySubscriber | null = null;
  private gatewaySub: TelemetrySubscriber | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private started = false;

  init(source: LiveValuesSource | null, keysFormArray: FormArray, persistedKeys: (() => any[]) | null): void {
    if (!source || !persistedKeys) {
      return;
    }
    this.source = source;
    this.keysFormArray = keysFormArray;
    this.persistedKeys = persistedKeys;
    const entries = persistedKeys();
    keysFormArray.controls.forEach((control, i) => this.opened.set(control as FormGroup, {
      name: entryName(entries[i]),
      print: entryFingerprint(entries[i]),
      address: entryAddress(entries[i]),
    }));
    this.available.set(true);
  }

  /** The spreadsheet is on screen. */
  start(): void {
    this.started = true;
    if (this.shown()) {
      this.connect();
    }
  }

  stop(): void {
    this.started = false;
    this.disconnect();
  }

  ngOnDestroy(): void {
    this.stop();
    this.stop$.complete();
  }

  toggle(): void {
    this.hidden.update(hidden => !hidden);
    try {
      localStorage.setItem(HIDDEN_KEY, String(this.hidden()));
    } catch (e) { /* storage unavailable: the choice lasts for this sheet */ }
    if (this.hidden()) {
      this.disconnect();
    } else if (this.started) {
      this.connect();
    }
  }

  selectDevice(id: string): void {
    const device = this.devices().find(d => d.id === id);
    if (device && device.id !== this.device()?.id) {
      this.follow(device);
    }
  }

  /** What the two live columns show for a row. */
  cell(control: FormGroup): LiveCell {
    const status = this.status();
    if (status === 'loading' || status === 'error') return NO_CELL;
    const row = this.rows().get(control);
    if (!row || row.kind === 'new') return this.waiting('after-save', 'after-save-tip');
    if (row.kind === 'dynamic') return this.waiting('dynamic', 'dynamic-tip');
    const live = this.values().get(row.valueKey);
    if (!live) {
      if (status === 'live' && !this.loaded()) return NO_CELL;
      if (row.kind === 'edited') return this.waiting('after-save', 'after-save-edited-tip');
      // The saved settings do not tell whether this row was saved.
      if (!row.inSavedConfig) return this.waiting('after-save', 'after-save-tip');
      if (status === 'missing') return { ...this.waiting('none', 'none'), tip: this.statusText() };
      return { ...NO_CELL, text: this.text('none'), style: 'st-live-none', tip: this.text('none-tip') };
    }
    const value = this.format(live.value);
    const time = new Date(live.ts).toLocaleString();
    if (row.kind === 'edited') {
      const tip = row.savedAddress
        ? this.text('edited-tip-address', { address: row.savedAddress })
        : this.text('edited-tip');
      return { text: value, updated: this.text('before-edit'), style: 'st-live-edited', changes: 0, tip, updatedTip: tip };
    }
    return {
      text: value,
      updated: this.ago(live.ts),
      style: this.stale() ? 'st-live-old' : '',
      changes: this.stale() ? 0 : live.changes,
      tip: `${value}\n${this.text('value-tip')}`,
      updatedTip: time,
    };
  }

  // ---- Devices ---------------------------------------------------------------

  private connect(): void {
    this.disconnect();
    this.snapshot = this.context.current();
    this.connectorEnabled.set(this.snapshot?.enabled ?? true);
    this.saved = savedEntries(this.snapshot?.savedConfig, this.source);
    this.updateRows();
    this.rowsSub = this.keysFormArray.valueChanges
      .pipe(debounceTime(ROWS_DEBOUNCE_MS))
      .subscribe(() => this.updateRows());
    this.now.set(Date.now());
    this.ticker = setInterval(() => this.now.set(Date.now()), TICK_MS);
    this.status.set('loading');
    if (this.snapshot?.gatewayId) {
      this.watchGateway(this.snapshot.gatewayId);
    }

    const devices$ = this.source.deviceKind === 'name' ? this.namedDevice() : this.mappedDevices();
    devices$.pipe(
      catchError(() => {
        this.status.set('error');
        return EMPTY;
      }),
      takeUntil(this.stop$),
    ).subscribe(devices => {
      this.devices.set(devices);
      if (devices.length) {
        this.follow(devices.find(d => d.id === this.device()?.id) ?? devices[0]);
      } else {
        this.device.set(null);
        this.status.set('missing');
      }
    });
  }

  private disconnect(): void {
    this.stop$.next();
    this.rowsSub?.unsubscribe();
    clearInterval(this.ticker);
    this.valuesSub?.unsubscribe();
    this.valuesSub = null;
    this.gatewaySub?.unsubscribe();
    this.gatewaySub = null;
  }

  private namedDevice(): Observable<LiveDevice[]> {
    if (!this.source.device) {
      return of([]);
    }
    return this.deviceService.findByName(encodeURIComponent(this.source.device), QUIET).pipe(
      map(device => {
        const gatewayId = device?.additionalInfo?.lastConnectedGateway;
        if (!this.gatewaySub && gatewayId) {
          this.watchGateway(gatewayId);
        }
        return device ? [{ id: device.id.id, name: device.name }] : [];
      }),
      catchError(error => {
        if (error?.status === 404) return of([]);
        throw error;
      }),
    );
  }

  /** The devices this connector reported through its gateway whose name the
   *  mapping can produce. */
  private mappedDevices(): Observable<LiveDevice[]> {
    const gatewayId = this.snapshot?.gatewayId;
    if (!gatewayId) {
      return of([]);
    }
    return this.relationService.findInfoByFrom({ entityType: EntityType.DEVICE, id: gatewayId }, QUIET).pipe(
      map(relations => relations
        .filter(r => r.to.entityType === EntityType.DEVICE && r.type === 'Created')
        .map(r => ({ id: r.to.id, name: r.toName }))
        .filter(d => this.source.deviceKind !== 'template' || templateMatches(this.source.device, d.name))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .slice(0, MAX_DEVICES)),
      switchMap(devices => devices.length > 1 ? this.ofThisConnector(devices) : of(devices)),
    );
  }

  private ofThisConnector(devices: LiveDevice[]): Observable<LiveDevice[]> {
    const query: any = {
      entityFilter: { type: 'entityList', entityType: EntityType.DEVICE, entityList: devices.map(d => d.id) },
      pageLink: { page: 0, pageSize: devices.length },
      entityFields: [{ type: 'ENTITY_FIELD', key: 'name' }],
      latestValues: [{ type: 'CLIENT_ATTRIBUTE', key: 'connectorName' }],
    };
    return this.entityService.findEntityDataByQuery(query, QUIET).pipe(
      map(page => {
        const owners = new Map(page.data.map(e => [
          e.entityId.id,
          (e.latest?.CLIENT_ATTRIBUTE?.connectorName ?? e.latest?.ATTRIBUTE?.connectorName)?.value,
        ]));
        // A device that does not say which connector it belongs to stays in.
        return devices.filter(d => !owners.get(d.id) || owners.get(d.id) === this.snapshot.connectorName);
      }),
      catchError(() => of(devices)),
    );
  }

  // ---- Values ----------------------------------------------------------------

  private follow(device: LiveDevice): void {
    this.valuesSub?.unsubscribe();
    this.device.set(device);
    this.values.set(new Map());
    this.loaded.set(false);
    this.status.set('live');
    this.valuesSub = this.subscribe(device.id,
      this.source.scope === 'timeseries' ? LatestTelemetry.LATEST_TELEMETRY : AttributeScope.CLIENT_SCOPE,
      data => {
        const first = !this.loaded();
        const next = new Map(this.values());
        Object.keys(data).forEach(key => {
          const [ts, value] = data[key][0] as [number, any];
          const previous = next.get(key);
          if (previous && previous.ts > ts) return;
          const changed = !first && this.format(previous?.value) !== this.format(value);
          next.set(key, { value, ts, changes: (previous?.changes ?? 0) + (changed ? 1 : 0) });
        });
        this.values.set(next);
        this.now.set(Date.now());
        this.loaded.set(true);
      },
      () => this.status.set('error'));
  }

  private watchGateway(gatewayId: string): void {
    this.gatewaySub = this.subscribe(gatewayId, AttributeScope.SERVER_SCOPE, data => {
      if (data.active) {
        this.gatewayActive.set(String(data.active[0][1]) === 'true');
      }
    });
  }

  private subscribe(deviceId: string, scope: TelemetryType, next: (data: Record<string, any[]>) => void,
                    failed: () => void = () => {}): TelemetrySubscriber {
    // Results go into signals, so no zone is needed to show them.
    const subscriber = TelemetrySubscriber.createEntityAttributesSubscription(
      this.telemetryWs, { entityType: EntityType.DEVICE, id: deviceId }, scope, null);
    subscriber.data$.subscribe((update: SubscriptionUpdate) => {
      if (update.errorCode) {
        failed();
        return;
      }
      const data: Record<string, any> = update.data ?? {};
      if (typeof data.subscriptionId === 'number') {
        return;   // the server confirms the subscription before it sends the values
      }
      next(Object.fromEntries(Object.entries(data).filter(([, points]) => Array.isArray(points) && points.length)));
    });
    subscriber.subscribe();
    return subscriber;
  }

  // ---- Rows ------------------------------------------------------------------

  private updateRows(): void {
    const entries = this.persistedKeys();
    const rows = new Map<FormGroup, LiveRowState>();
    this.keysFormArray.controls.forEach((control, i) =>
      rows.set(control as FormGroup, this.rowState(control as FormGroup, entries[i])));
    this.rows.set(rows);
  }

  private rowState(control: FormGroup, entry: any): LiveRowState {
    const name = entryName(entry);
    const opened = this.opened.get(control);
    const inSavedConfig = !!this.saved;
    if (!opened) {   // added since the panel opened, even under the name of another key
      return { kind: 'new', valueKey: name, inSavedConfig };
    }
    if (name.includes('${')) {
      return { kind: 'dynamic', valueKey: name, inSavedConfig };
    }
    const edited = (valueKey: string, savedEntry: any): LiveRowState =>
      ({ kind: 'edited', valueKey, inSavedConfig, savedAddress: savedEntry ? entryAddress(savedEntry) : opened.address });
    if (this.saved) {
      const same = this.saved.get(name);
      if (same && name) {
        const changedHere = opened.name === name && opened.print !== entryFingerprint(entry);
        return same.some(s => sameSettings(s, entry)) && !changedHere
          ? { kind: 'saved', valueKey: name, inSavedConfig }
          : edited(name, same[0]);
      }
      const before = opened.name && this.saved.get(opened.name);
      return before ? edited(opened.name, before[0]) : { kind: 'new', valueKey: name, inSavedConfig };
    }
    if (!opened.name) {
      return { kind: 'new', valueKey: name, inSavedConfig };
    }
    return opened.print === entryFingerprint(entry)
      ? { kind: 'saved', valueKey: name, inSavedConfig }
      : edited(opened.name, null);
  }

  // ---- Text ------------------------------------------------------------------

  private text(key: string, params?: Record<string, any>): string {
    return this.translate.instant(`gateway.live-${key}`, params);
  }

  private waiting(key: string, tip: string): LiveCell {
    return { ...NO_CELL, text: this.text(key), style: 'st-live-wait', tip: this.text(tip) };
  }

  private format(value: any): string {
    if (value === null || value === undefined) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  private ago(ts: number): string {
    const seconds = Math.max(0, Math.floor((this.now() - ts) / 1000));
    if (seconds < 2) return this.text('now');
    if (seconds < 60) return this.text('seconds-ago', { count: seconds });
    if (seconds < 3600) return this.text('minutes-ago', { count: Math.floor(seconds / 60) });
    if (seconds < 86400) return this.text('hours-ago', { count: Math.floor(seconds / 3600) });
    return this.text('days-ago', { count: Math.floor(seconds / 86400) });
  }

  private readHidden(): boolean {
    try {
      return localStorage.getItem(HIDDEN_KEY) === 'true';
    } catch (e) {
      return false;
    }
  }
}
