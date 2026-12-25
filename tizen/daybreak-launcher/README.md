# Daybreak launcher

Minimal Samsung Tizen web app. On launch it fills the screen and navigates the top window to the live Daybreak board:

https://gildernew-max.github.io/frame-bfb9d71787

This folder is `tizen/daybreak-launcher/`, outside `docs/`. GitHub Pages publishes only `docs/`, so the widget is not part of the public site.

The 2026 Frame Pro (QN55LS03HWFXZA, Tizen 10, `192.168.68.55`) ignores `ed.apps.launch` over the websocket and will not open a URL in Samsung Internet. It does launch an installed app by id:

`POST http://192.168.68.55:8001/api/v2/applications/DaybrkLnch.Daybreak`

Home Assistant uses that request. The app id is `packageId.name` from `config.xml`: package `DaybrkLnch`, application name `Daybreak`, app id `DaybrkLnch.Daybreak`. A Tizen package id is exactly 10 letters or digits. The id in `config.xml` is what gets signed into the widget. An earlier sideload went black because the certificate profile was MorningBoard1 while `config.xml` said FrameDash1. Those two strings have to be the same id, and here they are: `DaybrkLnch`.

Until the board loads, `index.html` stays on screen: dark background, the text "Opening Daybreak", and the board URL. A blocked or failed navigation stays on that page instead of a black screen.

The hosted board cannot call Tizen APIs, so remote keys have to be registered in this packaged page before the navigation. `index.html` registers Play, Pause, Play/Pause, Channel Up, Channel Down, Fast Forward, Rewind, and the red key. `config.xml` declares `http://tizen.org/privilege/tv.inputdevice`. Arrow keys, OK, and Back are delivered without registration.

`tizen:allow-navigation` lists `gildernew-max.github.io` and `192.168.68.84`. The second host is Home Assistant, which serves the family scoreboards the board's tiles open. Subresources (tiles, fonts, scripts) are covered by `access origin="*"`.

## What Dave does by hand

Tizen Studio on the Mac is at `~/tizen-studio`. Packaging and install have to happen there. This repo cannot sign the widget: that needs Dave's Samsung account and the TV's DUID.

1. On the TV, turn Developer Mode on and set the host PC IP to `192.168.68.60` (the Mac). The TV is at `192.168.68.55`.
2. In Tizen Studio Certificate Manager, create a Samsung certificate and a security profile.
   - Sign in with Dave's Samsung account.
   - When the distributor certificate asks for a DUID, enter `uuid:a8772f4d-21dd-4e4d-bb25-928ec9ecb890`.
   - Remember the security profile name. `build.sh` passes it to `tizen package -s`. The profile name is not the package id. Leave the package id as `DaybrkLnch`.
3. Put the CLI on `PATH` (`~/tizen-studio/tools/ide/bin` and `~/tizen-studio/tools/sdb/bin`), then from this folder:

```bash
./build.sh PROFILE
sdb connect 192.168.68.55
tizen install -n Daybreak.wgt -t DEVICE
```

`PROFILE` is the Certificate Manager profile name. `DEVICE` is the name `sdb devices` prints after the connect (often the TV's IP). `build.sh` runs `tizen package -t wgt -s PROFILE` and leaves `Daybreak.wgt` in this folder. The `.wgt` is a signed build output; do not commit it.

4. Launch from Home Assistant (or any machine on the LAN):

```bash
curl -X POST http://192.168.68.55:8001/api/v2/applications/DaybrkLnch.Daybreak
```

The TV must be on, and port 8001 is the Tizen remote API. The first launch should show "Opening Daybreak" and then the live board.
