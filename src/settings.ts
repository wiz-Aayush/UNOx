// Everything the admin can change, with the defaults and limits.
import type { Specials } from "./cards.ts";

export interface Settings {
  startingCards: 7 | 8 | 9 | 10;
  /** off = no stacking, two = +2 on +2 only, all = +2, +4 and +6 */
  stacking: "off" | "two" | "all";
  drawRule: "one" | "untilPlayable";
  /** strict = +4 and +6 only when you have no card of the current colour */
  wildDraw: "strict" | "anytime";
  gameEnds: "first" | "podium";
  timer: "default" | "infinite";
  whoStarts: "random" | "lastWinner";
  specials: Specials;
  /** null = normal game, otherwise the number of players in each team */
  teamSize: number | null;
  teammatesSeeCards: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  startingCards: 7,
  stacking: "two",
  drawRule: "one",
  wildDraw: "strict",
  gameEnds: "first",
  timer: "default",
  whoStarts: "random",
  specials: { ban2: true, swap: true, shuffle: true, wild6: true },
  teamSize: null,
  teammatesSeeCards: false,
};

export const MIN_PLAYERS = 2;
export const TURN_SECONDS = 30;
export const MAX_MISSED_TURNS = 3;

const MAX_PLAYERS: Record<number, number> = { 7: 10, 8: 9, 9: 8, 10: 8 };
const TEAM_SIZES: Record<number, number[]> = { 4: [2], 6: [3, 2], 8: [4, 2], 9: [3], 10: [5, 2] };

export function maxPlayers(startingCards: number): number {
  return MAX_PLAYERS[startingCards] ?? 0;
}

export function teamSizesFor(players: number): number[] {
  return TEAM_SIZES[players] ?? [];
}

/** Total game time in minutes for the Default timer. */
export function gameMinutes(players: number, startingCards: number): number {
  const base = players <= 3 ? 10 : players <= 5 ? 15 : players <= 7 ? 20 : 25;
  return base + (startingCards >= 9 ? 5 : 0);
}

/** Returns a problem to show the admin, or null if the game can start. */
export function settingsProblem(s: Settings, players: number): string | null {
  const max = maxPlayers(s.startingCards);
  if (!max) return "Starting cards must be 7, 8, 9 or 10.";
  if (players < MIN_PLAYERS) return `You need at least ${MIN_PLAYERS} players.`;
  if (players > max) return `${s.startingCards} starting cards allows up to ${max} players.`;
  if (s.teamSize !== null && !teamSizesFor(players).includes(s.teamSize)) {
    return `${players} players can't be split into teams of ${s.teamSize}.`;
  }
  return null;
}
