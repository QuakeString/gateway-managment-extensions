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

import { searchMatches } from '../../../../../shared/models/fuzzy-search';

/** A node as the gateway's browse RPCs answer it. With `recursive` a node
 *  carries its own `children`; one that has children the answer had no room
 *  for says `hasChildren` and nothing else. */
export interface BrowsedNode {
  nodeId: string;
  displayName: string;
  browseName?: string;
  nodeClass?: string;
  hasChildren?: boolean;
  dataType?: string;
  isArray?: boolean;
  children?: BrowsedNode[];
}

/** A node in the Discover dialog's tree. */
export interface OpcUaTreeNode {
  /** Unique per place in the tree: one node may sit under two folders. */
  id: number;
  nodeId: string;
  name: string;
  isVariable: boolean;
  dataType?: string;
  depth: number;
  parent?: OpcUaTreeNode;
  /** `undefined` until they have been read from the server. */
  children?: OpcUaTreeNode[];
  /** Direct children read so far and on the server. */
  fetched: number;
  total: number;
  expanded: boolean;
  selected: boolean;
  loading: boolean;
  loadError?: string;
}

/** A line of the tree: a node, or what is said below an open one. */
export interface OpcUaTreeRow {
  id: string;
  kind: 'node' | 'empty' | 'error' | 'more';
  node: OpcUaTreeNode;
  depth: number;
}

export interface PickedDevice {
  nodeId: string;
  displayName: string;
  tags: Array<{ key: string; value: string; type: string }>;
}

/** Rows opened by themselves once a folder has been read. */
const AUTO_EXPAND_ROWS = 200;

/** Objects the OPC UA companion models put between a device and its values.
 *  They have the same name on every device, so the Object above them is the
 *  one to make a device of. */
const STRUCTURE_NAMES = new Set(['ParameterSet', 'Device']);

let nextId = 0;

/** Methods are left out: the dialog picks values. */
export const toTreeNodes = (nodes: BrowsedNode[], parent?: OpcUaTreeNode): OpcUaTreeNode[] =>
  nodes.filter(n => n.nodeClass !== 'Method').map(n => {
    const node: OpcUaTreeNode = {
      id: nextId++,
      nodeId: n.nodeId,
      name: n.displayName || n.browseName || n.nodeId,
      isVariable: n.nodeClass === 'Variable',
      dataType: n.dataType ? n.dataType + (n.isArray ? '[]' : '') : undefined,
      depth: parent ? parent.depth + 1 : 0,
      parent,
      fetched: n.children?.length ?? 0,
      total: n.children?.length ?? 0,
      expanded: false,
      selected: false,
      loading: false,
    };
    if (n.children) {
      node.children = toTreeNodes(n.children, node);
    } else if (n.hasChildren === false) {
      node.children = [];
    }
    return node;
  });

export const canExpand = (node: OpcUaTreeNode): boolean => !node.children || node.children.length > 0;

/** The node and everything read below it. */
const walk = (nodes: OpcUaTreeNode[], visit: (node: OpcUaTreeNode) => void): void => {
  for (const node of nodes) {
    visit(node);
    if (node.children) {
      walk(node.children, visit);
    }
  }
};

/** Opens the folders below `root` that lead to values, nearest first, until
 *  the list would get long. */
export const expandToValues = (root: OpcUaTreeNode): void => {
  const withValues = new Set<OpcUaTreeNode>();
  walk([root], node => {
    if (node.isVariable) {
      for (let p = node.parent; p && !withValues.has(p); p = p.parent) {
        withValues.add(p);
      }
    }
  });
  let rows = root.children?.length ?? 0;
  const queue = [...(root.children ?? [])];
  for (let node = queue.shift(); node; node = queue.shift()) {
    if (node.isVariable || !withValues.has(node) || rows + node.children.length > AUTO_EXPAND_ROWS) {
      continue;
    }
    node.expanded = true;
    rows += node.children.length;
    queue.push(...node.children);
  }
};

/** The lines to show. While searching: every match among the nodes read so
 *  far with the folders above it. A folder that matches opens and closes as
 *  usual, so what is in it can be picked. */
export const treeRows = (roots: OpcUaTreeNode[], search: string): OpcUaTreeRow[] => {
  const query = search.trim();
  const matches = new Set<OpcUaTreeNode>();
  const above = new Set<OpcUaTreeNode>();
  if (query) {
    walk(roots, node => {
      if (searchMatches(query, node.name, node.nodeId)) {
        matches.add(node);
        for (let p = node.parent; p && !above.has(p); p = p.parent) {
          above.add(p);
        }
      }
    });
  }
  const rows: OpcUaTreeRow[] = [];
  const add = (kind: OpcUaTreeRow['kind'], node: OpcUaTreeNode, depth: number) =>
    rows.push({ id: `${kind}-${node.id}`, kind, node, depth });
  const push = (nodes: OpcUaTreeNode[], filtered: boolean) => {
    for (const node of nodes) {
      const matched = !filtered || matches.has(node);
      if (!matched && !above.has(node)) {
        continue;
      }
      add('node', node, node.depth);
      if (!matched || (filtered && !node.expanded)) {
        push(node.children ?? [], true);
        continue;
      }
      if (!node.expanded) {
        continue;
      }
      push(node.children ?? [], false);
      if (node.loadError) {
        add('error', node, node.depth + 1);
      }
      if (node.children && node.fetched < node.total) {
        add('more', node, node.depth + 1);
      } else if (node.children?.length === 0) {
        add('empty', node, node.depth + 1);
      }
    }
  };
  push(roots, !!query);
  return rows;
};

