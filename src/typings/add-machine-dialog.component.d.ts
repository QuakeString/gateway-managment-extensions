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

// SENTIENT's "Add machine" window, which the UI provides from the release after 4.4.3.27.
// Stands in for the types until `sentient-ui-types` is pinned to that release: then delete this
// file, its `paths` entry in tsconfig.json and `newExternals` in bundle.js.

export interface PlacementMachine {
  entityType: string;
  id: string;
  name: string;
  machineType?: string | null;
  usedMountPoints: string[];
}

export interface FreeSensor {
  id: string;
  name: string;
  type: string;
  active: boolean;
  axisOrientation?: string | null;
}

export interface AddMachineDialogData {
  plant?: { id: string; name: string };
  sensors?: { sensor?: FreeSensor; mountPoint?: string; axisOrientation?: string }[];
  machines?: PlacementMachine[];
}

export interface AddMachineDialogResult {
  finishSetup: boolean;
}

export declare class AddMachineDialogComponent {}
