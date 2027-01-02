# Changelog

Notable changes to the gateway management extension, the part of the SENTIENT
UI that configures gateways and their connectors. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

The extension has no releases of its own: its bundle is committed to SENTIENT
(`data/resources/js_modules/`) and ships in a SENTIENT release, built against
the `sentient-ui-types` tag of that release. Sections are named by the
SENTIENT release that first carried the change. The connector features need a
Sentient Gateway new enough to support them (named in the entry).

## [Unreleased]

### Added
- S7 keys: value types **s5time** (S5 timer words such as `DB18.DBW40`) and
  **time** (IEC TIME, 32 bits). Both arrive in milliseconds; a divider of 1000
  gives seconds.
- **ONVIF cameras** connector page (Sentient Gateway 4.24.0): a Cameras tab
  lists the cameras with what each sends. **Find cameras** asks the gateway to
  search its own networks and any address ranges typed in (for cameras on
  another VLAN), shows cameras and recorders that answered, and **Add** opens
  the camera form filled in. The form has the device name, address, ONVIF
  login, and switches for events, unknown events and PTZ.

### Changed
- OPC UA and Modbus connectors: the tab with the servers the gateway reads from
  is now called **Client**, next to **Server**. The texts of both connectors use
  the standard OPC UA and Modbus terms (for example **Minimum sampling
  interval**, **Security policy**, **Authentication**, **Byte order**). The name
  is written **OPC UA** everywhere, not OPCUA or OPC-UA.

### Fixed
- **Discover OPC UA server**: the endpoint rows fit the window; the address has
  its own line. When a server's data cannot be shown, the window says why: it
  needs a login, or it has to trust the gateway's certificate first (the second
  needs the gateway release after 4.23.0).
- OPC UA, **Discover** in the data mapping: a connector that is not connected to
  its server was reported as disabled. The window now shows the gateway's reason.
- OPC UA **Security policy** also offers Aes128-Sha256-RsaOaep and
  Aes256-Sha256-RsaPss; applying such an endpoint left the old policy selected.
- OPC UA **Server** tab: the smallest minimum sampling interval is 100 ms, which
  is what the gateway uses; the page accepted 50 ms.

### Added
- OPC UA connector: a **Server** tab. The gateway itself becomes an OPC UA
  server and gives the values of all its connectors to any OPC UA client
  (SCADA, PLC, historian). **Add tags** lists every device of the gateway with
  its last values; each tag has a name, data type, unit and access, and writing
  is allowed tag by tag with a lowest and highest value. Encryption, sign-in,
  approval of new clients, connected clients and the last writes are on the
  same tab, and the tag list can be downloaded for setting up the client. The
  tab with the settings of the other server is now called **Connection to
  server**, and may stay empty when only the gateway's server is used. Needs
  Sentient Gateway 4.23.0.
- Modbus connector: a new **Server** tab. The gateway gives the values of all its
  connectors to any Modbus client over TCP, UDP or a serial line. **Add tags**
  lists every device with its last values and shows which registers they get; the
  register map shows live values, free registers and overlaps, and can be
  downloaded for setting up the client. Holding registers and coils can be opened
  for writing one by one, with a lowest and highest value; input registers and
  discrete inputs are always read only. The tab also has the order of the bytes,
  the response while a source is offline, a status bit for each device, the
  clients that may connect, and lists of connected clients, last writes and
  refused requests. A connector that uses the earlier server with fixed values
  keeps it, and **Use the new server** takes its settings over. The tab with the
  devices to read is now called **Connections to servers**. Needs Sentient
  Gateway 4.23.0.
- Connector type **MTConnect (CNC)**: reads machine tools of any make over the
  open MTConnect standard. Enter the address of the machine's agent, pick the
  machine from the list, and the values an OEE dashboard needs are ticked, with
  the same key names as the FANUC FOCAS connector uses. Every other value of the
  machine can be added from the list with its live value, and faults can become
  alarms. Needs Sentient Gateway 4.22.0; alarms need SENTIENT 4.4.3.29.
- BACnet: **Priority** (1 to 16) for shared attribute updates and for RPC methods
  that write. It was possible only on the Advanced tab.

