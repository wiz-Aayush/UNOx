// The deck: what cards exist, how they are shuffled, and what they are worth.
import { randomInt } from "node:crypto";

export const COLORS = ["red", "yellow", "green", "blue"] as const;
export type Color = (typeof COLORS)[number];

export type Kind =
  | "number"
  | "ban1" // Ban Once: next player is skipped
  | "ban2" // Ban Twice: next 2 players are skipped
  | "reverse"
  | "draw2"
  | "wild"
  | "wild4"
  | "wild6"
  | "swap"
  | "shuffle";

export interface Card {
  id: number;
  kind: Kind;
  color: Color | null; // null = black card
  value?: number; // only for number cards
}

export interface Specials {
  ban2: boolean;
  swap: boolean;
  shuffle: boolean;
  wild6: boolean;
}

/** Returns a whole number from 0 up to (not including) max. */
export type Rng = (max: number) => number;

/** Secure randomness from the operating system. Nobody can predict it. */
export const secureRng: Rng = (max) => randomInt(max);

export function buildDeck(specials: Specials): Card[] {
  const deck: Card[] = [];
  const add = (kind: Kind, color: Color | null, copies: number, value?: number) => {
    for (let i = 0; i < copies; i++) {
      const card: Card = { id: deck.length, kind, color };
      if (value !== undefined) card.value = value;
      deck.push(card);
    }
  };
  for (const color of COLORS) {
    add("number", color, 1, 0);
    for (let n = 1; n <= 9; n++) add("number", color, 2, n);
    add("ban1", color, 2);
    add("reverse", color, 2);
    add("draw2", color, 2);
    if (specials.ban2) add("ban2", color, 1);
  }
  add("wild", null, 4);
  add("wild4", null, 4);
  if (specials.swap) add("swap", null, 1);
  if (specials.shuffle) add("shuffle", null, 1);
  if (specials.wild6) add("wild6", null, 1);
  return deck;
}

/** Fisher-Yates shuffle: every possible order is equally likely. */
export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** The fair deal check: no hand with 4+ black cards, none all one colour. */
export function isFairHand(hand: readonly Card[]): boolean {
  const black = hand.filter((c) => c.color === null).length;
  if (black >= 4) return false;
  const first = hand[0]?.color;
  return !(first && hand.every((c) => c.color === first));
}

/** How many cards a draw card makes someone draw (0 for all other cards). */
export function drawAmount(kind: Kind): number {
  return kind === "draw2" ? 2 : kind === "wild4" ? 4 : kind === "wild6" ? 6 : 0;
}

/** Points, used only to break ties when the game timer runs out. */
export function cardPoints(card: Card): number {
  if (card.color === null) return 50;
  return card.kind === "number" ? card.value! : 20;
}

export function cardName(card: Card): string {
  const names: Record<Kind, string> = {
    number: String(card.value),
    ban1: "Ban Once",
    ban2: "Ban Twice",
    reverse: "Reverse",
    draw2: "+2",
    wild: "Wild",
    wild4: "Wild +4",
    wild6: "Wild +6",
    swap: "Swap Hands",
    shuffle: "Shuffle Hands",
  };
  return card.color ? `${card.color} ${names[card.kind]}` : names[card.kind];
}
