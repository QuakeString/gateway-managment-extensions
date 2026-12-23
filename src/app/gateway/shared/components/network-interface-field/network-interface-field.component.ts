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

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { SharedModule } from '@shared/public-api';
import { DeviceService } from '@core/public-api';
import { TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { rpcBody } from '../../../states/gateway-connectors/components/modbus/modbus-serial/serial-port.models';
import { searchMatches } from '../../models/fuzzy-search';

/** One interface as the gateway's `gateway_network_interfaces` RPC lists it. */
export interface NetworkInterfaceInfo {
  name: string;
  kind: 'ethernet' | 'usb' | 'wifi' | 'virtual' | 'generic';
  /** A cable is in, or the Wi-Fi is joined; absent when not known. */
  link?: boolean;
  product?: string;
  mac?: string;
  addresses: string[];
}

interface NetworkInterfacesAnswer {
  /** The gateway runs in a container (Docker, Podman, Kubernetes). */
  container: boolean;
  interfaces: NetworkInterfaceInfo[];
}

interface InterfaceRow {
  nic: NetworkInterfaceInfo;
  desc: string;
  icon: string;
}

const KIND_ICON: Record<NetworkInterfaceInfo['kind'], string> = {
  ethernet: 'settings_ethernet',
  usb: 'usb',
  wifi: 'wifi',
  virtual: 'lan',
  generic: 'settings_ethernet',
};

/**
 * The network interface of a connector that talks raw Ethernet: free text,
 * with the interfaces the gateway has offered below it. Typing filters the
 * list; what is typed is used as it is when nothing is picked.
 */
@Component({
  selector: 'st-network-interface-field',
  templateUrl: './network-interface-field.component.html',
  styleUrls: ['./network-interface-field.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule, ReactiveFormsModule, CdkOverlayOrigin, CdkConnectedOverlay],
})
export class NetworkInterfaceFieldComponent {

  readonly control = input.required<FormControl<string>>();
  /** The gateway device; without it there is nothing to ask. */
  readonly gatewayDeviceId = input<string>();
  readonly placeholder = input('');
  readonly requiredText = input('');

  readonly open = signal(false);
  readonly loading = signal(false);
  readonly answer = signal<NetworkInterfacesAnswer>(null);
  readonly problem = signal<'unsupported' | 'unreachable'>(null);
  /** The user typed since the list opened: filter by it. */
  readonly typed = signal(false);
  readonly active = signal(-1);
  readonly width = signal(0);
  /** The control's value, kept as a signal for the list. */
  readonly value = signal('');

  readonly positions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ];

  readonly rows = computed<InterfaceRow[]>(() => {
    const query = this.typed() ? this.value().trim().toLowerCase() : '';
    return (this.answer()?.interfaces ?? [])
      .map(nic => ({ nic, desc: this.describe(nic), icon: KIND_ICON[nic.kind] ?? KIND_ICON.generic }))
      .filter(row => !query || searchMatches(query, row.nic.name, row.desc));
  });

  readonly noMatch = computed(() => !!this.answer()?.interfaces.length && !this.rows().length);

  /** In a container that sees none of the machine's own adapters. */
  readonly isolated = computed(() => {
    const answer = this.answer();
    return !!answer?.container && answer.interfaces.every(nic => nic.kind === 'virtual');
  });

  private readonly deviceService = inject(DeviceService);
  private readonly translate = inject(TranslateService);
  private readonly field = viewChild<ElementRef<HTMLElement>>('field');
  private readonly inputEl = viewChild<ElementRef<HTMLInputElement>>('inputEl');
  private request: Subscription;

  constructor() {
    effect((onCleanup) => {
      const control = this.control();
      this.value.set(control.value ?? '');
      const sub = control.valueChanges.subscribe(v => this.value.set(v ?? ''));
      onCleanup(() => sub.unsubscribe());
    });
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  show(): void {
    if (this.control().disabled) {
      return;
    }
    if (!this.open()) {
      // In a narrow window the field is too small for a name, its address and the link.
      this.width.set(Math.max(this.field()?.nativeElement.getBoundingClientRect().width ?? 0, 340));
      this.typed.set(false);
      this.active.set(-1);
      this.open.set(true);
      // A cable may have been plugged in since: ask again on every opening.
      if (!this.loading()) {
        this.load();
      }
    }
  }

  hide(): void {
    this.open.set(false);
  }

  toggle(event: MouseEvent): void {
    event.preventDefault();
    if (this.open()) {
      this.hide();
    } else {
      this.inputEl()?.nativeElement.focus();
      this.show();
    }
  }

  onInput(): void {
    this.show();
    this.typed.set(true);
    this.active.set(-1);
  }

  onKey(event: KeyboardEvent): void {
    const rows = this.rows();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.show();
        this.active.set(rows.length ? (this.active() + 1) % rows.length : -1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.show();
        this.active.set(rows.length ? (this.active() <= 0 ? rows.length - 1 : this.active() - 1) : -1);
        break;
      case 'Enter':
        if (this.open() && rows[this.active()]) {
          event.preventDefault();
          this.pick(rows[this.active()].nic);
        }
        break;
      case 'Escape':
        if (this.open()) {
          event.stopPropagation();
          this.hide();
        }
        break;
    }
  }

  pick(nic: NetworkInterfaceInfo): void {
    const control = this.control();
    control.setValue(nic.name);
    control.markAsDirty();
    control.markAsTouched();
    this.hide();
  }

  refresh(event: MouseEvent): void {
    event.preventDefault();
    this.load();
  }

  private load(): void {
    const id = this.gatewayDeviceId();
    if (!id) {
      this.problem.set('unreachable');
      return;
    }
    this.request?.unsubscribe();
    this.loading.set(true);
    this.problem.set(null);
    this.request = this.deviceService.sendTwoWayRpcCommand(id, {
      method: 'gateway_network_interfaces',
      params: {},
      timeout: 10000,
    }, { ignoreLoading: true, ignoreErrors: true }).subscribe({
      next: (response) => {
        const body = rpcBody(response);
        this.loading.set(false);
        if (Array.isArray(body?.interfaces)) {
          this.answer.set({ container: !!body.container, interfaces: body.interfaces });
        } else {
          // An older gateway: the method is not there.
          this.answer.set(null);
          this.problem.set('unsupported');
        }
      },
      error: () => {
        this.loading.set(false);
        this.problem.set('unreachable');
      },
    });
  }

  private describe(nic: NetworkInterfaceInfo): string {
    // The address first: a long product name is what gets cut off.
    return [
      nic.addresses?.join(', ') || this.translate.instant('gateway.network-interface.no-address'),
      nic.product || this.translate.instant(`gateway.network-interface.kind-${nic.kind ?? 'generic'}`),
    ].join(' · ');
  }
}
