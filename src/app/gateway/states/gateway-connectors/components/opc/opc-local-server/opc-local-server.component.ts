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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, forwardRef, inject, input, signal, untracked } from '@angular/core';
import {
  AbstractControl,
  ControlValueAccessor,
  FormBuilder,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validator,
  Validators,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { gatewayCall, LocalServerStore, saveFile, ServerAddressesComponent } from '../../../../../shared/public-api';
import { OPC_LOCAL_SERVER_VERSION, OpcLocalServer, OpcServerState, OpcServerTag } from '../../../models/public-api';
import { GatewayConnectorVersionMappingUtil } from '../../../utils/public-api';
import { OpcServerTagsComponent } from './opc-server-tags.component';
import { OpcServerClientsComponent } from './opc-server-clients.component';

type Section = 'connection' | 'security' | 'tags' | 'clients';

const ALL_NETWORKS = '0.0.0.0';
const BASIC256 = 'Basic256Sha256';
const AES256 = 'Aes256Sha256RsaPss';

/** The OPC UA server of the gateway: the "Server" tab of the OPC UA connector. */
@Component({
  selector: 'st-opc-local-server',
  templateUrl: './opc-local-server.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', './opc-local-server.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    LocalServerStore,
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => OpcLocalServerComponent), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => OpcLocalServerComponent), multi: true },
  ],
  standalone: true,
  imports: [CommonModule, SharedModule, ServerAddressesComponent, OpcServerTagsComponent, OpcServerClientsComponent],
})
export class OpcLocalServerComponent implements ControlValueAccessor, Validator {

  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  readonly gatewayVersion = input<string>();
  /** Whether the user is looking at the tab. */
  readonly active = input(false);

  readonly ALL_NETWORKS = ALL_NETWORKS;
  readonly neededVersion = OPC_LOCAL_SERVER_VERSION;
  readonly store = inject<LocalServerStore<OpcServerState>>(LocalServerStore);

  readonly section = signal<Section>('connection');
  readonly enabled = signal(false);
  readonly tags = signal<OpcServerTag[]>([]);
  readonly autoDevices = signal<string[]>([]);
  readonly state = this.store.state;

  readonly tooOld = computed(() => !!this.gatewayVersion() &&
    GatewayConnectorVersionMappingUtil.parseVersion(this.gatewayVersion()) <
    GatewayConnectorVersionMappingUtil.parseVersion(OPC_LOCAL_SERVER_VERSION));
  /** Clients that wait to be trusted. */
  readonly waiting = computed(() => this.enabled() ? this.state()?.certificates?.waiting?.length ?? 0 : 0);
  readonly status = computed(() => {
    const state = this.state();
    const text = (key: string, params?: object) => this.translate.instant(`gateway.local-server.${key}`, params);
    if (this.store.gatewayActive() === false) {
      return { dot: '', text: text('status-offline') };
    }
    if (!state) {
      return { dot: '', text: text('status-unsaved') };
    }
    return state.running
      ? { dot: 'good', text: text('status-running') }
      : { dot: 'bad', text: state.error || text('status-stopped') };
  });
  readonly networks = computed(() => {
    const networks = this.state()?.container ? [] : this.state()?.networks ?? [];
    const chosen = this.bindAddress();
    return chosen === ALL_NETWORKS || networks.some(n => n.address === chosen)
      ? networks : [...networks, { name: '', address: chosen }];
  });

  private readonly bindAddress = signal(ALL_NETWORKS);
  private readonly translate = inject(TranslateService);
  private readonly deviceService = inject(DeviceService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);

  readonly form = this.fb.group({
    bindAddress: [ALL_NETWORKS],
    port: [4840, [Validators.required, Validators.min(1), Validators.max(65535)]],
    advertisedAddress: ['', Validators.pattern(/^\S*$/)],
    offlineValue: ['last' as OpcLocalServer['offlineValue']],
    minSamplingIntervalMs: [250, [Validators.required, Validators.min(50)]],
    basic256: [true],
    aes256: [true],
    unencrypted: [false],
    withUser: [true],
    username: ['', Validators.required],
    password: ['', Validators.required],
    anonymous: [false],
  }, { validators: [
    (form: AbstractControl): ValidationErrors | null => {
      const { basic256, aes256, unencrypted } = form.value;
      return basic256 || aes256 || unencrypted ? null : { encryption: true };
    },
    (form: AbstractControl): ValidationErrors | null => {
      const { anonymous, withUser } = form.value;
      return anonymous || withUser ? null : { signIn: true };
    },
  ] });

  /** Why it can't be saved, and where to fix it; shown on the other parts too. */
  readonly problem = signal<{ text: string; section: Section } | null>(null);
  readonly certificateError = signal('');

  private value: OpcLocalServer | null = null;
  private onChange: (value: OpcLocalServer | null) => void = () => {};

