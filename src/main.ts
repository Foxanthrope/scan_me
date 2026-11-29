import { device } from "@shared/device";
import { loadValues, type SettingsValues } from "@shared/settings";
import { generateXpm2 } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";
import { byteCapacity, DISPLAY_MAX_VERSION, encodeQr, qrLayout, qrToXpm, utf8 } from "./qr";

/**
 * Scan Me turns the BUSY Bar's back display into a sign people scan with a phone camera: the guest Wi-Fi, links,
 * a contact card, one QR code at a time. The front display tells you which card the room is seeing.
 *
 * Wheel: change card. OK: hide or show the code. Start: pause or resume the automatic rotation. Back: quit.
 */

const APP = manifest.id;
const SETTINGS_POLL_MS = 30000; // settings changed in the web page or on the bar show up within 30 s
const MAX_CARDS = 6;
/** Characters of QR images kept in memory; beyond that a code is drawn again when shown (0.1-0.5 s on the bar). */
const CACHE_LIMIT = 24000;
/** The most bytes a code holds at the big size the app draws (version 5, low error correction). */
const MAX_QR_BYTES = byteCapacity(DISPLAY_MAX_VERSION, "L");

type Kind = "wifi" | "link" | "contact";

interface Card {
  kind: Kind;
  title: string; // shown big, front and back
  detail: string; // a short line under it on the back
  extra: string; // an optional second line on the back (the Wi-Fi password, when asked for)
  payload: string; // what the QR code holds; empty: a message only, no code
}

/** The QR code of a card, drawn once and kept: encoding a large code takes a moment on the bar. */
interface Art {
  xpm: string | null; // null: the text is too long for a code that fits the display
  px: number;
}

// --- Look -----------------------------------------------------------------------------------------
const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF80";
const FAINT = "#FFFFFF40";
const RED = "#FF453AFF";
const ACCENT: Record<Kind, string> = {
  wifi: "#3EC6FFFF",
  link: "#FF8A00FF",
  contact: "#4CD964FF",
};

const ICONS: Record<Kind, string[]> = {
  wifi: [
    "............",
    "...######...",
    ".##......##.",
    "#...####...#",
    "..##....##..",
    ".#...##...#.",
    "....#..#....",
    "............",
    ".....##.....",
    ".....##.....",
    "............",
    "............",
  ],
  link: [
    "....####....",
    "..##.##.##..",
    ".#..#..#..#.",
    ".#..#..#..#.",
    "############",
    "#...#..#...#",
    "#...#..#...#",
    "############",
    ".#..#..#..#.",
    ".#..#..#..#.",
    "..##.##.##..",
    "....####....",
  ],
  contact: [
    "....####....",
    "...######...",
    "...######...",
    "...######...",
    "....####....",
    "............",
    "..########..",
    ".##########.",
    "############",
    "############",
    "############",
    "............",
  ],
};

const iconCache: Partial<Record<Kind, string>> = {};
function iconXpm(kind: Kind): string {
  const cached = iconCache[kind];
  if (cached) return cached;
  const xpm = generateXpm2({ palette: { "#": ACCENT[kind].slice(0, 7), ".": "none" }, grid: ICONS[kind] });
  iconCache[kind] = xpm;
  return xpm;
}

// --- Cards from the settings ------------------------------------------------------------------------
function str(group: unknown, key: string): string {
  if (group === null || typeof group !== "object") return "";
  const v = (group as Record<string, unknown>)[key];
  return typeof v === "string" ? v.trim() : "";
}

function bool(group: unknown, key: string): boolean {
  if (group === null || typeof group !== "object") return false;
  return (group as Record<string, unknown>)[key] === true;
}

