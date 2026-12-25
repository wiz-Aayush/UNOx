// Draws every card as crisp vector art, in both styles: "split" and "neon".
const SPLIT = {
  red: ["#E4262F", "#A5121C", "#FFFFFF", "#FFC9CC"],
  yellow: ["#FFC81E", "#E39A00", "#1C1500", "#1C1500"],
  green: ["#1B9A48", "#0E6430", "#FFFFFF", "#C4F2D3"],
  blue: ["#1F6FE5", "#1246A3", "#FFFFFF", "#CBDFFF"],
};
const NEON = { red: "#FF4D55", yellow: "#FFD23F", green: "#3DE27C", blue: "#4D9BFF" };
export const COLORS = ["red", "yellow", "green", "blue"];
const BLACK = "#0B0B0D";

export const glowColor = (color, style) => (style === "neon" ? NEON[color] : SPLIT[color][0]);

export const CARD_NAMES = {
  ban1: "Ban Once", ban2: "Ban Twice", reverse: "Reverse", draw2: "+2", wild: "Wild",
  wild4: "Wild +4", wild6: "Wild +6", swap: "Swap Hands", shuffle: "Shuffle Hands",
};
export const cardName = (c) => (c.color ? `${c.color} ` : "") + (c.kind === "number" ? c.value : CARD_NAMES[c.kind]);

let ids = 0;
const line = (d, color, width, more = "") =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const text = (x, y, size, words, fill, more = "", anchor = "middle") =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${fill}" ${more}>${words}</text>`;

const SYMBOLS = {
  ban1: { big: "M30 50 L70 94 M70 50 L30 94", width: 17, corner: "M10 12 L22 26 M22 12 L10 26" },
  ban2: { big: "M20 42 L48 70 M48 42 L20 70 M52 80 L80 108 M80 80 L52 108", width: 12, corner: "M10 13 L19 24 M19 13 L10 24 M25 13 L34 24 M34 13 L25 24" },
  reverse: { big: "M29 30 L46 54 H37 V92 H21 V54 H12Z M71 114 L54 90 H63 V52 H79 V90 H88Z", solid: true, width: 4, corner: "M15 11 V27 M10 16 L15 11 L20 16 M27 11 V27 M22 22 L27 27 L32 22" },
};

function frame(name, inner, edge, background) {
  const id = `card${++ids}`;
  return `<svg class="art" viewBox="0 0 100 144" role="img" aria-label="${name}"><defs><clipPath id="${id}"><rect x="1" y="1" width="98" height="142" rx="13"/></clipPath></defs>` +
    `<g clip-path="url(#${id})"><rect width="100" height="144" fill="${background}"/>${inner}</g>` +
    `<rect x="1" y="1" width="98" height="142" rx="13" fill="none" stroke="${edge}" stroke-width="2"/></svg>`;
}

// ---- little pictures for Swap and Shuffle
const miniCard = (x, y, turn, color, neon, w = 20, h = 29) =>
  `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="4" fill="${neon ? BLACK : SPLIT[color][0]}" stroke="${neon ? NEON[color] : "#FFFFFF"}" stroke-width="2.5" transform="translate(${x} ${y}) rotate(${turn})"/>`;
const swapPicture = (neon) => [[31, 50, ["red", "yellow", "red"]], [69, 90, ["blue", "green", "blue"]]]
  .map(([cx, cy, colors]) => [-10, 0, 10].map((dx, i) => miniCard(cx + dx, cy + Math.abs(dx) * 0.3, dx * 2.2, colors[i], neon)).join("")).join("") +
  line("M60 36 C76 36 82 44 82 56 M73 48 L82 58 L90 47", "#FFFFFF", 4) + line("M40 104 C24 104 18 96 18 84 M27 92 L18 82 L10 93", "#FFFFFF", 4);
const shufflePicture = (neon) => [[26, 46, -34, "blue"], [72, 42, 28, "green"], [50, 60, -8, "red"], [24, 86, 20, "yellow"], [76, 84, -24, "red"], [48, 96, 38, "blue"], [56, 78, 12, "yellow"]]
  .map(([x, y, turn, color]) => miniCard(x, y, turn, color, neon, 22, 32)).join("");

// ---- Split: cut in two, bright above and dark below
const ABOVE = "M-20 -20 H130 V20.4 L-20 119.6Z", BELOW = "M-20 119.6 L130 20.4 V170 H-20Z";
function sliced(top, bottom, shift = "6 -4") {
  const a = `cut${++ids}`, b = `cut${++ids}`;
  return `<defs><clipPath id="${a}"><path d="${ABOVE}"/></clipPath><clipPath id="${b}"><path d="${BELOW}"/></clipPath></defs>` +
    `<g clip-path="url(#${a})">${top}</g><g clip-path="url(#${b})"><g transform="translate(${shift})">${bottom}</g></g>`;
}
const bands = (start, step, width) => COLORS.map((c, i) => {
  const y = start + i * step;
  return `<path d="M-20 ${y} L130 ${y - 99.2} V${y - 99.2 + width} L-20 ${y + width}Z" fill="${SPLIT[c][0]}"/>`;
}).join("");

