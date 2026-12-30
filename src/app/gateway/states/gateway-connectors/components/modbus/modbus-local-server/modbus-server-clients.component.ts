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

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { ServerWritesComponent } from '../../../../../shared/public-api';
import { ModbusServerState } from '../../../models/public-api';

/** Who uses the server, what was written and what was refused. */
@Component({
  selector: 'st-modbus-server-clients',
  templateUrl: './modbus-server-clients.component.html',
  styleUrls: ['../../../../../shared/components/local-server/local-server.scss'],
  styles: ':host { display: flex; flex-direction: column; gap: 16px; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule, ServerWritesComponent],
})
export class ModbusServerClientsComponent {

  readonly state = input.required<ModbusServerState | null>();

  readonly clientColumns = ['client', 'connected', 'requests', 'errors'];
  readonly refusedColumns = ['time', 'client', 'reason', 'count'];

  readonly clients = computed(() => this.state()?.clients ?? []);
  readonly writes = computed(() => this.state()?.writes ?? []);
  readonly refused = computed(() => this.state()?.refused ?? []);
}
