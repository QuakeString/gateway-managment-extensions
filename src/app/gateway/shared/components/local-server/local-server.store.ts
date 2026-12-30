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

import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
  AttributeScope,
  EntityType,
  LatestTelemetry,
  SubscriptionUpdate,
  TelemetrySubscriber,
  TelemetryType,
} from '@shared/public-api';
import { DeviceService, TelemetryWebsocketService } from '@core/public-api';
import { EMPTY, Observable, of, Subject } from 'rxjs';
import { catchError, map, mergeMap, shareReplay, takeUntil } from 'rxjs/operators';
import { gatewayCall, GatewayDeviceInfo, ValueRef, valueRefId, ValueScope } from './local-server.models';

const QUIET = { ignoreLoading: true, ignoreErrors: true };

/**
 * What a server page shows live: the server's own state and the values of its
 * tags. All of it is pushed over the websocket. The page's component provides
 * it.
 */
@Injectable()
export class LocalServerStore<State> {

  /** What the gateway last said about the server; null: nothing yet. */
  readonly state = signal<State | null>(null);
  readonly gatewayActive = signal<boolean | null>(null);
  /** By `valueRefId`. */
  readonly values = signal<ReadonlyMap<string, any>>(new Map());

  private readonly deviceService = inject(DeviceService);
  private readonly telemetryWs = inject(TelemetryWebsocketService);

  private stateSubs: TelemetrySubscriber[] = [];
  private readonly valueSubs = new Map<string, () => void>();
  private devices$: Observable<GatewayDeviceInfo[]> | null = null;
  private gatewayId = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.watchState('', '');
      this.watchValues([]);
    });
  }

  /** Follow the client attribute `key` of the gateway; an empty id: nothing. */
  watchState(gatewayId: string, key: string): void {
    this.stateSubs.forEach(sub => sub.unsubscribe());
    this.stateSubs = [];
    this.state.set(null);
    if (this.gatewayId !== gatewayId) {
      this.gatewayId = gatewayId;
      this.devices$ = null;
      this.gatewayActive.set(null);
    }
    if (!gatewayId || !key) {
      return;
    }
    // A comma would split the key into two on the server: then all of them.
    const keys = key.includes(',') ? null : [key];
    this.stateSubs = [
      this.subscribe(gatewayId, AttributeScope.CLIENT_SCOPE, keys, data => {
        if (data[key]) {
          this.state.set(this.parse(data[key][0][1]));
        }
      }),
      this.subscribe(gatewayId, AttributeScope.SERVER_SCOPE, ['active'], data => {
        if (data.active) {
          this.gatewayActive.set(String(data.active[0][1]) === 'true');
        }
      }),
    ];
  }

  /** Follow the values of these; what is no longer in the list is let go. */
  watchValues(refs: ValueRef[]): void {
    const wanted = new Map(refs.map(({ device, scope }) => [JSON.stringify([device, scope]), { device, scope }]));
    for (const [id, stop] of this.valueSubs) {
      if (!wanted.has(id)) {
        stop();
        this.valueSubs.delete(id);
      }
    }
    for (const [id, { device, scope }] of wanted) {
      if (!this.valueSubs.has(id)) {
        this.valueSubs.set(id, this.follow(device, scope));
      }
    }
  }

  private follow(device: string, scope: ValueScope): () => void {
    const stop$ = new Subject<void>();
    let subscriber: TelemetrySubscriber | null = null;
    this.platformName(device).pipe(
      mergeMap(name => this.deviceService.findByName(encodeURIComponent(name), QUIET)),
      catchError(() => EMPTY),
      takeUntil(stop$)
    ).subscribe(found => {
      if (!found) {
        return;
      }
      subscriber = this.subscribe(found.id.id,
        scope === 'telemetry' ? LatestTelemetry.LATEST_TELEMETRY : AttributeScope.CLIENT_SCOPE, null,
        data => this.values.update(values => {
          const next = new Map(values);
          Object.keys(data).forEach(key => next.set(valueRefId({ device, scope, key }), data[key][0][1]));
          return next;
        }));
    });
    return () => {
      stop$.next();
      subscriber?.unsubscribe();
    };
  }

  private platformName(device: string): Observable<string> {
    if (!this.gatewayId) {
      return of(device);
    }
    this.devices$ ??= gatewayCall<{ devices: GatewayDeviceInfo[] }>(this.deviceService, this.gatewayId, 'gateway_latest_values').pipe(
      map(({ devices }) => devices ?? []),
      catchError(() => of([])),
      shareReplay(1)
    );
    return this.devices$.pipe(map(devices => devices.find(d => d.name === device)?.platformName || device));
  }

  private parse(value: any): State | null {
    if (typeof value !== 'string') {
      return value ?? null;
    }
    try {
      return JSON.parse(value);
    } catch (e) {
      return null;
    }
  }

  private subscribe(deviceId: string, scope: TelemetryType, keys: string[] | null,
                    next: (data: Record<string, any[]>) => void): TelemetrySubscriber {
    // Results go into signals, so no zone is needed to show them.
    const subscriber = TelemetrySubscriber.createEntityAttributesSubscription(
      this.telemetryWs, { entityType: EntityType.DEVICE, id: deviceId }, scope, null, keys);
    subscriber.data$.subscribe((update: SubscriptionUpdate) => {
      const data: Record<string, any> = update.data ?? {};
      if (update.errorCode || typeof data.subscriptionId === 'number') {
        return;   // the server confirms the subscription before it sends the values
      }
      next(Object.fromEntries(Object.entries(data).filter(([, points]) => Array.isArray(points) && points.length)));
    });
    subscriber.subscribe();
    return subscriber;
  }
}
