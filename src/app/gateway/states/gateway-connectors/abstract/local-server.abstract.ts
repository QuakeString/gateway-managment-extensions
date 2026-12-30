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

import { computed, Directive, effect, inject, input, signal, untracked } from '@angular/core';
import { ControlValueAccessor, ValidationErrors, Validator } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { LocalServerState, LocalServerStore, ValueRef } from '../../../shared/public-api';
import { GatewayConnectorVersionMappingUtil } from '../utils/public-api';

export const ALL_NETWORKS = '0.0.0.0';

/**
 * The page of a server the gateway runs itself, the "Server" tab of a
 * connector: `localServer` in its configuration. The page's component provides
 * a `LocalServerStore`.
 */
@Directive()
export abstract class LocalServerDirective<Config extends { enabled: boolean }, State extends LocalServerState, Section extends string>
  implements ControlValueAccessor, Validator {

  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();
  readonly gatewayVersion = input<string>();
  /** Whether the user is looking at the tab. */
  readonly active = input(false);

  readonly ALL_NETWORKS = ALL_NETWORKS;
  readonly store = inject<LocalServerStore<State>>(LocalServerStore);

  abstract readonly neededVersion: string;
  abstract readonly section: { (): Section };
  /** The gateway's client attribute, before the connector's name. */
  protected abstract readonly stateKey: string;
  /** The values that are shown live now. */
  protected abstract shownRefs(): ValueRef[];

  readonly enabled = signal(false);
  readonly state = this.store.state;
  /** Why it can't be saved, and where to fix it; shown on the other parts too. */
  readonly problem = signal<{ text: string; section: Section } | null>(null);

  readonly tooOld = computed(() => !!this.gatewayVersion() &&
    GatewayConnectorVersionMappingUtil.parseVersion(this.gatewayVersion()) <
    GatewayConnectorVersionMappingUtil.parseVersion(this.neededVersion));
  readonly status = computed(() => {
    const state = this.state();
    const text = (key: string) => this.translate.instant(`gateway.local-server.${key}`);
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

  protected readonly bindAddress = signal(ALL_NETWORKS);
  protected readonly translate = inject(TranslateService);
  /** With what this page does not show. */
  protected value: Config | null = null;
  protected onChange: (value: Config | null) => void = () => {};

  protected constructor() {
    effect(() => {
      const [gateway, name, on] = [this.gatewayDeviceId(), this.connectorName(), this.enabled()];
      untracked(() => this.store.watchState(on && gateway ? gateway : '', on && name ? `${this.stateKey}_${name}` : ''));
    });
    effect(() => {
      const refs = this.active() && this.enabled() ? this.shownRefs() : [];
      this.gatewayDeviceId();
      untracked(() => this.store.watchValues(refs));
    });
  }

  abstract writeValue(value: Config | null): void;
  abstract validate(): ValidationErrors | null;
  protected abstract changed(): void;

  registerOnChange(fn: (value: Config | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(_: () => void): void {}

  toggle(enabled: boolean): void {
    this.enabled.set(enabled);
    this.changed();
  }
}
