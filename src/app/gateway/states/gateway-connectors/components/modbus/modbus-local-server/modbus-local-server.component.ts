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

import { ChangeDetectionStrategy, Component, DestroyRef, forwardRef, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { MatChipInputEvent } from '@angular/material/chips';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import {
  DeviceProfileNameAutocompleteComponent,
  gatewayCall,
  LocalServerStore,
  saveFile,
  ServerAddressesComponent,
  ValueRef,
} from '../../../../../shared/public-api';
import {
  MODBUS_LOCAL_SERVER_VERSION,
  ModbusBaudrates,
  ModbusByteOrder,
  ModbusLocalServer,
  ModbusOfflineResponse,
  ModbusParity,
  ModbusParityLabelsMap,
  ModbusServerRegister,
  ModbusServerState,
  ModbusServerType,
  registerRef,
  withStatusBits,
} from '../../../models/public-api';
import { ALL_NETWORKS, LocalServerDirective } from '../../../abstract/public-api';
import { SerialPortFieldComponent } from '../modbus-serial/serial-port-field.component';
import { ModbusServerMapComponent } from './modbus-server-map.component';
import { ModbusServerClientsComponent } from './modbus-server-clients.component';

type Section = 'connection' | 'map' | 'clients';

const VENDOR = 'INVENIA SYSTEMS';
const PRODUCT = 'SENTIENT Gateway';

/** An IPv4 address, or a network such as 10.20.0.0/24. */
const isAddress = (text: string): boolean => {
  const [address, bits, more] = text.split('/');
  const parts = address.split('.');
  return more === undefined && parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) < 256)
    && (bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32));
};

/** The Modbus server of the gateway: the "Server" tab of the Modbus connector. */
@Component({
  selector: 'st-modbus-local-server',
  templateUrl: './modbus-local-server.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', './modbus-local-server.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    LocalServerStore,
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => ModbusLocalServerComponent), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => ModbusLocalServerComponent), multi: true },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule, ServerAddressesComponent, SerialPortFieldComponent, DeviceProfileNameAutocompleteComponent,
    ModbusServerMapComponent, ModbusServerClientsComponent],
})
export class ModbusLocalServerComponent extends LocalServerDirective<ModbusLocalServer, ModbusServerState, Section> {

  readonly neededVersion = MODBUS_LOCAL_SERVER_VERSION;
  protected readonly stateKey = 'modbus_server_state';

  readonly byteOrders: ModbusByteOrder[] = ['ABCD', 'CDAB', 'BADC', 'DCBA'];
  readonly baudrates = ModbusBaudrates;
  readonly certificateFiles = ['certfile', 'keyfile', 'cafile'] as const;
  readonly parities = [...ModbusParityLabelsMap];

  readonly section = signal<Section>('connection');
  readonly registers = signal<ModbusServerRegister[]>([]);
  readonly statusBits = signal(false);
  readonly allowed = signal<string[]>([]);
  readonly allowedError = signal(false);
  readonly openToWrite = signal(false);
  readonly certificateError = signal('');

  private readonly deviceService = inject(DeviceService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);

  readonly form = this.fb.group({
    type: ['tcp' as ModbusServerType],
    bindAddress: [ALL_NETWORKS],
    port: [502, [Validators.required, Validators.min(1), Validators.max(65535)]],
    unitId: [1, [Validators.required, Validators.min(1), Validators.max(247)]],
    serialPort: ['', Validators.required],
    baudrate: [19200],
    parity: [ModbusParity.None],
    stopbits: [1],
    byteOrder: ['ABCD' as ModbusByteOrder],
    offlineResponse: ['error' as ModbusOfflineResponse],
    offlineValue: [0, Validators.required],
    restrictClients: [true],
    tls: [false],
    certfile: [''],
    keyfile: [''],
    cafile: [''],
    vendor: [VENDOR],
    product: [PRODUCT],
    save: [false],
    deviceName: ['', Validators.required],
    deviceType: ['default'],
  }, { validators: ({ value: { tls, certfile, keyfile } }: AbstractControl): ValidationErrors | null =>
    tls && !certfile !== !keyfile ? { certificate: true } : null });

  constructor() {
    super();
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(({ bindAddress }) => {
      this.bindAddress.set(bindAddress || ALL_NETWORKS);
      this.enableFields();
      this.changed();
    });
  }

  protected shownRefs(): ValueRef[] {
    return this.section() === 'map' ? this.registers().map(registerRef).filter(Boolean) : [];
  }

