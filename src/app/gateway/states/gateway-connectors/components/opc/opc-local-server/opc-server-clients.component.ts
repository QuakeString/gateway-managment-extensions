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

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, take } from 'rxjs/operators';
import { DeviceService, DialogService } from '@core/public-api';
import { SharedModule } from '@shared/public-api';
import { gatewayCall, shownValue } from '../../../../../shared/public-api';
import { OpcServerCertificate, OpcServerState } from '../../../models/public-api';

/** Who may use the server, who does, and what was written. */
@Component({
  selector: 'st-opc-server-clients',
  templateUrl: './opc-server-clients.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss', './opc-server-clients.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class OpcServerClientsComponent {

  readonly state = input.required<OpcServerState | null>();
  readonly gatewayDeviceId = input<string>();
  readonly connectorName = input<string>();

  readonly clientColumns = ['client', 'user', 'encryption', 'tags', 'connected'];
  readonly writeColumns = ['time', 'client', 'tag', 'value', 'result'];
  readonly shownValue = shownValue;

  readonly waiting = computed(() => this.state()?.certificates?.waiting ?? []);
  readonly trusted = computed(() => this.state()?.certificates?.trusted ?? []);
  readonly refused = computed(() => this.state()?.certificates?.refused ?? []);
  readonly clients = computed(() => this.state()?.clients ?? []);
  readonly writes = computed(() => this.state()?.writes ?? []);

  /** The certificate that is being decided on. */
  readonly busy = signal('');
  readonly error = signal('');

  private readonly deviceService = inject(DeviceService);
  private readonly dialogService = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  decide(certificate: OpcServerCertificate, what: 'trust' | 'refuse' | 'remove'): void {
    this.busy.set(certificate.thumbprint);
    this.error.set('');
    // The new lists come with the state.
    gatewayCall(this.deviceService, this.gatewayDeviceId(), `opcua_server_${what}`,
      { connectorName: this.connectorName(), thumbprint: certificate.thumbprint })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => this.busy.set(''),
        error: (e) => {
          this.busy.set('');
          this.error.set(e?.status || !e?.message ? this.translate.instant('gateway.local-server.gateway-unreachable') : e.message);
        },
      });
  }

  remove(certificate: OpcServerCertificate): void {
    this.dialogService.confirm(
      this.translate.instant('gateway.local-server.remove-certificate-title', { name: certificate.name }),
      this.translate.instant('gateway.local-server.remove-certificate-text'),
      this.translate.instant('action.no'),
      this.translate.instant('action.yes'),
      true
    ).pipe(take(1), filter(Boolean)).subscribe(() => this.decide(certificate, 'remove'));
  }

  /** As much of it as tells two apart. */
  short(thumbprint: string): string {
    return (thumbprint ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 12).toUpperCase().replace(/(..)(?=.)/g, '$1:');
  }
}
