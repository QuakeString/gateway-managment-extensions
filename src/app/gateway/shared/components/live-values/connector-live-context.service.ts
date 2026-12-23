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

import { Injectable } from '@angular/core';
import { ConnectorSnapshot } from './live-values.models';

/**
 * Hands the open connector to its dialogs: which gateway it runs on and what
 * was last saved. The connectors page registers itself; the dialogs are
 * modal, so the page in front is always the one they belong to.
 */
@Injectable({ providedIn: 'root' })
export class ConnectorLiveContext {

  private read: (() => ConnectorSnapshot | null) | null = null;

  register(read: () => ConnectorSnapshot | null): void {
    this.read = read;
  }

  release(read: () => ConnectorSnapshot | null): void {
    if (this.read === read) {
      this.read = null;
    }
  }

  current(): ConnectorSnapshot | null {
    return this.read?.() ?? null;
  }
}