/** Escapes the characters that are special in a WIFI: payload. */
function escWifi(s: string): string {
  return s.replace(/([\\;,:"])/g, "\\$1");
}

/** Escapes the characters that end a MECARD field (a ":" inside a value, as in a web address, is left as it is). */
function escMecard(s: string): string {
  return s.replace(/([\\;,])/g, "\\$1");
}

/** Printable ASCII only: the BUSY Bar's fonts have no other letters, so accents are dropped (é -> e). */
function ascii(s: string, max: number): string {
  const from = "àáâäãåçèéêëìíîïñòóôöõùúûüýÿÀÁÂÄÃÅÇÈÉÊËÌÍÎÏÑÒÓÔÖÕÙÚÛÜÝłŁøØšŠžŽčČćĆńŃśŚźŹżŻ";
  const to = "aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUYlLoOsSzZcCcCnNsSzZzZ";
  let out = "";
  for (let i = 0; i < s.length && out.length < max; i++) {
    const ch = s.charAt(i);
    const k = from.indexOf(ch);
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) i++; // an emoji is two UTF-16 units: one "?", not two
    out += k >= 0 ? to.charAt(k) : c >= 32 && c < 127 ? ch : "?";
  }
  return out;
}

function domainOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").split("/")[0];
}

function buildCards(values: SettingsValues): Card[] {
  const cards: Card[] = [];

  const wifi = values.wifi;
  const ssid = str(wifi, "ssid");
  if (ssid) {
    const sec = str(wifi, "security") || "WPA";
    const pass = str(wifi, "password");
    const hidden = bool(wifi, "hidden") ? "H:true;" : "";
    const payload =
      sec === "nopass"
        ? `WIFI:T:nopass;S:${escWifi(ssid)};${hidden};`
        : `WIFI:T:${sec};S:${escWifi(ssid)};P:${escWifi(pass)};${hidden};`;
    const extra = bool(wifi, "show_password") && sec !== "nopass" && pass ? `Pass: ${pass}` : "";
    cards.push({ kind: "wifi", title: "WI-FI", detail: ssid, extra, payload });
  }

  for (const key of ["link1", "link2", "link3"]) {
    const group = values[key];
    const url = str(group, "url");
    if (url) {
      const full = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
      const label = str(group, "label") || domainOf(full);
      cards.push({ kind: "link", title: label.toUpperCase(), detail: domainOf(full), extra: "", payload: full });
    }
  }

  const contact = values.contact;
  const name = str(contact, "name");
  if (name) {
    // MECARD: compact, read by the iPhone and Android cameras. Fields go in by priority while the code still fits
    // the big 2 px size; what does not fit stays written on the display.
    const company = str(contact, "company");
    let payload = `MECARD:N:${escMecard(name)};`;
    const optional = [
      ["TEL", str(contact, "phone")],
      ["EMAIL", str(contact, "email")],
      ["URL", str(contact, "website")],
      ["NOTE", company],
    ];
    for (const [key, value] of optional) {
      if (!value) continue;
      const next = `${payload}${key}:${escMecard(value)};`;
      if (utf8(next).length + 1 > MAX_QR_BYTES) break; // keep the order: no website without the e-mail before it
      payload = next;
    }
    payload += ";";
    cards.push({ kind: "contact", title: "CONTACT", detail: name, extra: company, payload });
  }

  return cards.slice(0, MAX_CARDS);
}

function rotateSeconds(values: SettingsValues): number {
  const v = str(values.display, "rotate");
  const n = parseInt(v, 10);
  return n > 0 ? n : 0;
}

/** The address of every BUSY Bar on its USB-Ethernet link. */
const USB_ADDRESS = "10.0.4.20";

/**
 * Shown while nothing is set up, so the app is never empty. On Wi-Fi the code opens this BUSY Bar's own web page,
 * where the app's settings are; without Wi-Fi it tells how to reach that page over USB.
 */
function setupCard(ip: string): Card {
  return ip
    ? { kind: "link", title: "SET ME UP", detail: ip, extra: "Scan on the same Wi-Fi", payload: `http://${ip}/` }
    : { kind: "link", title: "SET ME UP", detail: "Plug me in by USB", extra: `then open ${USB_ADDRESS}`, payload: "" };
}

/** The BUSY Bar's address on Wi-Fi, or "" when it is not connected or did not answer. */
async function wifiAddress(): Promise<string> {
  try {
    const status = await device.WifiStatusGet();
    const ip = status && status.state === "connected" && status.ip_config ? status.ip_config.address || "" : "";
    return /^[0-9a-f.:]{3,45}$/i.test(ip) && ip !== "0.0.0.0" ? ip : "";
  } catch {
    return "";
  }
}

// --- State ------------------------------------------------------------------------------------------
interface View {
  cards: Card[];
  arts: (Art | undefined)[];
  index: number;
  hidden: boolean;
  demo: boolean;
  rotate: number; // seconds between cards, 0 = off
  paused: boolean;
}

function artFor(v: View, i: number): Art {
  const known = v.arts[i];
  if (known) return known;
  if (!v.cards[i].payload) return { xpm: null, px: 0 }; // a message card: nothing to encode
  const qr = encodeQr(v.cards[i].payload);
  let art: Art = { xpm: null, px: 0 };
  if (qr) {
    const { scale, quiet, px } = qrLayout(qr.size, 80);
    art = { xpm: qrToXpm(qr, scale, quiet), px };
  }
  let used = 0;
  for (const a of v.arts) if (a && a.xpm) used += a.xpm.length;
  if (used + (art.xpm ? art.xpm.length : 0) <= CACHE_LIMIT) v.arts[i] = art;
  return art;
}

// --- Drawing ----------------------------------------------------------------------------------------
let drawing = false;
let pending = false;
/** Ids of the back elements drawn last time: those the next screen does not use are cleared. */
let backShown: string[] = [];
/** Ids of the front dots drawn last time, so the extra ones go away when there are fewer cards. */
let dotsShown = 0;

function frontElements(v: View, card: Card, art: Art): object[] {
  const color = ACCENT[card.kind];
  let hint = "SCAN BACK >";
  let hintColor = color;
  if (v.demo) hint = card.payload ? "SCAN BACK >" : `USB ${USB_ADDRESS}`;
  else if (v.hidden) {
    hint = "HIDDEN - OK";
    hintColor = FAINT;
  } else if (!art.xpm && card.payload) {
    hint = "TOO LONG";
    hintColor = RED;
  } else if (v.rotate > 0 && v.cards.length > 1 && v.paused) {
    hint = "PAUSED";
    hintColor = DIM;
  }
  const els: object[] = [
    { id: "f_icon", type: "xpmbitmap", data: iconXpm(card.kind), x: 2, y: 2, align: "top_left" },
    {
      id: "f_title",
      type: "text",
      text: ascii(card.title, 24),
      font: "small",
      color: v.hidden ? DIM : WHITE,
      x: 17,
      y: 0,
      align: "top_left",
      width: 48,
      scroll_rate: 600,
      scroll_start_delay: 1500,
      scroll_repeat_delay: 2000,
    },
    { id: "f_hint", type: "text", text: hint, font: "tiny", color: hintColor, x: 17, y: 10, align: "top_left" },
  ];
  // One dot per card on the right edge, the current one lit.
  const n = v.cards.length > 1 ? v.cards.length : 0;
  const top = Math.floor((16 - (n * 3 - 1)) / 2);
  for (let i = 0; i < n; i++) {
    els.push({
      id: `f_dot${i}`,
      type: "rectangle",
      x: 69,
      y: top + i * 3,
      width: 2,
      height: 2,
      fill: "solid",
      fill_colors: [i === v.index ? color : FAINT],
      border_width: 0,
      align: "top_left",
    });
  }
  return els;
}

function backElements(v: View, card: Card, art: Art): object[] {
  const els: object[] = [];
  const panelX = 84; // text column, right of the 80x80 code area; the last 12 px belong to the status bar
  const width = 148 - panelX;
  const text = (id: string, t: string, font: string, color: string, y: number) =>
    els.push({ id, type: "text", text: t || " ", font, color, x: panelX, y, align: "top_left", width, scroll_rate: 600, scroll_start_delay: 1500 });

  if (!v.hidden && card.payload === "") {
    // A message card (nothing set up, no Wi-Fi): no code area, the lines centred on the whole display.
    const line = (id: string, t: string, font: string, color: string, y: number) =>
      els.push({ id, type: "text", text: t || " ", font, color, x: 74, y, align: "center" });
    line("b_m_title", ascii(card.title, 24), "bold", WHITE, 14);
    line("b_m_detail", ascii(card.detail, 30), "small", DIM, 34);
    line("b_m_extra", ascii(card.extra, 30), "small", DIM, 46);
  } else if (v.hidden) {
    els.push({ id: "b_frame", type: "rectangle", x: 3, y: 3, width: 74, height: 74, fill: "none", border_width: 1, border_color: FAINT, align: "top_left" });
    text("b_title", "PRIVATE", "bold", WHITE, 16);
    text("b_detail", "Code hidden", "small", DIM, 32);
    text("b_extra", "", "small", DIM, 44);
    text("b_hint", "", "tiny", FAINT, 58);
  } else {
    if (art.xpm) {
      const at = Math.floor((80 - art.px) / 2);
      els.push({ id: "b_qr", type: "xpmbitmap", data: art.xpm, x: at, y: at, align: "top_left" });
    } else {
      els.push({ id: "b_frame", type: "rectangle", x: 3, y: 3, width: 74, height: 74, fill: "none", border_width: 1, border_color: DIM, align: "top_left" });
    }
    text("b_title", ascii(card.title, 24), "bold", WHITE, 16);
    // Too long to scan: the name stays readable and the line below says how much to cut. A card with no payload is
    // a message: its lines are shown as they are.
    const tooLong = !art.xpm && card.payload !== "";
    text("b_detail", tooLong ? `${ascii(card.detail, 40)} - too long` : ascii(card.detail, 64), "small", DIM, 32);
    text("b_extra", tooLong ? `Remove ${utf8(card.payload).length - MAX_QR_BYTES} chars` : ascii(card.extra, 80), "small", DIM, 44);
    text("b_hint", art.xpm ? "SCAN ME" : "", "tiny", FAINT, 58);
  }
  text("b_count", v.cards.length > 1 ? `${v.index + 1}/${v.cards.length}` : "", "tiny", FAINT, 68);
  for (const e of els) (e as { display?: string }).display = "back";
  return els;
}

async function draw(v: View): Promise<void> {
  if (drawing) {
    pending = true; // keep one request in flight; the latest state is drawn next
    return;
  }
  drawing = true;
  try {
    do {
      pending = false;
      const card = v.cards[v.index];
      const art = artFor(v, v.index);
      const back = backElements(v, card, art);
      const elements = [...frontElements(v, card, art), ...back];
      const ids = back.map((e) => (e as { id: string }).id);
      const gone = backShown.filter((id) => ids.indexOf(id) < 0); // e.g. the code area when a message comes up
      const dots = v.cards.length > 1 ? v.cards.length : 0;
      for (let i = dots; i < dotsShown; i++) gone.push(`f_dot${i}`);
      if (gone.length > 0) await device.DisplayClear({ application_name: APP, element_ids: gone } as never);
      await device.DisplayDraw({ application_name: APP, priority: 50, elements } as never);
      backShown = ids;
      dotsShown = dots;
    } while (pending);
  } finally {
    drawing = false;
  }
}

// --- App --------------------------------------------------------------------------------------------
function main(): void {
  const report = (err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

  let setupIp = "";
  const view: View = { cards: [setupCard("")], arts: [], index: 0, hidden: false, demo: true, rotate: 0, paused: false };
  let stopped = false;
  let lastValues = "";
  let rotateTimer: ReturnType<typeof setInterval> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let prepTimer: ReturnType<typeof setTimeout> | null = null;
  let tried: boolean[] = [];

  const redraw = () => {
    if (!stopped) void draw(view).catch(report);
  };

  /** Runs the rotation only while it is wanted: several cards, code shown, not paused. */
  const syncRotation = () => {
    const want = !stopped && view.rotate > 0 && view.cards.length > 1 && !view.hidden && !view.paused;
    if (want && rotateTimer === null) {
      rotateTimer = setInterval(() => {
        view.index = (view.index + 1) % view.cards.length;
        redraw();
      }, view.rotate * 1000);
    } else if (!want && rotateTimer !== null) {
      clearInterval(rotateTimer);
      rotateTimer = null;
    }
  };

  const restartRotation = () => {
    if (rotateTimer !== null) {
      clearInterval(rotateTimer);
      rotateTimer = null;
    }
    syncRotation();
  };

  /** Encodes the other cards' codes one by one in the background, so the wheel answers at once. */
  const prepareNext = () => {
    prepTimer = null;
    if (stopped) return;
    for (let i = 0; i < view.cards.length; i++) {
      if (!view.arts[i] && !tried[i]) {
        tried[i] = true; // once per card: a code that does not fit the cache is drawn when shown
        prepTimer = setTimeout(() => {
          prepTimer = null;
          if (stopped) return;
          artFor(view, i);
          prepareNext();
        }, 100);
        return;
      }
    }
  };

  const apply = (values: SettingsValues | null) => {
    if (stopped) return;
    const v = values ?? {};
    const key = JSON.stringify(v);
    if (key === lastValues) return; // nothing changed since the last look
    lastValues = key;
    const cards = buildCards(v);
    view.demo = cards.length === 0;
    view.cards = view.demo ? [setupCard(setupIp)] : cards;
    view.arts = [];
    tried = [];
    view.index = Math.min(view.index, view.cards.length - 1);
    view.rotate = rotateSeconds(v);
    restartRotation();
    redraw();
    if (prepTimer !== null) clearTimeout(prepTimer);
    prepTimer = setTimeout(prepareNext, 300); // after the first card is on screen
  };

  /** While nothing is set up, looks up the bar's Wi-Fi address and updates the setup card when it changes. */
  const checkAddress = () => {
    if (stopped || !view.demo) return;
    void wifiAddress().then((ip) => {
      if (stopped || !view.demo || ip === setupIp) return;
      setupIp = ip;
      view.cards = [setupCard(ip)];
      view.arts = [];
      tried = [];
      view.index = 0;
      redraw();
    });
  };

  void loadValues()
    .then((values) => {
      apply(values);
      checkAddress();
    })
    .catch(report);
  pollTimer = setInterval(() => {
    void loadValues()
      .then((values) => {
        if (values) apply(values); // a missed answer keeps what is on screen
        checkAddress();
      })
      .catch(report);
  }, SETTINGS_POLL_MS);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "back" && event.action === "short") {
      stopped = true;
      if (rotateTimer !== null) clearInterval(rotateTimer);
      if (pollTimer !== null) clearInterval(pollTimer);
      if (prepTimer !== null) clearTimeout(prepTimer);
      rotateTimer = pollTimer = prepTimer = null;
      void device.DisplayClear({ application_name: APP } as never).catch(report);
      setTimeout(unbind, 0);
      return;
    }
    if (event.key === "encoder" && view.cards.length > 1) {
      const n = view.cards.length;
      view.index = (((view.index + event.delta) % n) + n) % n; // any delta, even a fast backward spin
      restartRotation(); // a card picked by hand stays up a full period
      redraw();
      return;
    }
    if (event.key === "ok" && event.action === "short") {
      view.hidden = !view.hidden;
      syncRotation();
      redraw();
      return;
    }
    if (event.key === "start" && event.action === "short" && view.rotate > 0 && view.cards.length > 1) {
      view.paused = !view.paused;
      syncRotation();
      redraw();
    }
  });
}

main();
