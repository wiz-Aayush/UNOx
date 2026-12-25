// The referee. It holds one game, checks every move and applies the rules.
// It knows nothing about the internet or the screen: Phase 2 (rooms) and the
// front end only call the methods below and show the result.
import {
  COLORS, buildDeck, cardPoints, drawAmount, isFairHand, secureRng, shuffled,
  type Card, type Color, type Rng,
} from "./cards.ts";
import { MAX_MISSED_TURNS, settingsProblem, type Settings } from "./settings.ts";

export interface PlayerInput {
  id: string;
  name: string;
  /** Team number from 0. Leave it out for everyone to get random teams. */
  team?: number;
}

export interface Player {
  id: string;
  name: string;
  team: number | null;
  hand: Card[];
  status: "playing" | "finished" | "removed";
  calledUno: boolean;
  missedTurns: number;
}

/**
 * turn     = the current player must play or draw
 * drawn    = they drew a playable card: play that card or pass
 * choosing = they played a black card and must pick a colour (and a player for Swap)
 * over     = the game has finished
 */
export type Phase = "turn" | "drawn" | "choosing" | "over";
export type EndReason = "finished" | "timeUp" | "stuck" | "playersLeft";

export interface Choice {
  color?: Color;
  target?: string;
}

export interface Result {
  reason: EndReason;
  /** Everyone who won. More than one for a team or a tie. */
  winners: string[];
  /** Finishing places. Players who share a place are in the same list. */
  places: string[][];
  winningTeams: number[];
}

export type GameEvent =
  | { type: "start"; player: string; card: Card }
  | { type: "play"; player: string; card: Card }
  | { type: "color"; color: Color }
  | { type: "draw"; player: string; count: number; why: "turn" | "penalty" | "uno" }
  | { type: "skip"; player: string }
  | { type: "swap"; player: string; target: string }
  | { type: "shuffleHands"; player: string }
  | { type: "uno"; player: string }
  | { type: "caught"; player: string; by: string }
  | { type: "finished"; player: string }
  | { type: "removed"; player: string }
  | { type: "over"; result: Result };

/** Thrown when a move is not allowed. The message is safe to show the player. */
export class MoveError extends Error {}

export class Game {
  readonly settings: Settings;
  readonly players: Player[]; // in seat order
  readonly events: GameEvent[] = [];
  phase: Phase = "turn";
  direction: 1 | -1 = 1;
  color!: Color;
  /** Cards waiting to be drawn by the current player (0 = no stack). */
  stack = 0;
  drawPile: Card[] = []; // the top is the end of the list
  discard: Card[] = []; // the top is the end of the list
  result: Result | null = null;
  /** Goes up by 1 every time a turn ends, so the clock knows when to restart. */
  turnNumber = 1;

  private seat = 0;
  private drawnCard: Card | null = null;
  private choice: Choice = {};
  private forgotUno: Player | null = null;
  private finishOrder: string[] = [];
  private timeIsUp = false;
  private emptyDraws = 0;
  private rng: Rng;

  constructor(
    input: PlayerInput[],
    settings: Settings,
    options: { rng?: Rng; lastWinner?: string } = {},
  ) {
    const problem = settingsProblem(settings, input.length);
    if (problem) throw new MoveError(problem);
    if (new Set(input.map((p) => p.id)).size !== input.length) {
      throw new MoveError("Two players have the same id.");
    }
    this.rng = options.rng ?? secureRng;
    this.settings = structuredClone(settings); // locked: later changes don't reach this game
    this.players = this.seatPlayers(input);
    this.deal();

    const last = this.players.findIndex((p) => p.id === options.lastWinner);
    this.seat = settings.whoStarts === "lastWinner" && last >= 0 ? last : this.rng(this.players.length);
    this.events.push({ type: "start", player: this.current.id, card: this.topCard });
  }

  // ---------------------------------------------------------------- looking

  get current(): Player {
    return this.players[this.seat]!;
  }

  get topCard(): Card {
    return this.discard.at(-1)!;
  }

  get active(): Player[] {
    return this.players.filter((p) => p.status === "playing");
  }

  /** Who is on 1 card without having pressed UNO, if anyone can still be caught. */
  get catchable(): string | null {
    return this.forgotUno?.id ?? null;
  }

  /** Can this player play this card right now? */
  canPlay(player: Player, card: Card): boolean {
    if (player !== this.current) return false;
    if (this.phase === "drawn") {
      if (card !== this.drawnCard) return false;
    } else if (this.phase !== "turn") {
      return false;
    }
    return this.fits(player, card);
  }