### Fixed
- Data mapping of a device: values that you add from a browse window show up at
  once, for every connector. Before, the row stayed empty until the next click.
- IEC 61850, **Browse IED Model**: a value that you pick here is read as a number.
  With the fitting gateway the list names the value itself
  (`MMXU1.A.phsA.cVal.mag.f`), measured values and states stand first, the keys
  have short names (`MMXU1_A_phsA`) and the breaker position is a number.
- EtherNet/IP: **Browse Tags** and **Discover** work. Browse Tags never showed
  up, because the window was not given the tag list; Discover never asked the
  network and always said that there was no device. Browse Tags now reads the
  list from the PLC when you open it, also for a device with **Upload tag
  list** switched off. The members of a structure (`Conveyor_1.Speed`) can be
  opened and picked one by one, with a gateway after 4.21.0. Discover has a
  search address, for a PLC in another network.
- MQTT and REST mappings: the payload type **Custom** is no longer offered for
  a new mapping, because the gateway loads no custom converters and does not
  read such a mapping. A mapping saved with it still opens with Custom chosen,
  and its hint says to choose another payload type.
- Gateway versions are compared part by part. 4.10 and later were read as older
  than 4.4, so with a current gateway the DNP3 form offered no serial, TLS or
  UDP channel, no alternate addresses and no secure authentication, PROFINET no
  commissioning, and with 4.10 to 4.18 the connector list had no PROFINET and
  no DNP3.

### Added
- DNP3 secure authentication: **Session key change (requests)** and
  **Accept SHA-1**. They need Sentient Gateway 4.21.0.
- IO-Link Master: **Use for asset health** in the window of a vibration sensor.
  It says which values are the vibration and the temperature, and how often
  the raw waveform is recorded (SICK MPB10). The list shows the machine and
  position of such a sensor, or **Place on a machine**, which opens SENTIENT's
  own window. Needs SENTIENT after 4.4.3.27; waveforms need the Sentient
  Gateway release after 4.19.0.
- OPC UA **Discover**: **Network to scan**. Scan network searches the networks
  the gateway is in, or the one entered (`192.168.1.0/24`, `192.168.1.10-50`),
  says what was searched and selects the server it found. Needs the Sentient
  Gateway release after 4.18.6; an older gateway is named as the reason.
- OPC UA **Scheduled method calls**: a report strategy for each key.
- OPC UA time series and attributes: **Part of a packed value**. One node that
  holds several values in a list of bytes, such as an IO-Link sensor's process
  data, can feed a key for each of them: data type, byte offset, byte order,
  one bit as true or false, or a length for texts. The full-screen sheet has
  the same fields as columns; dragging a row down moves on to the next bytes
  or the next bit. Needs the Sentient Gateway release after 4.18.5.
- OPC UA mapping: **Scheduled method calls**. The gateway calls a method of the
  server every so often and stores its outputs as time series or attributes,
  for values a device only gives through a method (a SICK SIG300 reads the
  parameters of its IO-Link sensors that way). Methods can be picked from the
  server; an answer can be made to count only when one of its outputs has a
  given value. Needs the Sentient Gateway release after 4.18.5.

### Fixed
- Connectors: what you type right after adding or saving a connector stays. The
  gateway's answer a few seconds later filled the form again and removed it,
  for example the IP address of an IO-Link master.
- Connectors: the switches and status dots of all connectors no longer go off
  for a moment while the list refreshes.
- OPC UA server: the security policy **None** could not be chosen, showed as an
  empty field, and was not taken over from **Discover**.
- OPC UA **Browse server** for scheduled method calls listed tags that cannot
  be called. It now lists only the methods, already opened, and says where to
  add a tag. In every browse window a node without children lines up with its
  neighbours.
- The Data mapping window changed its width while scrolling, and the first key
  name of a list could be cut off.
- OPC UA **Discover** showed two devices of the same type as one server.
- Key editors of every connector: in a browser window under about 690 px high
  the Cancel and Apply buttons were below the screen. On a phone the key name
  was covered by the other columns, and the mapping window was wider than the
  screen when it had many keys.
- OPC UA connectors last saved for an older gateway version: opening them
  dropped the keys' calibration and report strategy and the node of RPC
  methods.
