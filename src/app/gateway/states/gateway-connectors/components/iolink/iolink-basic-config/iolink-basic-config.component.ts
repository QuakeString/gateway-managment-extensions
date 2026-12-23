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

import { ChangeDetectionStrategy, Component, Input, forwardRef, inject, signal } from '@angular/core';
import { FormGroup, NG_VALIDATORS, NG_VALUE_ACCESSOR, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { SharedModule } from '@shared/public-api';
import { DeviceService } from '@core/public-api';
import { IoLinkBasicConfig, IoLinkConnection, IoLinkScan, iolinkCall } from '../../../models/public-api';
import { GatewayConnectorBasicConfigDirective } from '../../../abstract/public-api';
import { IoLinkSensorsTableComponent } from '../iolink-sensors-table/iolink-sensors-table.component';

@Component({
  selector: 'st-iolink-basic-config',
  templateUrl: './iolink-basic-config.component.html',
  styleUrls: ['./iolink-basic-config.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IoLinkBasicConfigComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => IoLinkBasicConfigComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule, IoLinkSensorsTableComponent],
})
export class IoLinkBasicConfigComponent extends GatewayConnectorBasicConfigDirective<IoLinkBasicConfig, IoLinkBasicConfig> {

  @Input() gatewayDeviceId: string;
  @Input() connectorName: string;

  isLegacy = false;

  readonly connection = signal<IoLinkConnection>({ host: '' });
  readonly tab = signal(0);
  readonly testing = signal(false);
  readonly testResult = signal<{ ok: boolean; text: string } | null>(null);

  private readonly deviceService = inject(DeviceService);
  private readonly translate = inject(TranslateService);

  /** Keys the form does not show, kept as they were. */
  private extra: Record<string, unknown> = {};
  private test = 0;

  testConnection(): void {
    const test = ++this.test;
    this.testing.set(true);
    const done = (ok: boolean, text: string) => {
      if (test === this.test) {
        this.testing.set(false);
        this.testResult.set({ ok, text });
      }
    };
    iolinkCall<IoLinkScan>(this.deviceService, {
      gatewayDeviceId: this.gatewayDeviceId,
      connectorName: this.connectorName,
      connection: this.connection(),
    }, 'scan').subscribe({
      next: ({ master, ports }) => done(true, this.translate.instant('gateway.iolink-found', {
        master: [master.vendorName, master.productName].filter(Boolean).join(' ')
          || this.translate.instant('gateway.iolink-master'),
        ports: ports.length,
        sensors: ports.filter(p => p.status === 'online' || p.status === 'input').length,
      })),
      error: (e) => done(false, e?.status || !e?.message
        ? this.translate.instant('gateway.iolink-gateway-unreachable') : e.message),
    });
  }

  protected initBasicFormGroup(): FormGroup {
    return this.fb.group({
      host: ['', [Validators.required, Validators.pattern(/^\s*\S+\s*$/)]],
      port: [null as number | null, [Validators.min(1), Validators.max(65535)]],
      tls: [false],
      timeoutMs: [5000, [Validators.min(100)]],
      security: this.fb.group({
        type: ['anonymous'],
        username: [''],
        password: [''],
      }),
      devices: [[]],
    });
  }

  protected mapConfigToFormValue(config: IoLinkBasicConfig): IoLinkBasicConfig {
    const { host, port, tls, timeoutMs, security, devices, ...rest } = config ?? {} as IoLinkBasicConfig;
    this.extra = rest;
    const value: IoLinkBasicConfig = {
      host: host ?? '',
      port: port ?? null,
      tls: !!tls,
      timeoutMs: timeoutMs ?? 5000,
      security: {
        type: security?.type === 'basic' ? 'basic' : 'anonymous',
        username: security?.username ?? '',
        password: security?.password ?? '',
      },
      devices: devices ?? [],
    };
    this.setConnection(value);
    return value;
  }

  protected getMappedValue(value: IoLinkBasicConfig): IoLinkBasicConfig {
    this.setConnection(value);
    return { ...this.extra, ...this.connection(), devices: value.devices ?? [] };
  }

  private setConnection(value: IoLinkBasicConfig): void {
    const connection: IoLinkConnection = {
      host: (value.host ?? '').trim(),
      port: value.port || null,
      tls: !!value.tls,
      timeoutMs: value.timeoutMs || 5000,
      security: value.security?.type === 'basic' ? { ...value.security } : { type: 'anonymous' },
    };
    if (JSON.stringify(connection) !== JSON.stringify(this.connection())) {
      this.connection.set(connection);
      // What was found belongs to the address before.
      this.test++;
      this.testing.set(false);
      this.testResult.set(null);
    }
  }
}