  private fits(player: Player, card: Card): boolean {
    const top = this.topCard;

    if (this.stack > 0) {
      if (this.settings.stacking === "two") return card.kind === "draw2";
      if (card.kind === "wild4" || card.kind === "wild6") return true;
      // +2 goes on any +2, but on a +4 or +6 it must be the chosen colour.
      return card.kind === "draw2" && (top.kind === "draw2" || card.color === this.color);
    }

    if (card.kind === "wild4" || card.kind === "wild6") {
      return this.settings.wildDraw === "anytime" || !player.hand.some((c) => c.color === this.color);
    }
    if (card.color === null) return true;
    if (card.color === this.color) return true;
    return card.kind === top.kind && card.value === top.value;
  }

  /**
   * What one person is allowed to see. This is the only thing the server ever
   * sends about a game. Someone who isn't playing sees no cards at all.
   */
  viewFor(playerId: string) {
    const me = this.players.find((p) => p.id === playerId);
    const isTeammate = (p: Player) => !!me && me.team !== null && p.team === me.team;
    return {
      phase: this.phase,
      currentPlayer: this.current.id,
      direction: this.direction,
      color: this.color,
      topCard: this.topCard,
      stack: this.stack,
      drawPileCount: this.drawPile.length,
      hand: me ? [...me.hand] : [],
      playable: me ? me.hand.filter((c) => this.canPlay(me, c)).map((c) => c.id) : [],
      calledUno: me?.calledUno ?? false,
      /** The current player still has to pick who to swap with. */
      needsTarget: this.phase === "choosing" && this.needsTarget(this.current) && !this.choice.target,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        status: p.status,
        cardCount: p.hand.length,
        hand: this.settings.teammatesSeeCards && p !== me && isTeammate(p) ? [...p.hand] : null,
      })),
      result: this.result,
    };
  }

  // ----------------------------------------------------------------- moves

  /**
   * Play a card. For black cards the choice can be sent now, or later with
   * choose() so the player can see their hand while deciding.
   */
  play(playerId: string, cardId: number, choice: Choice = {}): void {
    const player = this.requireTurn(playerId, "turn", "drawn");
    const card = player.hand.find((c) => c.id === cardId);
    if (!card) throw new MoveError("You don't have that card.");
    if (!this.canPlay(player, card)) throw new MoveError("You can't play that card now.");
    this.checkChoice(player, choice);

    this.forgotUno = null; // too late to catch the previous player
    player.missedTurns = 0;
    this.emptyDraws = 0;
    player.hand.splice(player.hand.indexOf(card), 1);
    this.discard.push(card);
    this.drawnCard = null;
    this.events.push({ type: "play", player: player.id, card });

    if (player.hand.length === 1) {
      if (player.calledUno) this.events.push({ type: "uno", player: player.id });
      else this.forgotUno = player;
    }
    player.calledUno = false;

    if (player.hand.length === 0) {
      this.finishPlayer(player);
      if (this.isOver()) return;
    }

    if (card.color) {
      this.color = card.color;
      this.applyEffect(player, card);
    } else {
      this.phase = "choosing";
      this.choice = {};
      this.addChoice(player, choice);
    }
  }

  /** Pick the colour, and the player to swap with, after a black card. */
  choose(playerId: string, choice: Choice): void {
    const player = this.requireTurn(playerId, "choosing");
    this.checkChoice(player, choice);
    this.addChoice(player, choice);
  }

  /** Draw for your turn, or take the whole stack if one is on you. */
  draw(playerId: string): void {
    const player = this.requireTurn(playerId, "turn");
    player.missedTurns = 0;
    this.drawForTurn(player, this.settings.drawRule === "untilPlayable", true);
  }

  /** Keep the playable card you just drew. */
  pass(playerId: string): void {
    this.requireTurn(playerId, "drawn");
    this.endTurn(1);
  }

  /** Press UNO: only while holding 2 cards on your turn, before playing one. */
  callUno(playerId: string): void {
    const player = this.requireTurn(playerId, "turn", "drawn");
    if (player.hand.length !== 2) throw new MoveError("Press UNO when you have 2 cards, before you play one.");
    player.calledUno = true;
  }

  /** Catch someone who forgot to press UNO. They draw 2. */
  catchUno(catcherId: string, targetId: string): void {
    if (this.isOver()) throw new MoveError("The game is over.");
    const catcher = this.find(catcherId);
    const target = this.find(targetId);
    if (catcher.status !== "playing") throw new MoveError("You're not in the game any more.");
    if (catcher === target) throw new MoveError("You can't catch yourself.");
    if (catcher.team !== null && catcher.team === target.team) {
      throw new MoveError("You can't catch your own teammate.");
    }
    if (this.forgotUno !== target) throw new MoveError("There's nothing to catch.");
    this.forgotUno = null;
    this.events.push({ type: "caught", player: target.id, by: catcher.id });
    this.give(target, 2, "uno");
  }

  // ------------------------------------------------- timers, leaving, ending

  /** The current player's 30 seconds ran out. */
  timeout(): void {
    if (this.isOver()) return;
    const player = this.current;
    if (this.phase === "drawn") return this.endTurn(1);
    if (this.phase === "choosing") return this.autoChoose(player);

    player.missedTurns++;
    const out = player.missedTurns >= MAX_MISSED_TURNS;
    this.drawForTurn(player, false, false);
    if (out && !this.isOver()) this.removePlayer(player.id);
  }

  /** The game timer hit zero: the current player finishes, then cards are counted. */
  gameTimeUp(): void {
    this.timeIsUp = true;
  }

  /** Kicked, left, or missed 3 turns. Their cards go back into the draw pile. */
  removePlayer(playerId: string): void {
    if (this.isOver()) return;
    const player = this.find(playerId);
    if (player.status !== "playing") return;

    // If they leave while choosing, the game picks a colour but swaps nothing.
    if (player === this.current && this.phase === "choosing") {
      this.setColor(this.favouriteColor(player));
      this.applyEffect(player, this.topCard, true);
      if (this.isOver()) return;
    }

    const wasCurrent = player === this.current;
    player.status = "removed";
    if (this.forgotUno === player) this.forgotUno = null;
    this.drawPile = shuffled([...this.drawPile, ...player.hand], this.rng);
    player.hand = [];
    this.events.push({ type: "removed", player: player.id });

    if (this.settings.teamSize !== null) {
      const teams = new Set(this.active.map((p) => p.team));
      if (teams.size === 1) return this.end("playersLeft", [this.active.map((p) => p.id)]);
    } else if (this.active.length === 1) {
      const places = [...this.finishOrder, this.active[0]!.id].map((id) => [id]);
      return this.end("playersLeft", places);
    }

    if (wasCurrent) {
      this.stack = 0; // a stack on someone who leaves goes with them
      this.endTurn(1);
    }
  }

  // --------------------------------------------------------------- internals

  private isOver(): boolean {
    return this.phase === "over";
  }

  private find(id: string): Player {
    const player = this.players.find((p) => p.id === id);
    if (!player) throw new MoveError("That player isn't in this game.");
    return player;
  }

  private requireTurn(playerId: string, ...phases: Phase[]): Player {
    const player = this.find(playerId);
    if (this.isOver()) throw new MoveError("The game is over.");
    if (player !== this.current) throw new MoveError("It's not your turn.");
    if (!phases.includes(this.phase)) throw new MoveError("You can't do that right now.");
    return player;
  }

  /** Seat teams alternately (A, B, A, B) so the next player is an opponent. */
  private seatPlayers(input: PlayerInput[]): Player[] {
    const make = (p: PlayerInput, team: number | null): Player => ({
      id: p.id, name: p.name, team, hand: [], status: "playing", calledUno: false, missedTurns: 0,
    });
    const size = this.settings.teamSize;
    if (size === null) return input.map((p) => make(p, null));

    const teamCount = input.length / size;
    if (input.every((p) => p.team === undefined)) {
      return shuffled(input, this.rng).map((p, i) => make(p, i % teamCount));
    }
    const teams = Array.from({ length: teamCount }, (_, t) => input.filter((p) => p.team === t));
    if (teams.some((t) => t.length !== size)) throw new MoveError(`Every team needs ${size} players.`);
    return Array.from({ length: input.length }, (_, i) =>
      make(teams[i % teamCount]![Math.floor(i / teamCount)]!, i % teamCount));
  }

  private deal(): void {
    const n = this.players.length;
    const count = this.settings.startingCards;
    const deck = buildDeck(this.settings.specials);
    let cards: Card[];
    let hands: Card[][];
    do {
      cards = shuffled(deck, this.rng);
      hands = this.players.map((_, p) => cards.slice(0, n * count).filter((_, i) => i % n === p));
    } while (!hands.every(isFairHand));

    this.players.forEach((p, i) => (p.hand = hands[i]!));
    const rest = cards.slice(n * count);
    const start = rest.findIndex((c) => c.kind === "number"); // first card is always a number
    this.discard = rest.splice(start, 1);
    this.drawPile = rest;
    this.color = this.topCard.color!;
  }

  private takeFromPile(): Card | null {
    if (this.drawPile.length === 0) {
      const top = this.discard.pop()!;
      this.drawPile = shuffled(this.discard, this.rng);
      this.discard = [top];
    }
    return this.drawPile.pop() ?? null;
  }

  private give(player: Player, count: number, why: "turn" | "penalty" | "uno"): Card[] {
    const drawn: Card[] = [];
    while (drawn.length < count) {
      const card = this.takeFromPile();
      if (!card) break; // nothing left anywhere
      player.hand.push(card);
      drawn.push(card);
    }
    this.events.push({ type: "draw", player: player.id, count: drawn.length, why });
    return drawn;
  }

  private drawForTurn(player: Player, untilPlayable: boolean, mayPlay: boolean): void {
    this.forgotUno = null;
    player.calledUno = false; // pressing UNO and then drawing cancels it

    if (this.stack > 0) {
      const count = this.stack;
      this.stack = 0;
      this.give(player, count, "penalty");
      return this.endTurn(1);
    }

    let total = 0;
    let last: Card | null = null;
    do {
      last = this.takeFromPile();
      if (!last) break;
      player.hand.push(last);
      total++;
    } while (untilPlayable && !this.fits(player, last));
    this.events.push({ type: "draw", player: player.id, count: total, why: "turn" });

    // If nobody can draw or play for a full round, the game would never end.
    this.emptyDraws = total === 0 ? this.emptyDraws + 1 : 0;
    if (this.emptyDraws >= this.active.length) return this.endByCounting("stuck");

    if (mayPlay && last && this.fits(player, last)) {
      this.drawnCard = last;
      this.phase = "drawn";
    } else {
      this.endTurn(1);
    }
  }

  private checkChoice(player: Player, choice: Choice): void {
    if (choice.color !== undefined && !COLORS.includes(choice.color)) throw new MoveError("Pick a real colour.");
    if (choice.target !== undefined) {
      const target = this.find(choice.target);
      if (target === player || target.status !== "playing") throw new MoveError("You can't swap with that player.");
    }
  }

  private needsTarget(player: Player): boolean {
    return this.topCard.kind === "swap" && player.status === "playing";
  }

  private addChoice(player: Player, choice: Choice): void {
    this.choice = { ...this.choice, ...choice };
    if (!this.choice.color || (this.needsTarget(player) && !this.choice.target)) return;
    this.setColor(this.choice.color);
    this.applyEffect(player, this.topCard);
  }

  private autoChoose(player: Player): void {
    const others = this.active.filter((p) => p !== player);
    this.addChoice(player, {
      color: this.choice.color ?? this.favouriteColor(player),
      target: this.choice.target ?? others[this.rng(others.length)]!.id,
    });
  }

  private favouriteColor(player: Player): Color {
    const count = (color: Color) => player.hand.filter((c) => c.color === color).length;
    return shuffled(COLORS, this.rng).sort((a, b) => count(b) - count(a))[0]!;
  }

  private setColor(color: Color): void {
    this.color = color;
    this.events.push({ type: "color", color });
  }

  private applyEffect(player: Player, card: Card, leaving = false): void {
    const stillIn = player.status === "playing";
    const onlyTwo = stillIn && this.active.length === 2;
    const amount = drawAmount(card.kind);

    if (amount > 0) {
      const { stacking } = this.settings;
      if (stacking === "all" || (stacking === "two" && card.kind === "draw2")) {
        this.stack += amount;
        return this.endTurn(1);
      }
      const victim = this.players[this.seatAfter(1)]!;
      this.give(victim, amount, "penalty");
      this.events.push({ type: "skip", player: victim.id });
      return this.endTurn(2);
    }

    switch (card.kind) {
      case "ban1":
        return this.ban(1);
      case "ban2":
        return this.ban(onlyTwo ? 1 : 2); // with 2 players you just play again
      case "reverse":
        this.direction = this.direction === 1 ? -1 : 1;
        return this.endTurn(onlyTwo ? 2 : 1);
      case "swap":
        if (stillIn && !leaving) this.swapHands(player, this.find(this.choice.target!));
        return this.endTurn(1);
      case "shuffle":
        if (stillIn && !leaving) this.shuffleHands(player);
        return this.endTurn(1);
      default:
        return this.endTurn(1);
    }
  }

  private ban(count: number): void {
    for (let i = 1; i <= count; i++) {
      this.events.push({ type: "skip", player: this.players[this.seatAfter(i)]!.id });
    }
    this.endTurn(count + 1);
  }

  private swapHands(player: Player, target: Player): void {
    [player.hand, target.hand] = [target.hand, player.hand];
    this.events.push({ type: "swap", player: player.id, target: target.id });
    this.callUnoForEveryone([player, target]);
  }

  private shuffleHands(player: Player): void {
    const cards = shuffled(this.active.flatMap((p) => p.hand), this.rng);
    for (const p of this.active) p.hand = [];
    const order = this.active.map((_, i) => this.players[this.seatAfter(i + 1)]!);
    cards.forEach((card, i) => order[i % order.length]!.hand.push(card));
    this.events.push({ type: "shuffleHands", player: player.id });
    this.callUnoForEveryone(order);
  }

  /** Hands changed by Swap or Shuffle: the game calls UNO for anyone on 1 card. */
  private callUnoForEveryone(players: Player[]): void {
    this.forgotUno = null;
    for (const p of players) {
      if (p.hand.length === 1) this.events.push({ type: "uno", player: p.id });
    }
  }

  /** The seat a number of still-playing players away, in the current direction. */
  private seatAfter(steps: number): number {
    const n = this.players.length;
    let seat = this.seat;
    while (steps > 0) {
      seat = (seat + this.direction + n) % n;
      if (this.players[seat]!.status === "playing") steps--;
    }
    return seat;
  }

  private endTurn(steps: number): void {
    this.current.calledUno = false;
    this.drawnCard = null;
    this.choice = {};
    this.phase = "turn";
    this.turnNumber++;
    this.seat = this.seatAfter(steps);
    if (this.timeIsUp) {
      if (this.stack > 0) {
        this.give(this.current, this.stack, "penalty"); // nobody escapes a waiting stack
        this.stack = 0;
      }
      this.endByCounting("timeUp");
    }
  }

  private finishPlayer(player: Player): void {
    player.status = "finished";
    this.finishOrder.push(player.id);
    this.events.push({ type: "finished", player: player.id });

    if (this.settings.teamSize !== null) {
      const team = this.players.filter((p) => p.team === player.team && p.status !== "removed");
      return this.end("finished", [team.map((p) => p.id)]);
    }
    if (this.settings.gameEnds === "first") return this.end("finished", [[player.id]]);
    // Podium: stop at 3 places, or when only one player is left.
    if (this.finishOrder.length === 3) return this.end("finished", this.finishOrder.map((id) => [id]));
    if (this.active.length === 1) {
      this.end("finished", [...this.finishOrder, this.active[0]!.id].map((id) => [id]));
    }
  }

  /** Fewest cards wins, then lowest points. Teams compare the average per player. */
  private endByCounting(reason: EndReason): void {
    const groups = this.settings.teamSize === null
      ? this.active.map((p) => [p])
      : [...new Set(this.active.map((p) => p.team))].map((t) => this.active.filter((p) => p.team === t));
    const scored = groups.map((group) => {
      const cards = group.flatMap((p) => p.hand);
      return {
        ids: group.map((p) => p.id),
        cards: cards.length / group.length,
        points: cards.reduce((sum, c) => sum + cardPoints(c), 0) / group.length,
      };
    }).sort((a, b) => a.cards - b.cards || a.points - b.points);

    const places: string[][] = this.finishOrder.map((id) => [id]);
    scored.forEach((group, i) => {
      const before = scored[i - 1];
      if (before && before.cards === group.cards && before.points === group.points) {
        places.at(-1)!.push(...group.ids);
      } else {
        places.push([...group.ids]);
      }
    });
    this.end(reason, places);
  }

  private end(reason: EndReason, places: string[][]): void {
    const winners = places[0]!;
    const teams = winners.map((id) => this.find(id).team).filter((t): t is number => t !== null);
    this.phase = "over";
    this.forgotUno = null;
    this.result = { reason, winners, places, winningTeams: [...new Set(teams)] };
    this.events.push({ type: "over", result: this.result });
  }
}