  constructor() {
    this.form.controls.withUser.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.updateUser());
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(({ bindAddress }) => {
      this.bindAddress.set(bindAddress || ALL_NETWORKS);
      this.changed();
    });
    effect(() => {
      const [gateway, name, on] = [this.gatewayDeviceId(), this.connectorName(), this.enabled()];
      untracked(() => this.store.watchState(on && gateway ? gateway : '', on && name ? `opcua_server_state_${name}` : ''));
    });
    effect(() => {
      const refs = this.active() && this.enabled() && this.section() === 'tags' ? this.tags() : [];
      this.gatewayDeviceId();
      untracked(() => this.store.watchValues(refs));
    });
  }

  writeValue(value: OpcLocalServer | null): void {
    this.value = value ?? null;
    const { enabled = false, server = {}, security = {}, offlineValue = 'last', tags = [], autoDevices = [] } = value ?? {} as OpcLocalServer;
    const user = security.users?.[0];
    const policies = security.policies ?? [BASIC256, AES256];
    this.form.reset({
      bindAddress: server.bindAddress || ALL_NETWORKS,
      port: server.port ?? 4840,
      advertisedAddress: server.advertisedAddress ?? '',
      offlineValue,
      minSamplingIntervalMs: server.minSamplingIntervalMs ?? 250,
      basic256: policies.includes(BASIC256),
      aes256: policies.includes(AES256),
      unencrypted: !!security.unencrypted,
      withUser: !!user || !security.anonymous,
      username: user?.username ?? '',
      password: user?.password ?? '',
      anonymous: !!security.anonymous,
    }, { emitEvent: false });
    this.updateUser();
    this.bindAddress.set(this.form.value.bindAddress);
    this.enabled.set(enabled);
    this.tags.set(tags);
    this.autoDevices.set(autoDevices);
    this.findProblem();
  }

  registerOnChange(fn: (value: OpcLocalServer | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(_: () => void): void {}

  validate(): ValidationErrors | null {
    return !this.enabled() || this.form.valid ? null : { localServer: { valid: false } };
  }

  toggle(enabled: boolean): void {
    this.enabled.set(enabled);
    this.changed();
  }

  tagsChanged(tags: OpcServerTag[]): void {
    this.tags.set(tags);
    this.changed();
  }

  autoDevicesChanged(devices: string[]): void {
    this.autoDevices.set(devices);
    this.changed();
  }

  downloadCertificate(): void {
    this.certificateError.set('');
    gatewayCall<{ fileName: string; certificate: string }>(this.deviceService, this.gatewayDeviceId(), 'opcua_server_certificate',
      { connectorName: this.connectorName() }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ fileName, certificate }) =>
        saveFile(fileName, Uint8Array.from(atob(certificate), c => c.charCodeAt(0)), 'application/pkix-cert'),
      error: (e) => this.certificateError.set(e?.status || !e?.message
        ? this.translate.instant('gateway.local-server.gateway-unreachable') : e.message),
    });
  }

  private updateUser(): void {
    const { username, password, withUser } = this.form.controls;
    [username, password].forEach(control => withUser.value ? control.enable({ emitEvent: false }) : control.disable({ emitEvent: false }));
    this.form.updateValueAndValidity({ emitEvent: false });
  }

  private changed(): void {
    this.findProblem();
    const v = this.form.getRawValue();
    const others = this.value?.security?.users?.slice(1) ?? [];
    const known = [BASIC256, AES256];
    this.value = {
      ...this.value,
      enabled: this.enabled(),
      server: {
        ...this.value?.server,
        bindAddress: v.bindAddress,
        port: v.port,
        advertisedAddress: v.advertisedAddress ?? '',
        minSamplingIntervalMs: v.minSamplingIntervalMs,
      },
      security: {
        ...this.value?.security,
        policies: [...(v.basic256 ? [BASIC256] : []), ...(v.aes256 ? [AES256] : []),
          ...(this.value?.security?.policies ?? []).filter(p => !known.includes(p))],
        unencrypted: v.unencrypted,
        anonymous: v.anonymous,
        users: v.withUser ? [{ username: v.username, password: v.password }, ...others] : [],
      },
      offlineValue: v.offlineValue,
      tags: this.tags(),
      autoDevices: this.autoDevices(),
    };
    this.onChange(this.value);
  }

  private findProblem(): void {
    const { port, minSamplingIntervalMs, advertisedAddress, username, password } = this.form.controls;
    const problem = (text: string, section: Section) => ({ text: `gateway.local-server.problem-${text}`, section });
    this.problem.set(!this.enabled() || this.form.valid ? null
      : port.invalid ? problem('port', 'connection')
      : minSamplingIntervalMs.invalid || advertisedAddress.invalid ? problem('connection', 'connection')
      : username.invalid || password.invalid ? problem('user', 'security')
      : this.form.hasError('signIn') ? problem('sign-in', 'security') : problem('encryption', 'security'));
  }
}
