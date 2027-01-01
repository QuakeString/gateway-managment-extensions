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

import { ChangeDetectionStrategy, Component, Input, forwardRef } from '@angular/core';
import { FormGroup, NG_VALIDATORS, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { OnvifBasicConfig } from '../../../models/public-api';
import { GatewayConnectorBasicConfigDirective } from '../../../abstract/public-api';
import { OnvifCamerasTableComponent } from '../onvif-cameras-table/onvif-cameras-table.component';

@Component({
  selector: 'st-onvif-basic-config',
  templateUrl: './onvif-basic-config.component.html',
  styleUrls: ['./onvif-basic-config.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => OnvifBasicConfigComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => OnvifBasicConfigComponent),
      multi: true,
    },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule, OnvifCamerasTableComponent],
})
export class OnvifBasicConfigComponent extends GatewayConnectorBasicConfigDirective<OnvifBasicConfig, OnvifBasicConfig> {

  @Input() gatewayDeviceId: string;
  @Input() connectorName: string;

  isLegacy = false;

  /** Keys the form does not show, kept as they were. */
  private extra: Record<string, unknown> = {};

  protected initBasicFormGroup(): FormGroup {
    return this.fb.group({ devices: [[]] });
  }

  protected mapConfigToFormValue(config: OnvifBasicConfig): OnvifBasicConfig {
    const { devices, ...rest } = config ?? {} as OnvifBasicConfig;
    this.extra = rest;
    return { devices: devices ?? [] };
  }

  protected getMappedValue(value: OnvifBasicConfig): OnvifBasicConfig {
    return { ...this.extra, devices: value.devices ?? [] };
  }
}
