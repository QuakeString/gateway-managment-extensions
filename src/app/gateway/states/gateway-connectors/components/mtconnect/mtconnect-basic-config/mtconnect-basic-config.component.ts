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

import { ChangeDetectionStrategy, Component, Input, forwardRef, signal } from '@angular/core';
import { FormGroup, NG_VALIDATORS, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { MtConnectBasicConfig } from '../../../models/public-api';
import { GatewayConnectorBasicConfigDirective } from '../../../abstract/public-api';
import { MtConnectMachinesTableComponent } from '../mtconnect-machines-table/mtconnect-machines-table.component';

@Component({
  selector: 'st-mtconnect-basic-config',
  templateUrl: './mtconnect-basic-config.component.html',
  styleUrls: ['./mtconnect-basic-config.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => MtConnectBasicConfigComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => MtConnectBasicConfigComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule, MtConnectMachinesTableComponent],
})
export class MtConnectBasicConfigComponent extends GatewayConnectorBasicConfigDirective<MtConnectBasicConfig, MtConnectBasicConfig> {

  @Input() gatewayDeviceId: string;
  @Input() connectorName: string;

  isLegacy = false;

  readonly tab = signal(0);

  /** Keys the form does not show, kept as they were. */
  private extra: Record<string, unknown> = {};

  protected initBasicFormGroup(): FormGroup {
    return this.fb.group({ devices: [[]] });
  }

  protected mapConfigToFormValue(config: MtConnectBasicConfig): MtConnectBasicConfig {
    const { devices, ...rest } = config ?? {} as MtConnectBasicConfig;
    this.extra = rest;
    return { devices: devices ?? [] };
  }

  protected getMappedValue(value: MtConnectBasicConfig): MtConnectBasicConfig {
    return { ...this.extra, devices: value.devices ?? [] };
  }
}
