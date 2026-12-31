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

import { Directive, Input, signal } from '@angular/core';
import { FormControl, FormGroup, ValidationErrors } from '@angular/forms';
import { isEqual } from '@core/public-api';
import {
  fromEarlierServer,
  MODBUS_LOCAL_SERVER_VERSION,
  ModbusBasicConfig,
  ModbusBasicConfig_v3_5_2,
} from '../../../models/public-api';
import { GatewayConnectorBasicConfigDirective } from '../../../abstract/public-api';
import { GatewayConnectorVersionMappingUtil } from '../../../utils/public-api';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Directive()
export abstract class ModbusBasicConfigDirective<InputBasicConfig, OutputBasicConfig>
  extends GatewayConnectorBasicConfigDirective<InputBasicConfig, OutputBasicConfig> {

  /** For the dialogs and lists that ask the gateway. */
  @Input() gatewayDeviceId: string;
  @Input() connectorName: string;
  @Input() gatewayVersion: string;

  readonly neededVersion = MODBUS_LOCAL_SERVER_VERSION;
  /** The tab that is open. */
  readonly tab = signal(0);
  /** The connector still uses the earlier server, with fixed values. */
  readonly earlier = signal(false);
  /** What was taken over from it, until the connector is loaded again. */
  readonly takenOver = signal<{ count: number; left: number } | null>(null);

  enableSlaveControl: FormControl<boolean> = new FormControl(false);

  constructor() {
    super();

    this.enableSlaveControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(enable => {
        this.updateSlaveEnabling(enable);
        this.basicFormGroup.get('slave').updateValueAndValidity({ emitEvent: !!this.onChange });
      });
  }

  override writeValue(basicConfig: OutputBasicConfig & ModbusBasicConfig): void {
    super.writeValue(basicConfig);
    this.earlier.set(this.usesSlave(basicConfig) && !(basicConfig as ModbusBasicConfig_v3_5_2).localServer);
    this.takenOver.set(null);
    this.onEnableSlaveControl(basicConfig);
  }

  override validate(): ValidationErrors | null {
    const { master, slave, localServer } = this.basicFormGroup.value;
    // A connector for the server only can be saved with its server off.
    const isEmpty = !master?.slaves?.length && (isEqual(slave, {}) || !slave) && !localServer;
    return super.validate() ?? (isEmpty ? { basicFormGroup: { valid: false }, problem: 'gateway.save-problem-modbus-empty' } : null);
  }

  protected override initBasicFormGroup(): FormGroup {
    return this.fb.group({
      master: [],
      slave: [],
      localServer: [],
    });
  }

  get tooOld(): boolean {
    return !!this.gatewayVersion && GatewayConnectorVersionMappingUtil.parseVersion(this.gatewayVersion) <
      GatewayConnectorVersionMappingUtil.parseVersion(this.neededVersion);
  }

  get showEarlier(): boolean {
    return this.isLegacy || this.earlier() || (this.tooOld && !this.basicFormGroup.get('localServer').value);
  }

  /** Nothing is saved yet: the user looks at it first. */
  takeOver(): void {
    const slave = this.basicFormGroup.get('slave').value;
    const { server, left } = fromEarlierServer(slave ?? {});
    server.enabled = this.enableSlaveControl.value;
    this.basicFormGroup.get('localServer').setValue(server, { emitEvent: false });
    this.enableSlaveControl.setValue(false);
    this.basicFormGroup.updateValueAndValidity();
    this.basicFormGroup.markAsDirty();
    this.earlier.set(false);
    this.takenOver.set({ count: server.registers.length, left });
  }

  private updateSlaveEnabling(isEnabled: boolean): void {
    if (isEnabled) {
      this.basicFormGroup.get('slave').enable({ emitEvent: false });
    } else {
      this.basicFormGroup.get('slave').disable({ emitEvent: false });
    }
  }

  private onEnableSlaveControl(basicConfig: ModbusBasicConfig): void {
    this.enableSlaveControl.setValue(this.usesSlave(basicConfig));
  }

  private usesSlave({ slave }: ModbusBasicConfig): boolean {
    return !!slave && !isEqual(slave, {});
  }
}
