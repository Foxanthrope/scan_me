# Scan Me

**Turn the back of your BUSY Bar into a sign people can scan.**
Your guest Wi-Fi, your links and your contact card, each as a QR code on the back display. Anyone in the room points a phone camera at it and is connected, on your booking page, or has your number saved. Nothing to install for them, no internet needed for the bar.

![Scan Me on a BUSY Bar: the front display shows the Wi-Fi card, the back display shows its QR code](docs/hero.png)

[BUSY Apps catalog](https://apps.busy.app/) · Category: Utilities · License: MIT

---

## Why

- *"What's the Wi-Fi password?"* Guests scan and join. Nobody spells out a password.
- *"Can I get your contact?"* A visitor scans your card instead of typing your number.
- *"How do I book a call?"* Your calendar, portfolio, menu or payment link is one scan away.

At home, at the office, at a front desk, at a meetup table, at a café counter or in a rental: the back display faces the room, so the room can use it.

## Screenshots

| Card | Front display (for you) | Back display (for the room) |
| --- | --- | --- |
| Guest Wi-Fi | ![Front: Wi-Fi card](docs/front-wifi.png) | ![Back: Wi-Fi QR code with network name and password](docs/back-wifi.png) |
| Link | ![Front: Portfolio card](docs/front-portfolio.png) | ![Back: link QR code](docs/back-portfolio.png) |
| Link | ![Front: Book a call card](docs/front-book-a-call.png) | ![Back: booking link QR code](docs/back-book-a-call.png) |
| Contact | ![Front: Contact card](docs/front-contact.png) | ![Back: contact card QR code](docs/back-contact.png) |

*The screenshots use demo data.*

## How to use

| Control | What it does |
| --- | --- |
| **Wheel** | Show the next or the previous card |
| **OK** | Hide or show the code. Hidden, the back reads *PRIVATE*, handy when someone you don't know walks by |
| **Start** | Pause or resume the automatic rotation, when it is on |
| **Back** | Quit |

The front display tells you which card the room is seeing: an icon, its name, and one dot per card. The back shows the code with its title and details.

## Setup

Open the app's settings on the BUSY Bar or in its web page. Fill in only what you want to share and leave the rest empty: an empty card is not shown.

- **Guest Wi-Fi**: network name, password and security type. Optionally mark a hidden network, and write the password on the display too, for laptops that cannot scan.
- **Links 1 to 3**: a label and an address, such as *Book a call*, *Portfolio* or *Menu*. Up to 100 characters.
- **Contact card**: name, phone, e-mail, website and company, saved straight to the phone's contacts.
- **Display**: change card automatically every 10 seconds, 30 seconds or minute, or stay on the card you pick.

Changes show up within 30 seconds, without restarting the app.

## Made to scan

- **Codes sized for a phone camera.** Each code is drawn with modules of 2 or 3 pixels, the size that read reliably in camera tests (blur, angle, glare), with the strongest error correction that still fits the display.
- **Contact fields in priority order.** Name, phone, e-mail, website, then company go into the code while it stays big enough to scan; anything that does not fit is still written on the display.
- **Works offline.** The codes are made on the bar itself by a QR encoder written for it: nothing is sent anywhere.

## Privacy

Scan Me only shows what you type in its settings, and only on your bar. Use a **guest network** for the Wi-Fi card, and press **OK** to hide the code whenever you like. The app makes no network requests.

## Tips

- Shorter texts make bigger, easier codes.
- A phone reads the code best from 15 to 30 cm away, held straight.
- A text over 106 characters cannot become a code big enough to scan; the display says so and tells you how much to cut.

## Build from source

The easiest way is the **BUSY Bar Emulator**: choose *Open existing*, pick this folder, then press **Run**.

With the command line (Node.js 24):

```bash
npm install
npm run typecheck    # check the code
npm run build        # build the app
npm run app:install  # install it on a BUSY Bar connected by USB
```

Project layout:

```text
src/main.ts            the app: cards, display, controls, settings
src/qr.ts              the QR code encoder (byte mode, versions 1 to 10)
src/appmeta/           manifest, settings form and icons
```

## License

[MIT](LICENSE)
