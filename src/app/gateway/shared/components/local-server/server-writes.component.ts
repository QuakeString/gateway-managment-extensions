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
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { ServerWrite, shownValue } from './local-server.models';

/** What the clients of a server wrote, the last first. */
@Component({
  selector: 'st-server-writes',
  templateUrl: './server-writes.component.html',
  styleUrls: ['./local-server.scss'],
  styles: `
    :host { display: block; }
    .st-srv-writes { max-height: 420px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class ServerWritesComponent {
  readonly writes = input.required<ServerWrite[]>();

  readonly columns = ['time', 'client', 'tag', 'value', 'result'];
  readonly shownValue = shownValue;
}