  writeValue(value: ModbusLocalServer | null): void {
    this.value = value ?? null;
    const { enabled = false, server = {}, tls, identity, saveRegisters, registers = [], ...rest } = value ?? {} as ModbusLocalServer;
    this.form.reset({
      type: server.type ?? 'tcp',
      bindAddress: server.bindAddress || ALL_NETWORKS,
      port: server.port ?? 502,
      unitId: server.unitId ?? 1,
      serialPort: server.serialPort ?? '',
      baudrate: server.baudrate ?? 19200,
      parity: server.parity ?? ModbusParity.None,
      stopbits: server.stopbits ?? 1,
      byteOrder: rest.byteOrder ?? 'ABCD',
      offlineResponse: rest.offlineResponse ?? 'error',
      offlineValue: rest.offlineValue ?? 0,
      // Modbus has no password: a new server is for named clients only.
      restrictClients: rest.restrictClients ?? !value,
      tls: !!tls?.enabled,
      certfile: tls?.certfile ?? '',
      keyfile: tls?.keyfile ?? '',
      cafile: tls?.cafile ?? '',
      vendor: identity?.vendor ?? VENDOR,
      product: identity?.product ?? PRODUCT,
      save: !!saveRegisters?.enabled,
      deviceName: saveRegisters?.deviceName ?? '',
      deviceType: saveRegisters?.deviceType || 'default',
    }, { emitEvent: false });
    this.enableFields();
    this.bindAddress.set(this.form.value.bindAddress);
    this.enabled.set(enabled);
    this.allowed.set(rest.allowedClients ?? []);
    this.registers.set(registers);
    this.statusBits.set(value ? registers.some(r => r.source === 'status') : true);
    this.findProblem();
  }

  validate(): ValidationErrors | null {
    return !this.enabled() || !this.whatIsWrong() ? null : { localServer: { valid: false, problem: this.problem()?.text } };
  }

  registersChanged(registers: ModbusServerRegister[]): void {
    this.registers.set(withStatusBits(registers, this.statusBits()));
    this.changed();
  }

  setStatusBits(on: boolean): void {
    this.statusBits.set(on);
    this.registersChanged(this.registers());
  }

  addClient({ value, chipInput }: MatChipInputEvent): void {
    const found = (value ?? '').split(/[\s,;]+/).filter(Boolean);
    this.allowedError.set(found.some(text => !isAddress(text)));
    if (found.length && !this.allowedError()) {
      chipInput.clear();
      this.allowed.update(allowed => [...new Set([...allowed, ...found])]);
      this.changed();
    }
  }

  removeClient(address: string): void {
    this.allowed.update(allowed => allowed.filter(a => a !== address));
    this.changed();
  }

  downloadCertificate(): void {
    this.certificateError.set('');
    gatewayCall<{ fileName: string; certificate: string }>(this.deviceService, this.gatewayDeviceId(), 'modbus_server_certificate',
      { connectorName: this.connectorName() }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ fileName, certificate }) => saveFile(fileName, certificate, 'application/x-pem-file'),
      error: (e) => this.certificateError.set(e?.status || !e?.message
        ? this.translate.instant('gateway.local-server.gateway-unreachable') : e.message),
    });
  }

  private enableFields(): void {
    const { type, port, serialPort, offlineResponse, offlineValue, save, deviceName } = this.form.controls;
    const enable = (control: AbstractControl, on: boolean) =>
      control.enabled === on || (on ? control.enable({ emitEvent: false }) : control.disable({ emitEvent: false }));
    enable(port, type.value !== 'serial');
    enable(serialPort, type.value === 'serial');
    enable(offlineValue, offlineResponse.value === 'fixed');
    enable(deviceName, save.value);
    this.form.updateValueAndValidity({ emitEvent: false });
  }

  protected changed(): void {
    this.findProblem();
    const v = this.form.getRawValue();
    const text = (value: string) => value?.trim() ?? '';
    this.value = {
      ...this.value,
      enabled: this.enabled(),
      server: {
        ...this.value?.server,
        type: v.type,
        bindAddress: v.bindAddress,
        port: v.port,
        unitId: v.unitId,
        serialPort: text(v.serialPort),
        baudrate: v.baudrate,
        parity: v.parity,
        stopbits: v.stopbits,
      },
      byteOrder: v.byteOrder,
      offlineResponse: v.offlineResponse,
      offlineValue: v.offlineValue ?? 0,
      restrictClients: v.restrictClients,
      allowedClients: this.allowed(),
      tls: { enabled: v.tls && v.type === 'tcp', certfile: text(v.certfile), keyfile: text(v.keyfile), cafile: text(v.cafile) },
      identity: { vendor: text(v.vendor), product: text(v.product) },
      saveRegisters: { enabled: v.save, deviceName: text(v.deviceName), deviceType: v.deviceType || 'default' },
      registers: this.registers(),
    };
    this.onChange(this.value);
  }

  private whatIsWrong(): string {
    const { port, unitId, serialPort, deviceName, type, restrictClients } = this.form.controls;
    return port.invalid ? 'port' : unitId.invalid ? 'unit-id' : serialPort.invalid ? 'serial-port'
      : type.value !== 'serial' && restrictClients.value && !this.allowed().length ? 'allowed-clients'
      : deviceName.invalid ? 'device-name' : this.form.invalid ? 'connection' : '';
  }

  private findProblem(): void {
    const wrong = this.enabled() ? this.whatIsWrong() : '';
    this.problem.set(wrong ? { text: `gateway.local-server.problem-${wrong}`, section: 'connection' } : null);
    this.openToWrite.set(this.form.controls.type.value !== 'serial' && !this.form.controls.restrictClients.value &&
      this.registers().some(r => r.access === 'readWrite'));
  }
}
