// Everything you see: connects to the server, draws each screen, moves cards.
// It never decides a rule. It sends what you press and shows what comes back.
import { GAME_NAME, SHOUT } from "./name.js";
import { COLORS, cardName, drawCard, glowColor } from "./cards.js";
import { play as sound, setMuted } from "./sound.js";

const $ = (id) => document.getElementById(id);
const app = $("app"), fly = $("fly"), sheet = $("sheet"), askBox = $("ask");
const TEAMS = "ABCDE";
const calm = matchMedia("(prefers-reduced-motion: reduce)");
document.title = GAME_NAME;

// ------------------------------------------------------------ saved choices
const load = (area, key, fallback) => { try { return JSON.parse(window[area].getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (area, key, value) => { try { value === null ? window[area].removeItem(key) : window[area].setItem(key, JSON.stringify(value)); } catch { /* private window */ } };

const look = { mode: "bright", cards: "split", muted: false, ...load("localStorage", "look", {}) };
const me = { name: "", style: "comic", ...load("localStorage", "me", {}) };
let seat = load("sessionStorage", "seat", null); // sessionStorage: a refresh keeps your place
let typedCode = (new URLSearchParams(location.search).get("room") ?? "").toUpperCase().slice(0, 5);

function applyLook() {
  document.documentElement.dataset.mode = look.mode;
  document.querySelector('meta[name="theme-color"]').content = look.mode === "dark" ? "#0C0C0E" : "#ECECEF";
  setMuted(look.muted);
  save("localStorage", "look", look);
}
function changeLook(change) {
  Object.assign(look, change);
  applyLook();
  drawn = {};
  screen = ""; // draw everything again in the new look
  render();
  if (sheet.open) drawSheet();
}

// -------------------------------------------------------------- connection
let socket, online = false, state = null, gotAt = 0, notice = "";

function connect() {
  socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`);
  socket.onopen = () => { online = true; if (seat) send({ type: "rejoin", ...seat }); render(); };
  socket.onclose = () => { online = false; render(); setTimeout(connect, 1500); };
  socket.onmessage = (event) => receive(JSON.parse(event.data));
}
function send(message) {
  if (online) socket.send(JSON.stringify(message));
  else toast("No connection. Trying again...");
}
function receive(message) {
  if (message.type === "joined") {
    seat = { code: message.code, token: message.token };
    notice = "";
    save("sessionStorage", "seat", seat);
    save("localStorage", "seat", seat);
    if (location.search) history.replaceState(null, "", location.pathname);
  } else if (message.type === "left") {
    if (!message.message.includes("somewhere else") && load("localStorage", "seat", null)?.token === seat?.token) save("localStorage", "seat", null);
    save("sessionStorage", "seat", null);
    seat = state = null;
    notice = message.message;
    sheet.close();
    askBox.close();
    render();
  } else if (message.type === "error") {
    toast(message.message);
  } else if (message.type === "state") {
    const before = state;
    state = message;
    gotAt = performance.now();
    render(before);
  }
}

// ----------------------------------------------------------- small helpers
/** Makes an element. Text is always plain text, so names can't contain code. */
function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === "style" || key.includes("-")) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...kids.flat(3).filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
}
const button = (words, onclick, props = {}) => h("button", { type: "button", className: "btn", textContent: words, onclick, ...props });
const svg = (code) => { const box = h("span", { style: "display:contents" }); box.innerHTML = code; return box.firstChild; };
const ICONS = {
  menu: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" aria-hidden="true"><path d="M5 7h18M5 14h18M5 21h18"/></svg>',
  sound: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11v6h5l6 5V6l-6 5z" fill="currentColor"/><path d="M20 10c2 2 2 6 0 8M23 6c4 4 4 12 0 16"/></svg>',
  mute: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11v6h5l6 5V6l-6 5z" fill="currentColor"/><path d="M20 11l6 6M26 11l-6 6"/></svg>',
};
const iconButton = (icon, label, onclick) => h("button", { type: "button", className: "icon", "aria-label": label, onclick }, svg(ICONS[icon]));
const soundButton = () => iconButton(look.muted ? "mute" : "sound", look.muted ? "Turn sound on" : "Turn sound off", () => changeLook({ muted: !look.muted }));

let toastTimer;
function toast(words) {
  $("toast").textContent = words;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 3200);
}

/** A yes/no question on top of everything. */
function ask(title, words, yes, then) {
  askBox.replaceChildren(h("h2", { textContent: title }), h("p", { textContent: words }),
    h("div", { className: "row" }, button(yes, () => { askBox.close(); then(); }, { className: "btn main" }), button("Cancel", () => askBox.close())));
  askBox.showModal();
}

/** A player's name in the style they picked. */
function plate(name, style, { count, team, turn, away, size } = {}) {
  const long = Math.min(1, 9 / Math.max(name.length, 1)); // long names get a little smaller, then "..."
  return h("div", { className: `plate ${style ?? "comic"}${turn ? " turn" : ""}${away ? " away" : ""}`, style: size ? `--size:${size}` : null },
    h("div", { className: "body" },
      team !== undefined && team !== null && h("span", { className: "team", textContent: TEAMS[team] }),
      h("span", { className: "name", textContent: name, title: name, style: long < 1 ? `font-size:${({ comic: 2.05, pixel: 1.05, racer: 1.32 })[style ?? "comic"] * Math.max(long, 0.72)}em` : null }),
      count !== undefined && h("span", { className: "count", textContent: count, "aria-label": `${count} card${count === 1 ? "" : "s"}` })),
    turn && h("div", { className: "bar" }, h("i")));
}

const choices = (options, value, change, extra = {}) => h("div", { className: "choices", role: "group" },
  options.map(([v, words]) => h("button", { type: "button", className: "choice", textContent: words, "aria-pressed": String(v === value), onclick: () => change(v), ...extra })));

const stylePicker = (name, change) => h("div", { className: "choices", role: "group", "aria-label": "Name style" },
  ["comic", "pixel", "racer"].map((style) => h("button", { type: "button", className: "choice style", "aria-pressed": String(me.style === style), "aria-label": `${style} name style`, onclick: () => { me.style = style; save("localStorage", "me", me); change(); } }, plate((name || "Name").slice(0, 8), style))));

// ----------------------------------------------------------------- screens
let screen = "", drawn = {};

function render(before) {
  $("offline").hidden = online || !state;
  const next = state ? state.screen : online ? "home" : "connecting";
  const fresh = next !== screen;
  if (fresh) {
    screen = next;
    drawn = {};
    fly.replaceChildren();
    if (next !== "game") { document.documentElement.style.fontSize = ""; hand.clear(); }
    window.scrollTo(0, 0);
  }
  if (next === "connecting") app.replaceChildren(h("p", { className: "results", textContent: "Connecting..." }));
  else if (next === "home") { if (fresh) home(); }
  else if (next === "lobby") lobby();
  else if (next === "results") { if (fresh) results(before); }
  else game(fresh, before);
  if (sheet.open && state) drawSheet();
}

const logo = () => {
  const box = h("h1", { className: "logo", "aria-label": GAME_NAME });
  [...GAME_NAME].forEach((letter, i) => box.append(drawCard({ kind: "letter", value: letter.replace(/[^\w!?]/g, ""), color: COLORS[i % 4] }, look.cards)));
  return box;
};

function home() {
  const join = () => { typedCode = code.value; send({ type: "join", name: name.value, code: code.value, style: me.style }); };
  const styles = h("div");
  const drawStyles = () => styles.replaceChildren(stylePicker(name.value.trim(), drawStyles));
  const name = h("input", { type: "text", id: "name", maxLength: 16, value: me.name, placeholder: "What should we call you?", autocomplete: "off",
    oninput: () => { me.name = name.value; save("localStorage", "me", me); drawStyles(); } });
  const code = h("input", { type: "text", id: "code", maxLength: 5, value: typedCode, placeholder: "Room code", "aria-label": "Room code", autocomplete: "off", autocapitalize: "characters",
    onkeydown: (e) => { if (e.key === "Enter") join(); } });
  drawStyles();
  const old = load("localStorage", "seat", null);
  app.replaceChildren(h("main", { className: "page" },
    h("div", { className: "topbar" }, soundButton(), iconButton("menu", "Look and settings", openSheet)),
    logo(),
    h("div", { className: "menu" },
      notice && h("p", { className: "notice", textContent: notice }),
      old && button(`Go back to room ${old.code}`, () => { seat = old; send({ type: "rejoin", ...old }); }, { id: "back" }),
      h("div", { className: "field" }, h("label", { htmlFor: "name", textContent: "Your name" }), name),
      h("div", { className: "field" }, h("span", { className: "label", textContent: "Name style (everyone sees it)" }), styles),
      typedCode ? null : h("div", { className: "starts" },
        button("Create a room", () => send({ type: "create", name: name.value, style: me.style }), { className: "btn main", id: "create" }),
        button("Play against the bot", () => send({ type: "createBot", name: name.value, style: me.style, level: load("localStorage", "level", "normal") }), { id: "playbot" })),
      typedCode ? null : h("div", { className: "or", textContent: "or join a friend" }),
      h("div", { className: "join" }, code, button("Join", join, { id: "join", className: typedCode ? "btn main" : "btn" })),
      typedCode && button("Create my own room instead", () => { typedCode = ""; home(); }))));
}

// ---- the room, before a game
const RULES = [
  ["startingCards", "Starting cards", [[7, "7"], [8, "8"], [9, "9"], [10, "10"]]],
  ["stacking", "Stacking", [["off", "Off"], ["two", "+2 only"], ["all", "All: +2, +4, +6"]]],
  ["drawRule", "When you can't play", [["one", "Draw 1"], ["untilPlayable", "Draw until you can"]]],
  ["wildDraw", "+4 and +6", [["strict", "Only with no matching colour"], ["anytime", "Anytime"]]],
  ["timer", "Timer", [["default", "Default"], ["infinite", "Infinite"]]],
  ["gameEnds", "Game ends", [["first", "At the first winner"], ["podium", "Play on for 2nd and 3rd"]]],
  ["whoStarts", "Who starts", [["random", "Random"], ["lastWinner", "Last winner"]]],
];
const SPECIALS = [["ban2", "Ban Twice"], ["swap", "Swap Hands"], ["shuffle", "Shuffle Hands"], ["wild6", "Wild +6"]];
const teamCount = () => (state.settings.teamSize ? Math.floor(state.members.filter((m) => m.back && m.online).length / state.settings.teamSize) : 0);

function ruleList() {
  const s = state.settings;
  const rows = [state.botLevel ? ["Bot", state.botLevel[0].toUpperCase() + state.botLevel.slice(1)] : ["Max players", state.limit], ...RULES.map(([key, words, options]) => [words, options.find(([v]) => v === s[key])[1]]),
    ["Special cards", SPECIALS.filter(([key]) => s.specials[key]).map(([, words]) => words).join(", ") || "None"],
    !state.botLevel && ["Teams", s.teamSize ? `Teams of ${s.teamSize}${s.teammatesSeeCards ? ", teammates see cards" : ""}` : "Off"]].filter(Boolean);
  return h("dl", { className: "rulelist" }, rows.map(([a, b]) => [h("dt", { textContent: a }), h("dd", { textContent: b })]));
}

function lobby() {
  const admin = state.admin === state.you, s = state.settings, bot = state.botLevel, teams = bot ? 0 : teamCount();
  const set = (settings) => send({ type: "settings", settings });
  const rule = (words, body) => h("div", {}, h("span", { className: "label", textContent: words }), body);
  const sizes = [[null, "Off"], ...[...new Set([...state.teamSizes, ...(s.teamSize ? [s.teamSize] : [])])].sort().map((n) => [n, `Teams of ${n}`])];
  const scroll = window.scrollY, focus = document.activeElement?.dataset?.key;

  const people = h("section", { className: "panel" }, h("h2", { textContent: bot ? "Players" : `Players (${state.members.length} of ${state.limit})` }),
    h("div", { className: "people" }, state.members.map((m) => h("div", { className: "person" },
      h("div", { className: "who" }, plate(m.name, m.style, { team: teams && m.team !== null && m.team < teams ? m.team : null, away: !m.online })),
      h("small", { textContent: [m.id === state.you && "You", !bot && m.id === state.admin && "Admin", m.bot && "Computer", !m.back && "Looking at results", !m.online && "Offline"].filter(Boolean).join(", ") }),
      admin && !m.bot && m.id !== state.you && button("Manage", () => manage(m), { className: "btn small" })))),
    teams > 0 && h("div", { style: "margin-top:2.4rem" }, h("span", { className: "label", textContent: "Pick your team" }),
      h("div", { className: "row", style: "margin-top:.7rem" }, choices(Array.from({ length: teams }, (_, t) => [t, `Team ${TEAMS[t]}`]), state.members.find((m) => m.id === state.you)?.team, (team) => send({ type: "team", team })),
        admin && button("Mix teams randomly", () => send({ type: "randomTeams" }), { className: "btn small" }))));

  const rules = h("section", { className: "panel" }, h("h2", { textContent: admin ? "Rules" : "Rules (the admin picks these)" }), !admin ? ruleList() : h("div", { className: "rules" },
    bot && rule("How good is the bot?", choices([["easy", "Easy"], ["normal", "Normal"], ["hard", "Hard"]], bot, (level) => { save("localStorage", "level", level); send({ type: "botLevel", level }); })),
    !bot && rule("Max players", choices([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)]), state.maxPlayers, (value) => send({ type: "maxPlayers", value }))),
    RULES.map(([key, words, options]) => rule(words, choices(options, s[key], (value) => set({ [key]: value })))),
    rule("Special cards", h("div", { className: "choices" }, SPECIALS.map(([key, words]) => h("button", { type: "button", className: "choice", textContent: words, "aria-pressed": String(s.specials[key]), onclick: () => set({ specials: { [key]: !s.specials[key] } }) })))),
    !bot && rule("Team Mode (needs 4, 6, 8, 9 or 10 players)", choices(sizes, s.teamSize, (teamSize) => set({ teamSize }))),
    !bot && s.teamSize && rule("Teammates see each other's cards", choices([[false, "No"], [true, "Yes"]], s.teammatesSeeCards, (teammatesSeeCards) => set({ teammatesSeeCards })))));

  app.replaceChildren(h("main", { className: "page" },
    h("div", { className: "topbar" }, soundButton(), iconButton("menu", "Menu", openSheet)),
    h("div", { className: "roomhead" }, bot ? h("h1", { className: "versus", textContent: "You against the bot" }) : [h("div", {}, h("span", { className: "label", textContent: state.locked ? "Room code (locked)" : "Room code" }), h("div", { className: "code", id: "roomcode", textContent: state.code })),
      h("div", { className: "row" }, button("Copy invite link", invite), admin && button(state.locked ? "Unlock room" : "Lock room", () => send({ type: "lock", locked: !state.locked })))]),
    h("div", { className: "columns" }, people, rules),
    h("div", { className: "startbar" }, admin && button("Start game", () => send({ type: "start" }), { className: "btn main", id: "start", disabled: !!state.startProblem }),
      button("Exit", () => send({ type: "exit" }), { id: "exit" }),
      h("span", { className: "muted", textContent: state.startProblem ?? (admin ? "" : "Waiting for the admin to start") }))));
  // Keep your place on the page, and the keyboard on the same button.
  [...app.querySelectorAll("button")].forEach((b, i) => (b.dataset.key = i));
  if (focus) app.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  window.scrollTo(0, scroll);
}

async function invite() {
  // "localhost" only works on this computer, so share just the code there.
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const words = local ? state.code : `${location.origin}/?room=${state.code}`;
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(words);
    else { // plain http on Wi-Fi: the old way
      const box = h("textarea", { value: words });
      document.body.append(box); box.select(); document.execCommand("copy"); box.remove();
    }
    toast(local ? "Room code copied" : "Invite link copied");
  } catch { toast(`Share this: ${words}`); }
}

function manage(m) {
  askBox.replaceChildren(h("h2", { textContent: m.name }), h("p", { textContent: "What do you want to do?" }), h("div", { className: "row" },
    button("Make admin", () => { askBox.close(); send({ type: "makeAdmin", target: m.id }); }),
    button("Remove", () => { askBox.close(); send({ type: "kick", target: m.id }); }, { className: "btn danger" }), button("Cancel", () => askBox.close())));
  askBox.showModal();
}

// ---- after a game
function results() {
  const { result, names, teams, styles } = state.results, won = result.winners.includes(state.you);
  const why = { finished: "", timeUp: "Time ran out, so the fewest cards won.", stuck: "Nobody could play or draw, so the fewest cards won.", playersLeft: "Everyone else left." }[result.reason];
  const title = result.winningTeams.length === 1 ? `Team ${TEAMS[result.winningTeams[0]]} wins!` : result.winners.length > 1 ? "It's a tie!" : won ? "You win!" : "Winner";
  const place = (i) => ["1st", "2nd", "3rd"][i] ?? `${i + 1}th`;
  app.replaceChildren(h("main", { className: "results" }, h("h1", { id: "winner", textContent: title }),
    h("div", { className: "champs" }, result.winners.map((id) => plate(names[id], styles[id], { turn: true }))),
    why && h("p", { className: "muted", textContent: why }),
    result.places.length > 1 && h("ol", { className: "places" }, result.places.map((ids, i) => h("li", {}, h("b", { textContent: place(i) }), h("span", { textContent: (teams[ids[0]] !== null ? `Team ${TEAMS[teams[ids[0]]]}: ` : "") + ids.map((id) => names[id]).join(", ") })))),
    h("div", { className: "row" }, button("Play again", () => { send({ type: "playAgain" }); if (state?.botLevel) send({ type: "start" }); }, { className: "btn main", id: "again" }), state.botLevel && button("Change rules", () => send({ type: "playAgain" })), button("Exit", () => send({ type: "exit" }), { id: "exit" }))));
  app.querySelectorAll(".bar").forEach((bar) => bar.remove());
  sound(won ? "win" : "lose");
  confetti();
}

function confetti() {
  if (calm.matches) return;
  for (let i = 0; i < 70; i++) {
    const bit = h("div", { className: "bit", style: `background:${glowColor(COLORS[i % 4], look.cards)}` });
    fly.append(bit);
    const x = Math.random() * innerWidth, turn = Math.random() * 720 - 360;
    bit.animate([{ transform: `translate(${x}px, -30px)` }, { transform: `translate(${x + Math.random() * 160 - 80}px, ${innerHeight + 30}px) rotate(${turn}deg)` }],
      { duration: 1800 + Math.random() * 1800, delay: Math.random() * 700, easing: "cubic-bezier(.3,.3,.7,1)", fill: "both" }).onfinish = () => bit.remove();
  }
}

// -------------------------------------------------------------- game table
const hand = new Map(); // card id -> its button
let place = null; // where everything goes on this screen size
let flights = 0;
let matesOpen = false; // phones: teammates' cards open with a button

/** Works out the size of everything. The board is drawn in rem, 1rem = 10 design pixels. */
function measure() {
  const w = innerWidth, height = innerHeight, tall = w / height < 0.85;
  const scale = tall ? Math.min(w / 390, height / 640, 1.7) : Math.min(w / 1280, height / 720, 1.9);
  document.documentElement.style.fontSize = `${scale * 10}px`;
  if (!tall) return { tall, W: 128, H: 72, felt: [64, 30, 48, 23.6], deck: [49, 28.4, 10], pile: [76.8, 28.4, 12.4], orbit: 10.4, status: 43, me: [4.2, 58.6], uno: [109, 58, 15.4, 10.4], hand: [23.5, 81, 70.2] };
  const H = Math.min(height / scale / 10, 92);
  const top = 11, bottom = H - 31.5, middle = (top + bottom) / 2, space = bottom - top;
  const k = Math.min(1.15, (space - 1) / 29); // shrink the piles on short phones
  return { tall, W: 39, H, felt: [19.5, middle - 0.5, 15.2, space / 2 + 1.5], deck: [19.5, middle - 9.3 * k, 6.2 * k], pile: [19.5, middle + 6.8 * k, 8.8 * k], orbit: 6.3 * k,
    status: H - 31.3, me: [2, H - 25.8], uno: [25.2, H - 26.6, 12, 6.4], hand: [1.2, 36.6, H - 1.4], top, bottom };
}

/** Seats around the table, clockwise from your left. */
function seatSpots(count) {
  if (!place.tall) {
    const [cx, cy, rx, ry] = place.felt;
    const spread = count === 1 ? [270] : count === 2 ? [212, 328] : Array.from({ length: count }, (_, i) => 158 + (224 / (count - 1)) * i);
    return spread.map((a) => [cx + rx * Math.cos((a * Math.PI) / 180), Math.max(5.8, cy + ry * Math.sin((a * Math.PI) / 180))]);
  }
  const { top, bottom } = place, side = (i) => bottom - 3.5 - i * ((bottom - top - 10) / 2);
  const spots = [[5.6, side(0)], [5.6, side(1)], [5.6, side(2)], [7, top - 0.6], [19.5, top - 2.6], [32, top - 0.6], [33.4, side(2)], [33.4, side(1)], [33.4, side(0)]];
  const use = { 1: [4], 2: [3, 5], 3: [1, 4, 7], 4: [1, 3, 5, 7], 5: [1, 3, 4, 5, 7], 6: [0, 2, 3, 5, 6, 8], 7: [0, 2, 3, 4, 5, 6, 8], 8: [0, 1, 2, 3, 5, 6, 7, 8], 9: [0, 1, 2, 3, 4, 5, 6, 7, 8] }[count] ?? [];
  return use.map((i) => spots[i]);
}

/** Only redraws a part of the board when something in it changed. */
function part(id, key, build) {
  key = JSON.stringify(key);
  if (drawn[id] === key) return;
  drawn[id] = key;
  const node = $(id);
  node.replaceChildren(...[build(node)].flat(3).filter(Boolean));
}
const at = (node, x, y, w, height) => { node.style.left = `${x}rem`; node.style.top = `${y}rem`; if (w) node.style.width = `${w}rem`; if (height) node.style.height = `${height}rem`; };

const ORBIT = '<svg viewBox="-100 -100 200 200" aria-hidden="true"><path d="M-64 -76 A100 100 0 0 1 64 -76 M38 -84 L64 -76 L62 -103" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function buildBoard() {
  place = measure();
  const { felt, deck, pile, orbit, status, me: mine, uno } = place;
  hand.clear();
  flights = 0;
  const board = h("div", { id: "board", style: `width:${place.W}rem;height:${place.H}rem` },
    h("div", { id: "felt" }), h("div", { id: "clock" }), h("div", { id: "buttons" }, place.tall && button("Team", () => { matesOpen = !matesOpen; render(state); }, { id: "teambutton", className: "btn small" }), !place.tall && soundButton(), iconButton("menu", "Menu", openSheet)),
    h("div", { id: "seats", style: "left:0;top:0" }), h("div", { id: "pile" }),
    h("div", { id: "orbit" }, svg(ORBIT)), h("button", { type: "button", id: "deck", onclick: () => send({ type: "draw" }) }),
    h("div", { id: "status", role: "status" }), h("div", { id: "mates" }), h("div", { id: "me" }), h("div", { id: "hand", style: "left:0;top:0" }), h("button", { type: "button", id: "uno", onclick: () => send({ type: "uno" }) }),
    h("div", { id: "extra" }), h("div", { id: "picker", hidden: true }), h("div", { id: "paused", hidden: true }));
  app.replaceChildren(h("main", { id: "game", className: place.tall ? "tall" : "" }, board));
  at($("felt"), felt[0], felt[1], felt[2] * 2, felt[3] * 2);
  at($("deck"), ...deck); at($("pile"), pile[0], pile[1], pile[2], pile[2] * 1.44); at($("orbit"), deck[0], deck[1], orbit * 2, orbit * 2);
  $("status").style.top = `${status}rem`; at($("me"), ...mine); at($("uno"), ...uno);
  $("uno").style.fontSize = `${uno[3] * (place.tall ? 0.48 : 0.4)}rem`; $("uno").style.borderRadius = `${uno[3] * 0.28}rem`;
  $("picker").style.top = `${felt[1]}rem`;
  at($("mates"), place.tall ? 1.4 : 3, place.tall ? 6.2 : 9.4);
}

const nameOf = (id) => state.game.players.find((p) => p.id === id)?.name ?? "Someone";

function game(fresh, before) {
  const g = state.game, mine = g.currentPlayer === state.you, self = g.players.find((p) => p.id === state.you), playing = self?.status === "playing";
  if (fresh) buildBoard();
  const stopped = state.paused, admin = state.admin === state.you;
  const newGame = fresh || !before?.game || before.gameNumber !== state.gameNumber;
  const newCount = newGame ? 0 : state.logEnd - before.logEnd;
  const news = newCount > 0 ? state.log.slice(-newCount) : [];
  // Remember where things were before they move.
  const from = {};
  for (const [id, card] of hand) from[id] = card.getBoundingClientRect();

  // Players sit in turn order, clockwise, starting on your left. If you're only watching, the first player takes the bottom place.
  const start = Math.max(0, g.players.indexOf(self)), bottom = g.players[start];
  const others = g.players.slice(start + 1).concat(g.players.slice(0, start)), spots = seatSpots(others.length);
  const note = (p) => {
    const m = state.members.find((x) => x.id === p.id);
    return p.status === "finished" ? "Finished" : p.status === "removed" ? "Out" : m && !m.online ? "Offline" : "";
  };
  part("seats", [others.map((p) => [p.id, p.cardCount, p.status, note(p), state.styles[p.id]]), g.currentPlayer, playing, stopped, others.length], () => others.map((p, i) => {
    const turn = p.id === g.currentPlayer, canCatch = playing && p.status === "playing" && p.cardCount === 1 && (p.team === null || p.team !== self.team);
    const node = h("div", { className: "seat", id: `seat-${p.id}` }, plate(p.name, state.styles[p.id], { count: p.cardCount, team: p.team, turn, away: p.status !== "playing" || note(p) === "Offline" }),
      canCatch ? button("Catch!", () => send({ type: "catch", target: p.id }), { className: "btn catch", disabled: stopped, "aria-label": `Catch ${p.name} for not calling` }) : note(p) && h("span", { className: "note", textContent: note(p) }));
    const crowded = place.tall || others.length > 7;
    node.style.setProperty("--name", place.tall ? "6.6rem" : crowded ? "11rem" : "15rem");
    at(node, ...spots[i]);
    return node;
  }));
  keepInside();
  part("me", [bottom.id, bottom.name, bottom.cardCount, g.currentPlayer === bottom.id, bottom.status, state.styles[bottom.id]], (node) => {
    node.dataset.id = bottom.id;
    return [plate(bottom.name, state.styles[bottom.id], { count: bottom.cardCount, team: bottom.team, turn: g.currentPlayer === bottom.id, away: bottom.status !== "playing" }), h("span", { id: "seconds" })];
  });

  // The draw deck
  const canDraw = mine && !stopped && g.phase === "turn";
  part("deck", [g.stack, canDraw, look.cards], (node) => {
    node.disabled = !canDraw;
    node.classList.toggle("can", canDraw && g.playable.length === 0);
    node.setAttribute("aria-label", g.stack ? `Draw ${g.stack} cards` : "Draw a card");
    return [drawCard({ kind: "back" }, look.cards), h("span", { textContent: g.stack ? `Draw ${g.stack}` : "Draw" })];
  });

  // What to do now
  const picking = mine && g.phase === "choosing";
  const words = !self ? `${nameOf(g.currentPlayer)}'s turn. You're watching.` : !mine ? `${nameOf(g.currentPlayer)}'s turn` :
    picking ? "Your choice" : g.phase === "drawn" ? "Play it or keep it" :
    g.stack ? (g.playable.length ? `Stack on it, or draw ${g.stack}` : `Draw ${g.stack}`) :
    g.hand.length === 2 && !g.calledUno && g.playable.length ? `Press ${SHOUT.replace("!", "")}, then play` : g.playable.length ? "Your turn" : "Nothing fits. Draw a card";
  part("status", [words], () => h("span", { textContent: words }));
  part("extra", [mine, g.phase, stopped], (node) => {
    at(node, place.hand[0], place.tall ? place.status - 5.4 : place.status + 5.2, place.hand[1]);
    node.style.zIndex = 4;
    return mine && g.phase === "drawn" ? button("Keep it", () => send({ type: "pass" }), { id: "keep", className: "btn main", disabled: stopped }) : null;
  });

  // The big button
  const unoReady = mine && !stopped && g.hand.length === 2 && !g.calledUno && (g.phase === "turn" || g.phase === "drawn") && g.playable.length > 0;
  part("uno", [unoReady, g.calledUno, playing, look.cards, mine && g.hand.length === 2], (node) => {
    node.hidden = !playing;
    node.className = g.calledUno ? "done" : unoReady ? "ready" : "";
    node.disabled = !(mine && g.hand.length === 2 && !g.calledUno);
    return [h("span", { textContent: g.calledUno ? "Called" : SHOUT }), COLORS.map((c, i) => h("i", { style: `left:${i * 25}%;background:${glowColor(c, look.cards)}` }))];
  });

  // Picking a colour or a player
  part("picker", [picking, g.needsTarget, stopped, others.map((p) => [p.id, p.cardCount, p.status])], (node) => {
    node.hidden = !picking;
    if (!picking) return null;
    if (g.needsTarget) return [h("h2", { textContent: "Swap hands with who?" }), h("div", { className: "targets" }, others.filter((p) => p.status === "playing").map((p) =>
      h("button", { type: "button", disabled: stopped, "aria-label": `${p.name}, ${p.cardCount} cards`, onclick: () => send({ type: "choose", target: p.id }) }, plate(p.name, state.styles[p.id], { count: p.cardCount }))))];
    return [h("h2", { textContent: "Pick a colour" }), h("div", { className: "colours" }, COLORS.map((c) =>
      h("button", { type: "button", className: c, disabled: stopped, textContent: c[0].toUpperCase() + c.slice(1), style: `background:${glowColor(c, "split")}`, onclick: () => send({ type: "choose", color: c }) })))];
  });

  // Teammates' cards, if the admin allows it
  const mates = g.players.some((p) => p.hand?.length);
  if ($("teambutton")) $("teambutton").hidden = !mates;
  part("mates", [g.players.map((p) => p.hand), look.cards, matesOpen], (node) => {
    node.hidden = !mates || (place.tall && !matesOpen);
    return g.players.filter((p) => p.hand?.length).map((p) =>
    h("div", {}, h("b", { textContent: p.name }), p.hand.slice(0, place.tall ? 9 : 12).map((c) => drawCard(c, look.cards)), p.hand.length > (place.tall ? 9 : 12) && "..."));
  });

  part("paused", [stopped, admin], (node) => {
    node.hidden = !stopped;
    return stopped && [h("h2", { textContent: "Paused" }), admin ? button("Resume", () => send({ type: "resume" }), { className: "btn main", id: "resume" }) : h("p", { textContent: "The admin will start it again" }), button("Menu", openSheet)];
  });

  drawHand(playing && g.hand, g, stopped);
  spinTo = g.direction;
  animate(news, from);
  if (!flights) drawPile();
  if (mine && playing && (newGame || before.game.currentPlayer !== state.you || (news.length && news.at(-1).type !== "draw" && g.phase === "turn"))) sound("turn");
  clocks();
}

function drawPile() {
  if (!state?.game || !$("pile")) return;
  const g = state.game, plays = state.log.filter((e) => e.type === "play").map((e) => e.card), under = plays.at(-1)?.id === g.topCard.id ? plays.at(-2) : null;
  part("pile", [g.topCard.id, g.color, g.stack, look.cards, look.mode], (node) => {
    const color = glowColor(g.color, look.cards), size = place.pile[2] / 12.4;
    node.style.background = `${color}99`;
    node.style.boxShadow = `0 0 ${7 * size}rem ${3.4 * size}rem ${color}99, 0 0 ${17 * size}rem ${7 * size}rem ${color}44`;
    const top = drawCard(g.topCard, look.cards);
    top.classList.add("top");
    const below = under && drawCard(under, look.cards);
    below?.classList.add("under");
    return [below, top, g.stack > 0 && h("div", { id: "stack", textContent: `+${g.stack}`, "aria-label": `Stack of ${g.stack}` }), h("div", { id: "colour", textContent: g.color[0].toUpperCase() + g.color.slice(1) })];
  });
}

const order = (a, b) => (a.color ? COLORS.indexOf(a.color) : 9) - (b.color ? COLORS.indexOf(b.color) : 9) || (a.value ?? 20) - (b.value ?? 20) || a.kind.localeCompare(b.kind);

/** Nudges names back in if a long one would stick out of the screen. */
function keepInside() {
  const rem = parseFloat(document.documentElement.style.fontSize);
  for (const node of $("seats").children) {
    if (node.dataset.checked) continue;
    node.dataset.checked = "1";
    const box = node.getBoundingClientRect(), over = Math.max(0, box.right - innerWidth + 5) - Math.max(0, 5 - box.left);
    if (over) node.style.left = `${parseFloat(node.style.left) - over / rem}rem`;
  }
}

/** Lays out your cards. Cards stay the same element, so they slide to their new place. */
function drawHand(cards, g, stopped) {
  const area = $("hand"), list = cards ? [...cards].sort(order) : [], count = list.length, [left, width, floor] = place.hand;
  for (const [id, node] of hand) if (!list.some((c) => c.id === id)) { node.remove(); hand.delete(id); }
  const big = place.tall && count <= 4, w = place.tall ? (big ? 8.2 : 5.6) : 11.2, tallness = w * 1.44;
  const rows = place.tall ? (big || count <= 6 ? 1 : count <= 14 ? 2 : 3) : 1, perRow = Math.ceil(count / rows);
  const rowStep = rows === 3 ? 5.2 : tallness + 0.9;
  const step = Math.min(w + (place.tall ? 0.5 : 0.5), (width - w) / Math.max(1, perRow - 1));
  list.forEach((c, i) => {
    const row = Math.floor(i / perRow), inRow = Math.min(perRow, count - row * perRow), canPlay = !stopped && g.playable.includes(c.id);
    let node = hand.get(c.id);
    const isNew = !node;
    if (isNew) {
      node = h("button", { type: "button", "aria-label": cardName(c) }, drawCard(c, look.cards));
      node.onclick = () => {
        if (node.classList.contains("lit")) return send({ type: "play", cardId: c.id });
        node.classList.remove("no"); void node.offsetWidth; node.classList.add("no");
        const now = state.game;
        toast(state.paused ? "The game is paused." : now.currentPlayer !== state.you ? "Wait for your turn." : now.phase === "choosing" ? "Finish your choice first." : now.phase === "drawn" ? "You can only play the card you just drew." : now.stack ? "That can't answer the stack." : "That card doesn't match.");
      };
      hand.set(c.id, node);
      node.style.transform = `translate(${place.deck[0] - w / 2}rem, ${place.deck[1] - tallness / 2}rem)`;
    }
    node.className = canPlay ? "lit" : "off";
    node.setAttribute("aria-disabled", String(!canPlay));
    node.style.width = `${w}rem`;
    const x = left + (width - (step * (inRow - 1) + w)) / 2 + step * (i - row * perRow);
    const y = floor - tallness - (rows - 1 - row) * rowStep - (canPlay && rows === 1 ? (place.tall ? 1 : 2.4) : 0);
    const put = () => (node.style.transform = `translate(${x}rem, ${y}rem)`);
    if (isNew) { area.append(node); void node.offsetWidth; put(); } else put();
  });
  list.forEach((c) => area.append(hand.get(c.id))); // later cards sit on top
}

// ---------------------------------------------------------------- movement
const spot = (id) => { const node = id === state.you || $("me")?.dataset.id === id ? $("me")?.firstChild : $(`seat-${id}`); return node?.getBoundingClientRect(); };

/** Moves a card picture across the screen, then calls then(). */
function flyCard(card, a, b, delay = 0, then) {
  if (calm.matches || !a || !b || document.hidden) return then?.();
  const node = drawCard(card, look.cards), size = b.width > 30 && card.kind !== "back" ? b.width : $("deck").offsetWidth * 0.62;
  node.style.width = `${size}px`;
  fly.append(node);
  const pos = (r, scale) => `translate(${r.left + r.width / 2 - size / 2}px, ${r.top + r.height / 2 - size * 0.72}px) scale(${scale})`;
  const move = node.animate([{ transform: pos(a, card.kind === "back" ? 1 : Math.min(1, Math.max(0.35, a.width / size))) }, { transform: pos(b, 1) }], { duration: 300, delay, easing: "cubic-bezier(.3,.7,.3,1)", fill: "both" });
  const done = () => { node.remove(); then?.(); then = null; };
  move.onfinish = done; move.oncancel = done;
}

function bubble(id, words, loud) {
  const r = spot(id);
  if (!r || document.hidden) return;
  const node = h("div", { className: `bubble${loud ? " loud" : ""}`, textContent: words });
  fly.append(node);
  const x = Math.min(innerWidth - node.offsetWidth - 6, Math.max(6, r.left + r.width / 2 - node.offsetWidth / 2)), y = Math.max(6, r.top - node.offsetHeight - 6);
  const rest = `translate(${x}px, ${y}px)`;
  node.animate(calm.matches ? [{ transform: rest }, { transform: rest }] : [{ transform: `${rest} scale(.4)`, opacity: 0 }, { transform: `${rest} scale(1.12)`, opacity: 1, offset: 0.12 }, { transform: `${rest} scale(1)`, opacity: 1, offset: 0.8 }, { transform: `translate(${x}px, ${y - 20}px)`, opacity: 0 }],
    { duration: loud ? 1700 : 1300 }).onfinish = () => node.remove();
}

/** Shows what just happened, one event at a time. */
function animate(news, from) {
  const deck = $("deck").getBoundingClientRect(), pile = $("pile").getBoundingClientRect(), g = state.game;
  for (const e of news) {
    if (e.type === "play") {
      sound(e.card.kind === "reverse" ? "reverse" : "play");
      flights++;
      flyCard(e.card, from[e.card.id] ?? spot(e.player), pile, 0, () => { flights = Math.max(0, flights - 1); drawPile(); });
    } else if (e.type === "draw" && e.count > 0) {
      sound(e.why === "turn" ? "draw" : "hit");
      if (e.why !== "turn") bubble(e.player, `+${e.count}`);
      if (e.player !== state.you) for (let i = 0; i < Math.min(e.count, 5); i++) flyCard({ kind: "back" }, deck, spot(e.player), i * 80);
    } else if (e.type === "skip") bubble(e.player, "Skipped");
    else if (e.type === "uno") { sound("uno"); bubble(e.player, SHOUT, true); }
    else if (e.type === "caught") { sound("caught"); bubble(e.player, "Caught!", true); }
    else if (e.type === "finished") bubble(e.player, "Finished!", true);
    else if (e.type === "removed") toast(`${nameOf(e.player)} is out of the game`);
    else if (e.type === "swap") {
      for (let i = 0; i < 4; i++) { flyCard({ kind: "back" }, spot(e.player), spot(e.target), 250 + i * 70); flyCard({ kind: "back" }, spot(e.target), spot(e.player), 250 + i * 70); }
      toast(`${nameOf(e.player)} swapped hands with ${nameOf(e.target)}`);
    } else if (e.type === "shuffleHands") {
      for (const p of g.players.filter((x) => x.status === "playing")) for (let i = 0; i < 2; i++) { flyCard({ kind: "back" }, spot(p.id), pile, 200 + i * 60); flyCard({ kind: "back" }, pile, spot(p.id), 560 + i * 60); }
      toast(`${nameOf(e.player)} shuffled all the hands`);
    }
  }
}

// The arrow circles the deck. After a Reverse it slows down, turns and speeds up the other way.
let spin = 1, spinTo = 1, angle = 0, lastFrame = 0;
function frame(now) {
  const passed = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const node = $("orbit")?.firstChild;
  if (node) {
    if (calm.matches) { spin = spinTo; angle = 0; }
    else if (!state?.paused) { spin += Math.sign(spinTo - spin) * Math.min(Math.abs(spinTo - spin), passed * 3); angle = (angle + spin * passed * 72) % 360; }
    node.style.transform = `rotate(${angle}deg) scaleX(${spin >= 0 ? 1 : -1})`;
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ clocks
let lastTick = null;
function clocks() {
  if (screen !== "game" || !state?.game || !$("clock")) return;
  const gone = state.paused || !online ? 0 : performance.now() - gotAt;
  const left = (ms) => (ms === null ? null : Math.max(0, ms - gone));
  const turn = left(state.turnMs), whole = left(state.gameMs), seconds = turn === null ? null : Math.ceil(turn / 1000), low = seconds !== null && seconds <= 5;
  const total = whole === null ? null : Math.ceil(whole / 1000);
  part("clock", [total], (node) => {
    node.classList.toggle("low", total !== null && total <= 120);
    if (total === null) return h("small", { textContent: "No time limit" });
    return [total === 0 ? "Last turn" : `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`, h("small", { textContent: total <= 120 ? "fewest cards wins" : "left in this game" })];
  });
  for (const bar of app.querySelectorAll(".bar")) {
    bar.hidden = turn === null;
    bar.classList.toggle("low", low);
    bar.firstChild.style.width = `${Math.min(100, (turn ?? 0) / 300)}%`;
  }
  const mine = state.game.currentPlayer === state.you, label = $("seconds");
  if (label) { label.textContent = mine && seconds !== null ? `${seconds} sec` : ""; label.classList.toggle("low", low); }
  if (mine && low && seconds > 0 && !state.paused && seconds !== lastTick) sound("tick");
  lastTick = seconds;
}

// -------------------------------------------------------------- menu sheet
function openSheet() { drawSheet(); if (!sheet.open) sheet.showModal(); }

function drawSheet() {
  const playing = state?.screen === "game", admin = state && state.admin === state.you, top = sheet.scrollTop;
  const lookChoice = (key, value, words, picture) => h("button", { type: "button", className: "choice look", "aria-pressed": String(look[key] === value), onclick: () => changeLook({ [key]: value }) }, picture, h("span", { textContent: words }));
  sheet.replaceChildren(...[
    h("div", { className: "head" }, h("h2", { textContent: "Menu" }), button("Close", () => sheet.close(), { className: "btn small" })),
    playing && h("section", {}, h("div", { className: "row" },
      admin && button(state.paused ? "Resume" : "Pause", () => { send({ type: state.paused ? "resume" : "pause" }); sheet.close(); }, { id: "pause" }),
      admin && button("End game", () => ask("End this game?", "Nobody wins, and everyone goes back to the room.", "End game", () => { sheet.close(); send({ type: "endGame" }); })),
      button("Exit", () => ask("Leave the game?", state?.botLevel ? "The bot will claim the win." : "Your cards go back into the deck, and you can't come back to this game.", "Leave", () => { sheet.close(); send({ type: "exit" }); }), { className: "btn danger" }))),
    h("section", {}, h("span", { className: "label", textContent: "Mode (only you see this)" }), choices([["bright", "Bright"], ["dark", "Dark"]], look.mode, (mode) => changeLook({ mode }))),
    h("section", {}, h("span", { className: "label", textContent: "Cards (only you see this)" }), h("div", { className: "choices" },
      lookChoice("cards", "split", "Split", drawCard({ kind: "number", value: 7, color: "red" }, "split")), lookChoice("cards", "neon", "Neon", drawCard({ kind: "number", value: 7, color: "red" }, "neon")))),
    h("section", {}, h("span", { className: "label", textContent: "Your name style (everyone sees this)" }), stylePicker(state?.members.find((m) => m.id === state.you)?.name ?? me.name, () => { if (state) send({ type: "style", style: me.style }); else { screen = ""; render(); } drawSheet(); })),
    h("section", {}, h("span", { className: "label", textContent: "Sound" }), choices([[false, "On"], [true, "Off"]], look.muted, (muted) => changeLook({ muted }))),
    playing && admin && !state.botLevel && h("section", {}, h("span", { className: "label", textContent: "Players" }), state.members.filter((m) => m.id !== state.you).map((m) => h("div", { className: "row" }, h("div", { style: "flex:1" }, plate(m.name, m.style, { away: !m.online })), button("Manage", () => manage(m), { className: "btn small" })))),
    playing && h("section", {}, h("span", { className: "label", textContent: "Rules in this game" }), ruleList()),
    playing && h("section", {}, h("span", { className: "label", textContent: "What happened" }), h("div", { className: "history" }, state.log.map(describe).reverse().map((words) => h("div", { textContent: words })))),
  ].filter(Boolean));
  sheet.scrollTop = top;
}
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });

function describe(e) {
  const who = e.player && nameOf(e.player);
  return { start: () => `${who} starts on ${cardName(e.card)}`, play: () => `${who} played ${cardName(e.card)}`, color: () => `The colour is ${e.color}`,
    draw: () => `${who} drew ${e.count}${e.why === "uno" ? " for not calling" : ""}`, skip: () => `${who} was skipped`, swap: () => `${who} swapped hands with ${nameOf(e.target)}`,
    shuffleHands: () => `${who} shuffled all the hands`, uno: () => `${who}: ${SHOUT}`, caught: () => `${nameOf(e.by)} caught ${who}`, finished: () => `${who} has no cards left`,
    removed: () => `${who} is out`, over: () => "Game over" }[e.type]();
}

// ------------------------------------------------------------------- start
let resizing;
addEventListener("resize", () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => { if (screen === "game") { screen = ""; render(); } }, 120);
});
applyLook();
connect();
render();
setInterval(clocks, 200);
requestAnimationFrame(frame);
