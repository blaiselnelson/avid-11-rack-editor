# 11R Editor

An open source Mac editor for the Avid Eleven Rack guitar processor. It talks to
the rack over USB and needs no Avid software, iLok or Java.

> **Status: early.** This version has only been run against a simulated rack,
> not a real one. It is read-only: it shows the current rig and backs up all 104
> user slots, and it refuses to send anything that would change the rack.

## Try it

Needs [Node.js](https://nodejs.org) 22 or later. Building for a real rack also
needs the Xcode command line tools (`xcode-select --install`).

```
npm ci
npm run simulator    # no rack needed
```

With a rack connected:

```
npm run bridge       # once, builds the MIDI bridge
npm start
```

Use the rack's own controls to switch rigs; the window follows. **Export all
patches…** saves every user slot as a `.tfx` file, plus an index and a zip. The
app tells you if any slot could not be read.

`npm run build` makes an app you can install, in `dist/`. It isn't signed with an
Apple developer certificate, so macOS asks you to approve it the first time, in
System Settings → Privacy & Security.

## Read-only mode

`src/js/read-only.js` checks every outgoing MIDI message and only lets known
queries through. Starting with `--allow-writes` turns that off and enables the
editing features inherited from 11 Edit. Those are untested here, so back up first.

`UserManual.txt` came with 11 Edit and describes those editing features.

## Tests

```
npm test             # rules and file names
npm run test:app     # the whole app against the simulator (first: npm install --no-save playwright@1.63.0)
npm run test:bridge  # the MIDI bridge, macOS only
```

The simulator follows `docs/ElevenEdit_Technical_Reference.txt`, the message
reference written by Eleven Edit's author.

## Credits and license

MIT, see [LICENSE](LICENSE). Based on
[11 Edit](https://github.com/damielolar-CODE/Eleven-Edit) by Damilola Olalere and
[Eleven Edit](https://github.com/CharlesWardick/Eleven-Edit) by Charles Wardick,
with protocol research building on ElevenHack by Guillaume Schmid. The bundled
fonts use the SIL Open Font License. Details are in [NOTICE](NOTICE).

Not affiliated with or endorsed by Avid. Eleven Rack is a trademark of Avid
Technology.