- OPC UA **Discover** in full screen: the list ran under the buttons and its
  last rows could not be reached. The same happened in a low browser window.
  The list now ends above the buttons and scrolls on its own.
- OPC UA **Discover** showed only the values directly under a top-level
  folder and said "No Variable nodes under this Object" for everything
  deeper, such as the sensor values of a SICK SIG300 IO-Link master. The
  window now shows the server as a tree at any depth: opening a folder reads
  everything below it (gateway 4.18.5 or newer; with an older gateway one
  level per click) and opens the folders that hold values. Nothing is left
  out silently: large folders have "Load more". A search box finds nodes by
  name or NodeId. Any folder can be ticked as the device; values with the
  same name get their folder in front of the key.
- OPC UA **Browse**, adding devices: values more than eight folders down were
  left out.

### Changed
- Launch command of a new gateway: `docker compose up -d`, so the gateway keeps
  running when the terminal is closed. The steps say in plain words what to do.
- Connector type IO-Link is named **IO-Link Master**: the connector talks to
  the master over the network, not IO-Link itself. Saved connectors are not
  affected.
- Connector types S7 and ADS are named SIEMENS S7 and BECKHOFF ADS, like
  OMRON FINS and FANUC FOCAS.
- Data Mapping lists Time series first, then Attributes, in every connector.
  Modbus, BACnet, MQTT, OPC UA and Request listed Attributes first.

### Added
- Modbus server (serial): the Port field lists the serial ports the gateway
  can see (`/dev/...` on Linux, `COMn` on Windows) with their kind, chip and
  USB ID, RS-485 or RS-232 when the adapter says so, the connectors using a
  port, and ports the gateway may not open. Type to filter, pick one, or type
  any path. A gateway in Docker that sees no port shows the compose
  `devices:` and `group_add:` lines with a copy button.
