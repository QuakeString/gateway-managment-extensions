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

import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SharedModule } from '@shared/public-api';
import { ServerAddress } from './local-server.models';

/** The addresses a client can reach the server at, one for each network. */
@Component({
  selector: 'st-server-addresses',
  template: `
    @for (address of addresses(); track address.url) {
      <div class="st-srv-address">
        <span class="st-srv-url">{{ address.url }}</span>
        @if (address.network) {
          <span class="st-srv-sub">{{ address.network }}</span>
        }
        <tb-copy-button [copyText]="address.url" [tooltipText]="'action.copy' | translate" tooltipPosition="above"
                        icon="content_copy" color="primary" [miniButton]="false"/>
      </div>
    }`,
  styleUrls: ['./local-server.scss'],
  styles: `
    :host { display: block; min-width: 0; }
    .st-srv-address { display: flex; align-items: center; flex-wrap: wrap; column-gap: 8px; min-height: 40px; }
    .st-srv-url { overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [SharedModule],
})
export class ServerAddressesComponent {
  readonly addresses = input.required<ServerAddress[]>();
}
