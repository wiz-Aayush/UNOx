// The computer player. It gets the same view a person gets, so it never knows
// your cards or what is in the draw pile. It only decides; the referee
// (game.ts) still checks every move it makes.
import { COLORS, drawAmount, shuffled, type Card, type Color, type Rng } from "./cards.ts";
import type { Game, GameEvent } from "./game.ts";
import type { Settings } from "./settings.ts";

export const BOT_LEVELS = ["easy", "normal", "hard"] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

type View = ReturnType<Game["viewFor"]>;

export type BotMove =
  | { type: "play"; cardId: number }
  | { type: "draw" }
  | { type: "pass" }
  | { type: "choose"; color?: Color; target?: string };

/** Chance out of 100 of forgetting to press UNO, and of catching you when you forget. */
export const FORGETS: Record<BotLevel, number> = { easy: 40, normal: 15, hard: 3 };
export const CATCHES: Record<BotLevel, number> = { easy: 30, normal: 65, hard: 95 };

export function decide(view: View, botId: string, level: BotLevel, settings: Settings, events: readonly GameEvent[], rng: Rng): BotMove {
  const others = view.players.filter((p) => p.id !== botId && p.status === "playing");
  const rival = [...others].sort((a, b) => a.cardCount - b.cardCount)[0]!;

  if (view.phase === "choosing") {
    if (view.needsTarget) return { type: "choose", target: rival.id };
    return { type: "choose", color: pickColor(view.hand, level, events, rival.id, rng) };
  }

  const playable = shuffled(view.hand.filter((c) => view.playable.includes(c.id)), rng);
  const giveUp: BotMove = view.phase === "drawn" ? { type: "pass" } : { type: "draw" };
  if (playable.length === 0) return giveUp;
  if (view.hand.length === 1 || level === "easy") return { type: "play", cardId: playable[0]!.id };

  const score = level === "hard" ? hardScore : normalScore;
  const ranked = playable
    .map((card) => ({ card, score: score(card, view, rival.cardCount, settings) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0]!;
  // Hard would rather draw than hand you a better hand. It never does this under a stack.
  if (level === "hard" && best.score < -9 && view.stack === 0) return giveUp;
  return { type: "play", cardId: best.card.id };
}

/** Normal: coloured cards first, saves the black ones for later. */
function normalScore(card: Card, view: View): number {
  if (card.color === null) return card.kind === "swap" || card.kind === "shuffle" ? -2 : -1;
  return view.hand.filter((c) => c.color === card.color).length;
}

/** Hard: thinks about what is left in its hand, and how close you are to winning. */
function hardScore(card: Card, view: View, rivalCards: number, settings: Settings): number {
  const rest = view.hand.filter((c) => c !== card);
  const twoLeft = view.players.filter((p) => p.status === "playing").length === 2;
  const danger = rivalCards <= 2 ? 9 : rivalCards <= 4 ? 3 : 0;

  // A swap or shuffle is good when you hold fewer cards than it does.
  if (card.kind === "swap") return (rest.length - rivalCards) * 4 - 4;
  if (card.kind === "shuffle") {
    const total = view.players.filter((p) => p.status === "playing" && p.cardCount > 0).reduce((n, p) => n + p.cardCount, -1);
    const average = total / view.players.filter((p) => p.status === "playing").length;
    return (rest.length - average) * 4 - 4;
  }

  const color = card.color ?? mostCommon(rest);
  const follow = rest.filter((c) => c.color === color).length; // cards it can play next
  let score = follow * 1.5;

  const amount = drawAmount(card.kind);
  if (amount > 0) {
    const stacks = settings.stacking === "all" || (settings.stacking === "two" && card.kind === "draw2");
    score += danger + amount * 0.6 + (stacks ? 0 : follow > 0 ? 3 : 0);
    if (view.stack > 0) score += 6; // answering beats drawing the lot
  } else if (card.kind === "ban1" || card.kind === "ban2" || card.kind === "reverse") {
    // With two players these give another turn, which is best with something left to play.
    if (twoLeft) score += danger + (follow > 0 || rest.length === 1 ? 4 : 0);
    else if (card.kind !== "reverse") score += danger;
  } else if (card.kind === "number") {
    score += 1 + card.value! * 0.1; // high numbers cost more if time runs out
  }
  // Black cards can nearly always be played, so keep them for when they matter.
  if (card.color === null) score -= rest.length > 2 ? 7 - danger * 0.5 : 0;
  return score;
}

function mostCommon(hand: readonly Card[]): Color {
  return [...COLORS].sort((a, b) => hand.filter((c) => c.color === b).length - hand.filter((c) => c.color === a).length)[0]!;
}

function pickColor(hand: readonly Card[], level: BotLevel, events: readonly GameEvent[], rivalId: string, rng: Rng): Color {
  const colors = shuffled(COLORS, rng);
  if (level === "easy") return colors[0]!;
  const missing = level === "hard" ? colorRivalLacked(events, rivalId) : null;
  const value = (c: Color) => hand.filter((card) => card.color === c).length + (c === missing ? 1.5 : 0);
  return colors.sort((a, b) => value(b) - value(a))[0]!;
}

/** If you had to draw on a colour, you probably don't have it. Anyone watching could notice that. */
function colorRivalLacked(events: readonly GameEvent[], rivalId: string): Color | null {
  let color: Color | null = null, lacked: Color | null = null;
  for (const e of events) {
    if (e.type === "start" || e.type === "play") color = e.card.color ?? color;
    else if (e.type === "color") color = e.color;
    else if (e.type === "swap" || e.type === "shuffleHands") lacked = null; // new hands, start again
    else if (e.type === "draw" && e.player === rivalId) lacked = e.why === "turn" ? color : null;
  }
  return lacked;
}