- Modbus server (serial): Detect searches the port for devices (Quick or
  Thorough), shows progress live and lists the devices that answered with
  their unit ID and line settings, and their vendor and product when the
  device reports them. "Use these settings" fills baud rate, byte size,
  stop bits, parity and unit ID (and byte and word order for devices in the
  gateway's device list) and highlights what it changed. A connector on the
  port pauses for the search. Needs the Sentient Gateway release after
  4.16.3; older gateways answer that they cannot list or search ports.
- Modbus baud rates 1200 and 2400.

### Changed
- Built for the Angular 22 SENTIENT UI (Angular 22, Material 22, TypeScript 6).
  No visible change. This bundle needs a SENTIENT release on Angular 22; older
  releases keep their own bundle.

### Fixed
- Key sheet import on OPC UA, MQTT and the other mapping connectors wrote
  the imported rows over the last existing keys and left empty keys at the
  top. Imported keys now go to the end of the list.
- Key sheet: the key count, the selection count and the import result no
  longer push the rows down when they appear; they show in a status line
  under the sheet.
- Modbus device dialog on gateways older than 3.5.2: the **Device profile**
  field was empty and could not be filled, so a device could not be added.

### Added
- Key sheet (the spreadsheet view of time series, attributes, attribute
  updates and RPC keys): fill by dragging, as in a spreadsheet. Drag the
  square in the corner of the selected cell down or up to repeat it; click a
  row number and drag its square to carry the whole row; drag past the last
  row to add keys. Key names count their trailing number (`temp9` to
  `temp10`), dropdowns and numbers copy, and each connector steps its
  address by the size of the data type: Modbus by registers (16-bit 1,
  32-bit 2, 64-bit 4), S7 and EtherCAT by bytes and bits (`DBX0.7` to
  `DBX1.0`), Mitsubishi and Omron by words (hex for X, Y, B, W), PROFINET
  by type width, OPC UA by the node id number, SNMP by the OID, DNP3 by
  point index. The cells show what will be written before the drop. Ctrl
  copies without counting, Escape cancels, Ctrl+Z or **Undo** takes the
  fill back.
- S7 tag browser: fixed size, theme colours, sortable columns, every tag
  (paged, select-all covers the whole search), search in its own row,
  fullscreen, and the certificate pin as a shield icon. Keys are named as
  TIA Portal shows them (`TRIGGER_DB.TRIG_5`, inputs/outputs/markers
  without their area), and Attribute Updates and RPC Methods browse too:
  attribute updates skip inputs, RPC rows choose Get / Set / Both (needs
  Sentient Gateway 4.16.0).
- Every connector's device dialog has a **Connection | Data Mapping**
  switch in its title bar; a saved device opens on its data mapping.
- Right-click on a key list's edit button opens it straight in the
  full-screen spreadsheet.
- Telemetry and attribute lists: **Delete selected** for the ticked keys.
- The connectors page selects the first connector on opening.
- S7 and SNMP passwords have the show/hide eye.
- Modbus slave dialog: **Detect order** reads a 32- or 64-bit value and shows
  it in all four byte/word orders with the one that makes sense (needs Sentient
  Gateway 4.14.0), plus help on what common devices use. A new slave defaults
  to BIG / LITTLE.
- Keys spreadsheet (Timeseries, Attributes, Attribute updates, RPC write):
  drag a column's edge to resize it, double-click the edge to reset.

### Fixed
- The PROFINET key popup opened empty, and so did the Modbus legacy slave
  dialog and nine legacy basic-config screens: their templates did not
  compile (a literal `@`, fields the legacy classes lacked) and the build
  shipped them blank.
- Keys spreadsheet: Ctrl+A and the header select only the rows the search
  matches, so Delete no longer removes hidden keys; the selection count is
  shown.
- S7: tag names keep their case in the address field; only absolute
  addresses are uppercased (an uppercased TIA name was not found).
- A browsed tag already in Timeseries can be added to Attributes.

### Changed
- One shared Data Mapping block draws every device dialog's key rows and
  opens their key popups (12 connectors; Modbus keeps its values block).
  Browse buttons sit after the edit button everywhere.
- Key popups open about 7x faster with thousands of keys: the form list is
  built in one go instead of revalidating it on every key.
- A new connector reports on value change or every report period.
- Configuration sync is decided from SENTIENT's own save times, not the
  browser's and the gateway's clocks, and the page checks again after a
  save until the gateway answers.
- Gateway logs show WARN in orange, with colours readable on the dark theme.
- Keys spreadsheet in full screen fills the window edge to edge, with square
  corners and no frame or shadow.

## [4.3.0.56] - 2026-11-02

### Changed
- Gateway labels say SENTIENT instead of ThingsBoard ([#4](https://github.com/QuakeString/gateway-managment-extensions/pull/4)).
- Keys panel: copy hover no longer clipped, one-line key cards, write buttons
  in the spreadsheet, and the row checkbox level with the delete button
  ([#2](https://github.com/QuakeString/gateway-managment-extensions/pull/2), [#3](https://github.com/QuakeString/gateway-managment-extensions/pull/3)).

## [4.3.0.55] - 2026-10-28

### Added
- Tick read keys and add them to RPC write or attribute updates with the same
  address and data type (needs Sentient Gateway 4.13.3 for the same on the
  gateway's own page) ([#1](https://github.com/QuakeString/gateway-managment-extensions/pull/1)).

## [4.3.0.50] - 2026-10-24

### Added
- Copy button on data key row headers.

### Changed
- OPC UA Discover Devices maps any folder by NodeId, with its variables; full
  screen and compact layout on both discover dialogs.

## [4.3.0.42] - 2026-10-10

### Added
- PROFINET connector form with GSDML import, keeping the device's diagnosis
  texts (gateway 4.8.0), and commissioning: network scan, names, addresses and
  resets (gateway 4.9.0).
- DNP3 connector: basic configuration (gateway 4.3.0), TLS and serial channels
  and Device Profile import (4.4.0), Secure Authentication and security
  statistic points (4.5.0), UDP channels (4.6.0), alternate addresses, a TCP
  local address and the reconnect delay (4.7.0).
- SNMP connector configuration form, trap receiver panel with SNMPv3 engine
  ID, and a Notifications list per device.
- Spreadsheet key editor: keyboard cell model, column resize, CSV export,
  import from several formats, select all.

### Fixed
- PROFINET scan dialog rows lay out as rows; Find on network names an
  unnamed device.

## Earlier

Built against upstream `thingsboard-ui-types` until SENTIENT 4.3.0.22, then
against `sentient-ui-types` from that tag.
