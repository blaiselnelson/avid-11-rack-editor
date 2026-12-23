# 11R Editor

An open source Mac editor for the Avid Eleven Rack guitar processor. It talks to
the rack over USB and needs no Avid software, iLok or Java.

> **Status: early.** This version has only been run against a simulated rack,
> not a real one. It shows and edits rigs, saves them to the rack, and backs up
> and restores all 104 user slots.

## Download

Get the `.dmg` for your Mac from the
[releases page](https://github.com/blaiselnelson/avid-11-rack-editor/releases),
and drag the app into Applications. It isn't signed with an Apple developer
certificate, so the first time macOS blocks it: approve it in System Settings →
Privacy & Security. After that the app updates itself.

## Run it from the code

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

`npm run build` makes the app in `dist/`. To try the installed app without a rack:
`open -a "11R Editor" --args --simulator`.

## Editing

The app starts read-only every time: `src/js/read-only.js` checks each outgoing
MIDI message and only lets known queries through. Click **READ-ONLY** in the
status bar to turn editing on. That needs a complete backup of all 104 user
slots, made by this app and still where you saved it.

- Controls change the rack as you move them, but a rig is only kept when you save
  it to a slot.
- To put a backup back, import its `.xml` or `.zip`. This overwrites the slots.
- A backup holds rigs, not rack-wide settings such as main volume or input.
- The rack reports no serial number, so the app can't tell two racks apart. Make
  a new backup if you connect a different one.
- Factory slots are never written to.
- The expression pedal and footswitch jack can't be set up from the app. Use the
  rack's front panel.

## Updates

At launch the app asks GitHub whether there is a newer release, and shows
**UPDATE AVAILABLE** in the status bar if so. Nothing is installed until you
choose to.

New versions come from `trunk`: when a change to the app lands there and passes
the Mac build and tests, the workflow asks the owner to approve a release, then
signs and publishes it. `src/updater.js` only installs downloads signed with the
project's key.

A fork that publishes its own releases needs its own repository name and public
key in `src/updater.js`, and a `release` environment with required reviewers and
an `UPDATE_SIGNING_KEY` secret.

`UserManual.txt` came with 11 Edit and describes the editing features.

## Tests

```
npm test             # rules and file names
npm run test:app     # the whole app against the simulator (first: npm install --no-save playwright@1.63.0)
npm run test:bridge  # the MIDI bridge, macOS only
npm run test:update  # the built app updating itself, macOS only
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