/** Whether some folder has not been read, so a search may miss something. A
 *  link back to a folder that was read elsewhere does not count. */
export const hasUnread = (roots: OpcUaTreeNode[]): boolean => {
  const read = new Set<string>();
  const unread = new Set<string>();
  walk(roots, node => (node.children && node.fetched >= node.total ? read : unread).add(node.nodeId));
  return [...unread].some(id => !read.has(id));
};

/** The values below a folder that have been read. What is below a value
 *  describes it (range, unit, array elements) and is picked by hand. */
export const valuesBelow = (node: OpcUaTreeNode): OpcUaTreeNode[] => {
  const values: OpcUaTreeNode[] = [];
  const collect = (nodes: OpcUaTreeNode[]) => {
    for (const child of nodes) {
      if (child.isVariable) {
        values.push(child);
      } else if (child.children) {
        collect(child.children);
      }
    }
  };
  collect(node.children ?? []);
  return values;
};

/** The device a value goes to: the nearest ticked folder above it. */
const deviceOf = (value: OpcUaTreeNode): OpcUaTreeNode | undefined => {
  let p = value.parent;
  while (p && (p.isVariable || !p.selected)) {
    p = p.parent;
  }
  return p;
};

/** The folder to tick for a value that has no device yet. */
const defaultDevice = (value: OpcUaTreeNode): OpcUaTreeNode | undefined => {
  let nearest: OpcUaTreeNode | undefined;
  for (let p = value.parent; p; p = p.parent) {
    if (p.isVariable) {
      continue;
    }
    if (!STRUCTURE_NAMES.has(p.name)) {
      return p;
    }
    nearest ??= p;
  }
  return nearest;
};

/** Ticks or unticks a node. A value always belongs to a ticked folder:
 *  ticking one ticks its folder when none above it is, and unticking a
 *  folder unticks the values that are left without one. */
export const setSelected = (node: OpcUaTreeNode, selected: boolean): void => {
  node.selected = selected;
  if (node.isVariable) {
    if (selected && !deviceOf(node)) {
      const device = defaultDevice(node);
      if (device) {
        device.selected = true;
      }
    }
  } else if (!selected) {
    walk(node.children ?? [], child => {
      if (child.isVariable && child.selected && !deviceOf(child)) {
        child.selected = false;
      }
    });
  }
};

export const allValuesSelected = (folder: OpcUaTreeNode): boolean => {
  const values = valuesBelow(folder);
  return values.length > 0 && values.every(v => v.selected);
};

/** Ticks every value below a folder, or unticks them when all are ticked. */
export const toggleValues = (folder: OpcUaTreeNode): void => {
  const select = !allValuesSelected(folder);
  const values = valuesBelow(folder);
  if (select && values.some(v => !deviceOf(v))) {
    folder.selected = true;
  }
  values.forEach(v => { v.selected = select; });
};

/** One name per node. Nodes with the same name are told apart by the folders
 *  above them (`Port S1.ProcessDataInput`), as few as it takes. */
const uniqueNames = (nodes: OpcUaTreeNode[], separator: string, root?: OpcUaTreeNode): string[] => {
  const used = new Set<string>();
  const names = nodes.map(node => node.name);
  const above = nodes.map(node => node.parent);
  for (;;) {
    const count = new Map<string, number>();
    names.forEach(name => count.set(name, (count.get(name) ?? 0) + 1));
    let changed = false;
    names.forEach((name, i) => {
      const folder = above[i];
      if (count.get(name) > 1 && folder && folder !== root) {
        names[i] = folder.name + separator + name;
        above[i] = folder.parent;
        changed = true;
      }
    });
    if (!changed) {
      break;
    }
  }
  return names.map(name => {
    let unique = name;
    for (let i = 2; used.has(unique); i++) {
      unique = `${name}_${i}`;
    }
    used.add(unique);
    return unique;
  });
};

/** The ticked folders as devices, each with the ticked values that belong to
 *  it. Values directly under Objects go to a device for Objects itself. */
export const pickedDevices = (roots: OpcUaTreeNode[]): PickedDevice[] => {
  // By NodeId: a value linked from two folders of one device is read once.
  const devices = new Map<OpcUaTreeNode, Map<string, OpcUaTreeNode>>();
  const loose = new Map<string, OpcUaTreeNode>();
  walk(roots, node => {
    if (!node.isVariable) {
      if (node.selected) {
        devices.set(node, new Map());
      }
      return;
    }
    if (node.selected) {
      const values = devices.get(deviceOf(node)) ?? loose;
      if (!values.has(node.nodeId)) {
        values.set(node.nodeId, node);
      }
    }
  });
  const tags = (values: OpcUaTreeNode[], root?: OpcUaTreeNode) => {
    const keys = uniqueNames(values, '.', root);
    return values.map((v, i) => ({ key: keys[i], value: v.nodeId, type: 'identifier' }));
  };
  const names = uniqueNames([...devices.keys()], ' ');
  const picked = [...devices].map(([device, values], i) => ({
    nodeId: device.nodeId,
    displayName: names[i],
    tags: tags([...values.values()], device),
  }));
  if (loose.size) {
    picked.push({ nodeId: 'i=85', displayName: 'Objects', tags: tags([...loose.values()]) });
  }
  return picked;
};