function splitCard(card, name) {
  if (card.color) {
    const [main, dark, ink, tint] = SPLIT[card.color];
    const base = `<path d="${BELOW}" fill="${dark}"/>`;
    const symbol = SYMBOLS[card.kind];
    let inner;
    if (symbol) {
      const draw = (c) => symbol.solid
        ? `<path d="${symbol.big}" fill="${c}" stroke="${c}" stroke-width="${symbol.width}" stroke-linejoin="round"/>` : line(symbol.big, c, symbol.width);
      inner = sliced(draw(ink), draw(tint)) + line(symbol.corner, ink, 3.6);
    } else {
      const label = card.kind === "draw2" ? "+2" : String(card.value);
      inner = (label.length === 1
        ? sliced(text(47, 109, 104, label, ink), text(47, 109, 104, label, tint))
        : sliced(text(49, 93, 58, label, ink), text(49, 93, 58, label, tint), "0 0")) +
        (card.kind === "letter" ? "" : text(9, 27, 21, label, ink, "", "start"));
    }
    return frame(name, base + inner, "#FFFFFF33", main);
  }
  const edge = "#FFFFFF55", lower = `<path d="${BELOW}" fill="#2A2A2E"/>`;
  switch (card.kind) {
    case "wild": return frame(name, bands(66, 29, 29), edge, BLACK);
    case "wild4": case "wild6": {
      const label = card.kind === "wild4" ? "+4" : "+6";
      return frame(name, lower + sliced(text(49, 93, 58, label, "#FFFFFF"), text(49, 93, 58, label, "#BDBDC4"), "0 0") +
        text(9, 27, 21, label, "#FFFFFF", "", "start") + `<g transform="translate(0 92)">${bands(80, 5, 5)}</g>`, edge, BLACK);
    }
    case "swap": return frame(name, lower + swapPicture(false) + text(50, 134, 12, "SWAP", "#FFFFFF"), edge, BLACK);
    case "shuffle": return frame(name, lower + shufflePicture(false) + text(50, 134, 12, "SHUFFLE", "#FFFFFF"), edge, BLACK);
    default: return frame(name, lower + bands(106, 7, 7), edge, BLACK); // the back
  }
}

// ---- Neon: black cards with glowing outlines
const glow = (draw) => draw(13, 0.16) + draw(8, 0.3) + draw(3.6, 1);
function neonText(x, y, size, words, color) {
  const outline = (w, o) => text(x, y, size, words, "none", `stroke="${color}" stroke-width="${w}" stroke-linejoin="round" opacity="${o}"`);
  return outline(14, 0.16) + outline(10, 0.3) + outline(6.4, 1) + text(x, y, size, words, BLACK);
}
const BORDER = [["red", "M7 68 V16 Q7 7 16 7 H46"], ["blue", "M54 7 H84 Q93 7 93 16 V68"], ["green", "M93 76 V128 Q93 137 84 137 H54"], ["yellow", "M46 137 H16 Q7 137 7 128 V76"]];
const fourBorder = () => glow((w, o) => BORDER.map(([c, d]) => line(d, NEON[c], w, `opacity="${o}"`)).join(""));

function neonCard(card, name) {
  const edge = "#3A3A40";
  if (card.color) {
    const color = NEON[card.color], symbol = SYMBOLS[card.kind];
    const border = glow((w, o) => `<rect x="7" y="7" width="86" height="130" rx="9" fill="none" stroke="${color}" stroke-width="${w}" opacity="${o}"/>`);
    if (symbol) {
      return frame(name, border + `<g transform="translate(9 15) scale(0.82)">${glow((w, o) => line(symbol.big, color, w * 1.5, `opacity="${o}"`))}</g>` +
        `<g transform="translate(6 5) scale(0.88)">${line(symbol.corner, color, 3.6)}</g>`, edge, BLACK);
    }
    const label = card.kind === "draw2" ? "+2" : String(card.value), one = label.length === 1;
    return frame(name, border + neonText(50, one ? 104 : 94, one ? 88 : 58, label, color) +
      (card.kind === "letter" ? "" : text(14, 30, 18, label, color, "", "start")), edge, BLACK);
  }
  const small = (picture) => `<g transform="translate(9 9) scale(0.82)">${picture}</g>`;
  let inner;
  switch (card.kind) {
    case "wild":
      inner = Array.from({ length: 12 }, (_, i) => {
        const a = (i * 30 - 90) * Math.PI / 180, c = NEON[COLORS[i % 4]];
        const d = `M${50 + 13 * Math.cos(a)} ${72 + 13 * Math.sin(a)} L${50 + 32 * Math.cos(a)} ${72 + 43 * Math.sin(a)}`;
        return line(d, c, 10, 'opacity="0.25"') + line(d, c, 4.5);
      }).join(""); break;
    case "wild4": case "wild6": {
      const label = card.kind === "wild4" ? "+4" : "+6";
      inner = neonText(50, 94, 58, label, "#FFFFFF") + text(14, 30, 18, label, "#FFFFFF", "", "start"); break;
    }
    case "swap": inner = small(swapPicture(true)) + text(50, 128, 11, "SWAP", "#FFFFFF"); break;
    case "shuffle": inner = small(shufflePicture(true)) + text(50, 128, 11, "SHUFFLE", "#FFFFFF"); break;
    default:
      inner = ["red", "blue", "green"].map((c, i) => {
        const d = `M${24 + i * 7} ${34 + i * 10} H${76 - i * 7} V${110 - i * 10} H${24 + i * 7}Z`;
        return line(d, NEON[c], 8, 'opacity="0.2"') + line(d, NEON[c], 2.6);
      }).join("");
  }
  return frame(name, fourBorder() + inner, edge, BLACK);
}

/** A ready-to-show card. Use { kind: "back" } for a face-down card. */
export function drawCard(card, style) {
  const box = document.createElement("div");
  box.className = `card ${style}`;
  const name = card.kind === "back" ? "Face-down card" : card.kind === "letter" ? String(card.value) : cardName(card);
  box.innerHTML = style === "neon" ? neonCard(card, name) : splitCard(card, name); // only our own art, never player text
  return box;
}
