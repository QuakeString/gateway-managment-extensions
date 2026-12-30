# gateway-management-extension — agent notes

This is a SENTIENT UI extension (fork of ThingsBoard's gateway extension).
It is loaded into the SENTIENT UI at runtime; its `@shared/...`, `@core/...`,
`@home/...` and `@angular/*` imports are NOT bundled — they resolve through
SENTIENT's module map (`modules-map.ts`) at load time.

## Compile-time contract: sentient-ui-types
- `package.json` depends on `sentient-ui-types` (github QuakeString/sentient-ui-types),
  generated from SENTIENT's `ui-ngx`. NOT upstream `thingsboard-ui-types` —
  SENTIENT has diverged (e.g. `WidgetContext.units` is `TbUnit`, not `string`).
- The pinned tag MUST equal the SENTIENT release (image tag, e.g. 4.3.0.22)
  this build will run in — not ui-ngx's package.json version. New SENTIENT
  release → `scripts/publish-ui-types.sh <release-tag>` in the SENTIENT repo
  → bump the pin here → rebuild.
- `@angular/*`, `@ngrx/store`, echarts pins mirror SENTIENT `ui-ngx` exactly;
  the runtime supplies them. echarts comes from our fork `QuakeString/echarts`
  (tag `5.5.1-TB`) and `resolutions` points its zrender at `QuakeString/zrender`
  (tag `5.5.0-TB`); the fork does not export its type entry points, hence the
  `echarts/types/dist/*` path in `tsconfig.json`.
- Four places hard-code the types package path: `tsconfig.json` paths,
  `src/tsconfig.lib.json` rootDirs, `bundle.js`
  (reads `modules-map.ts` to decide externals), `load-tb-classes.js`
  (reads `styles.css` for the Tailwind blocklist).

## Build
- No global yarn: `corepack yarn install && corepack yarn build`
  (node from `~/.nvm/versions/node/v24.21.0/bin`: Angular CLI 22 needs Node
  ≥ 22.22.3 or ≥ 24.15.0; v20.20.2 stops at `ng build`). Output:
  `target/generated-resources/gateway-management-extension.js`.
- The build has three steps (Angular 22 and later): `ng build` (ng-packagr writes
  an ES module to `dist/gateway-extension/fesm2022`), `node bundle.js` (rollup
  turns it into the one SystemJS file, externals = the ids in `modules-map.ts`,
  `ngDevMode` replaced by `false`), `node install.js` (moves it to `target/`).
  ng-packagr itself is NOT patched any more: it moved from rollup to rolldown,
  which cannot write SystemJS.
- Bumping `@angular/compiler-cli` breaks `patches/@angular+compiler-cli+<ver>.patch`
  (it nulls `classDebugInfo` in a hash-named bundle chunk; three lines in 22).
  Move the old patch aside before install, re-apply the one-line edits in the
  new chunk, then write the patch by hand with `diff -u` against the pristine
  file (`patch-package <name>` tends to produce a huge wrong diff).
- Sanity check a build: the bundle's `System.register([...])` externals
  (33 ids today) must all exist in SENTIENT's `modules-map.ts`, and the source
  map must list no `node_modules/@angular/...` source: an Angular entry point
  that is bundled instead of shared fails at runtime ("inject() must be called
  from an injection context"). If one shows up, add it to SENTIENT's
  `modules-map.ts`, as was done for `@angular/core/rxjs-interop`.
- An extension bundle built for Angular 18 does not load in an Angular 22
  SENTIENT and the other way round: rebuild with the matching types.
- Lint is still on angular-eslint 18 / eslint 8; `.eslintrc.json` ignores
  `src/**` anyway.

## Ship
Copy the built bundle to SENTIENT `data/resources/js_modules/` (committed
artifact there); SENTIENT upserts it into its resource table on start/upgrade.

## Key sheet fill-drag
- `shared/components/spreadsheet-keys/spreadsheet-fill.ts` holds the fill rules
  (pure functions, no Angular). A column opts in with `fill:` in its
  `SpreadsheetColumnConfig`: `'series'` for key names, `'increment'`, or the
  connector's address rule. No `fill` means copy. A new connector panel needs
  its own address rule there.
- New rows come from the host through `addRowsRequested`; the sheet moves them
  to the end of the list (the mapping panel inserts new keys first).

## Key sheet live values
- `shared/components/live-values/`: `LiveValuesStore` (one per open sheet) finds
  the device and subscribes over SENTIENT's websocket; it never asks the gateway
  or the device to read anything. Time series sheets read latest telemetry,
  Attributes sheets read client attributes, other sheets have no live columns.
- The two columns are not in a connector's column list: the sheet inserts them
  (`shownColumns`), so copy, fill, import and export never see them.
- A new connector panel passes `[liveValues]` on to its keys panel:
  `liveValuesOfDevice` when the config names the device, `liveValuesOfMapping`
  when one mapping makes many devices (the user then picks one in the toolbar).

## Servers the gateway runs itself (OPC UA, Modbus)
- `shared/components/local-server/` has what a server page needs whatever its
  protocol: `LocalServerStore` (the server's state from the gateway's client
  attribute, live values of the tags, both over the websocket), the picker for
  values of all connectors (gateway RPC `gateway_latest_values`), the address
  list, the last writes, the write method field. A page extends
  `LocalServerDirective` (`states/gateway-connectors/abstract/`).
- Both are a "Server" tab that edits `localServer` in the connector's
  configuration, and need gateway 4.23.0; an older one gets a notice.
- OPC UA: `components/opc/opc-local-server/` (`docs/OPCUA_SERVER.md` in
  sentient-gateway-rs). The connector's own server URL is optional while only
  this server is used.
- Modbus: `components/modbus/modbus-local-server/` (`docs/MODBUS_SERVER.md`).
  The earlier server (`slave`, fixed values, `modbus-slave-config`) stays for
  connectors that use it and for older gateways; `fromEarlierServer` converts.
