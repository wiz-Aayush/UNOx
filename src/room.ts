// One room: who is in it, who the admin is, the settings, the clocks and the
// current game. It never looks at the real time itself. The server passes in
// "now", which also lets the tests fast-forward the clock.
import { randomUUID } from "node:crypto";
import { BOT_LEVELS, CATCHES, FORGETS, decide, type BotLevel } from "./bot.ts";
import { secureRng, shuffled } from "./cards.ts";
import { Game, MoveError, type Choice, type Result } from "./game.ts";
import {
  DEFAULT_SETTINGS, MIN_PLAYERS, TURN_SECONDS, gameMinutes, maxPlayers, settingsProblem, teamSizesFor,
  type Settings,
} from "./settings.ts";

const TURN_MS = TURN_SECONDS * 1000;
const GRACE_MS = 5_000; // offline turns, and the minimum time to decide after drawing
const OFFLINE_LIMIT_MS = 60_000; // offline this long: lose your place in the room, or admin
const EMPTY_ROOM_MS = 5 * 60_000;
const ROOM_MAX = 10;
const NAME_STYLES = ["comic", "pixel", "racer"] as const;
export type NameStyle = (typeof NAME_STYLES)[number];

export interface Member {
  id: string; // public
  token: string; // secret: proves who you are when you rejoin
  name: string;
  offlineSince: number | null;
  /** false while they are still looking at the results screen */
  back: boolean;
  team: number | null;
  /** How their name looks to everyone at the table. */
  style: NameStyle;
  /** The computer player. It never has a connection, but is always "online". */
  bot: boolean;
}

/** Everything a player can ask the room to do. */
export type Action =
  | { type: "play"; cardId: number; color?: Choice["color"]; target?: string }
  | { type: "choose"; color?: Choice["color"]; target?: string }
  | { type: "draw" }
  | { type: "pass" }
  | { type: "uno" }
  | { type: "catch"; target: string }
  | { type: "playAgain" }
  | { type: "team"; team: number | null }
  | { type: "style"; style: unknown }
  // admin only
  | { type: "settings"; settings: unknown }
  | { type: "maxPlayers"; value: number }
  | { type: "lock"; locked: boolean }
  | { type: "botLevel"; level: unknown }
  | { type: "randomTeams" }
  | { type: "start" }
  | { type: "kick"; target: string }
  | { type: "makeAdmin"; target: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "endGame" };

const ADMIN_ONLY = new Set<Action["type"]>([
  "settings", "maxPlayers", "lock", "botLevel", "randomTeams", "start", "kick", "makeAdmin", "pause", "resume", "endGame",
]);

export class Room {
  readonly code: string;
  members: Member[] = []; // in the order they joined
  adminId = "";
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  maxPlayers = ROOM_MAX;
  locked = false;
  game: Game | null = null;
  results: { result: Result; names: Record<string, string>; teams: Record<string, number | null>; styles: Record<string, NameStyle> } | null = null;

  /** Goes up with every game, so the screen knows when a new one starts. */
  private gameNumber = 0;
  private styles: Record<string, NameStyle> = {}; // kept even if a player leaves
  /** Set when this is a game against the computer. */
  botLevel: BotLevel | null = null;
  private botStep = ""; // the decision the bot is thinking about
  private botMovesAt = 0;
  private botWatching: string | null = null; // someone it might catch
  private botCatchesAt = Infinity;
  private pausedForYou = false; // you disconnected from a game against the bot
  private lastWinner: string | undefined;
  private pausedAt: number | null = null;
  private turnEnds = Infinity;
  private offlineEnds: number | null = null; // the shorter clock for a disconnected player
  private gameEnds = Infinity;
  private timeUpSent = false;
  private seenTurn = 0;
  private seenPhase = "";
  private emptySince: number | null = null;

  constructor(code: string) {
    this.code = code;
  }

  // ------------------------------------------------------- joining, leaving

  join(name: unknown, style?: unknown): Member {
    if (this.locked) throw new MoveError("The admin has locked this room.");
    if (this.members.length >= this.limit) throw new MoveError("This room is full.");
    const member: Member = {
      id: randomUUID().slice(0, 8),
      token: randomUUID(),
      name: this.freeName(name),
      offlineSince: null,
      back: true,
      team: null,
      style: toStyle(style),
      bot: false,
    };
    this.styles[member.id] = member.style;
    this.members.push(member);
    if (this.members.length === 1) this.adminId = member.id;
    return member;
  }

  /** Turns this into a private room: you against the computer. */
  addBot(level: unknown): void {
    const bot = this.join("Bot", "racer");
    bot.bot = true;
    this.botLevel = toLevel(level);
    this.locked = true;
  }

  byToken(token: unknown): Member | undefined {
    return this.members.find((m) => m.token === token);
  }

  setOnline(memberId: string, online: boolean, now: number): void {
    const member = this.members.find((m) => m.id === memberId);
    if (!member) return;
    member.offlineSince = online ? null : now;
    if (this.game?.current.id === memberId) this.offlineEnds = online ? null : this.clockNow(now) + GRACE_MS;
    // Against the bot nobody else is waiting, so the game simply waits for you.
    if (this.botLevel && this.game) {
      if (!online && this.pausedAt === null) {
        this.pausedAt = now;
        this.pausedForYou = true;
      } else if (online && this.pausedForYou) {
        this.resume(now);
      }
    }
  }

  /** Someone pressed Exit, was kicked, or was offline too long. */
  leave(memberId: string, now: number): void {
    this.game?.removePlayer(memberId);
    this.members = this.members.filter((m) => m.id !== memberId);
    if (this.adminId === memberId) this.passAdminOn();
    this.afterMove(now);
  }

  private passAdminOn(): void {
    const people = this.members.filter((m) => !m.bot);
    const next = people.find((m) => m.offlineSince === null && m.id !== this.adminId) ?? people[0];
    this.adminId = next?.id ?? "";
  }

  private freeName(raw: unknown): string {
    const name = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 16);
    if (!name) throw new MoveError("Enter your name first.");
    const taken = new Set(this.members.map((m) => m.name.toLowerCase()));
    let free = name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} ${n}`;
    return free;
  }

  private get limit(): number {
    return Math.min(this.maxPlayers, maxPlayers(this.settings.startingCards));
  }

  // --------------------------------------------------------------- actions

  act(memberId: string, action: Action, now: number): void {
    const me = this.member(memberId);
    if (ADMIN_ONLY.has(action.type) && memberId !== this.adminId) {
      throw new MoveError("Only the admin can do that.");
    }

    switch (action.type) {
      case "playAgain":
        me.back = true;
        return;
      case "team":
        this.requireLobby();
        me.team = Number.isInteger(action.team) && action.team! >= 0 && action.team! < 5 ? action.team : null;
        return;
      case "style":
        me.style = toStyle(action.style);
        this.styles[me.id] = me.style;
        return;
      case "settings":
        this.requireLobby();
        this.settings = mergeSettings(this.settings, action.settings);
        return;
      case "maxPlayers":
        this.requireLobby();
        if (!Number.isInteger(action.value) || action.value < MIN_PLAYERS || action.value > ROOM_MAX) {
          throw new MoveError(`Max players must be ${MIN_PLAYERS} to ${ROOM_MAX}.`);
        }
        this.maxPlayers = action.value;
        return;
      case "botLevel":
        this.requireLobby();
        if (!this.botLevel) throw new MoveError("There's no bot in this room.");
        this.botLevel = toLevel(action.level);
        return;
      case "lock":
        if (this.botLevel) throw new MoveError("This room is just for you and the bot.");
        this.locked = action.locked === true;
        return;
      case "randomTeams": {
        this.requireLobby();
        const ready = this.ready;
        if (!this.settings.teamSize) throw new MoveError("Turn on Team Mode first.");
        const problem = settingsProblem(this.settings, ready.length);
        if (problem) throw new MoveError(problem);
        const count = ready.length / this.settings.teamSize;
        shuffled(ready, secureRng).forEach((m, i) => (m.team = i % count));
        return;
      }
      case "start":
        return this.start(now);
      case "kick":
        if (action.target === memberId) throw new MoveError("Use Exit to leave the room.");
        if (this.member(action.target).bot) throw new MoveError("You can't remove the bot.");
        return this.leave(this.member(action.target).id, now);
      case "makeAdmin": {
        const target = this.member(action.target);
        if (target.bot) throw new MoveError("The bot can't be admin.");
        if (target.offlineSince !== null) throw new MoveError("That player is offline.");
        this.adminId = target.id;
        return;
      }
      case "pause":
        this.requireGame();
        this.pausedAt ??= now;
        return;
      case "resume":
        return this.resume(now);
      case "endGame": // no winner: everyone goes straight back to the room
        this.requireGame();
        this.stopGame();
        for (const m of this.members) m.back = true;
        return;
    }

    // Everything below is a move in the game.
    const game = this.requireGame();
    if (this.pausedAt !== null) throw new MoveError("The game is paused.");
    switch (action.type) {
      case "play": game.play(memberId, action.cardId, pickChoice(action)); break;
      case "choose": game.choose(memberId, pickChoice(action)); break;
      case "draw": game.draw(memberId); break;
      case "pass": game.pass(memberId); break;
      case "uno": game.callUno(memberId); break;
      case "catch": game.catchUno(memberId, action.target); break;
      default: throw new MoveError("Unknown action.");
    }
    this.afterMove(now);
  }

  private member(id: string): Member {
    const member = this.members.find((m) => m.id === id);
    if (!member) throw new MoveError("That player isn't in this room.");
    return member;
  }

  private requireLobby(): void {
    if (this.game) throw new MoveError("Rules are locked until this game ends.");
  }

  private requireGame(): Game {
    if (!this.game) throw new MoveError("No game is being played.");
    return this.game;
  }

  // -------------------------------------------------------------- starting

  /** Who will be in the next game: online, and not still on the results screen. */
  private get ready(): Member[] {
    return this.members.filter((m) => m.back && m.offlineSince === null);
  }

  private startProblem(): string | null {
    const ready = this.ready;
    const problem = settingsProblem(this.settings, ready.length);
    if (problem || !this.settings.teamSize) return problem;
    const count = ready.length / this.settings.teamSize;
    for (let t = 0; t < count; t++) {
      if (ready.filter((m) => m.team === t).length > this.settings.teamSize) {
        return `Team ${"ABCDE"[t]} has too many players.`;
      }
    }
    return null;
  }

  private start(now: number): void {
    this.requireLobby();
    const problem = this.startProblem();
    if (problem) throw new MoveError(problem);
    const ready = this.ready;

    const size = this.settings.teamSize;
    if (size) {
      // Anyone who didn't pick a team gets a random free place.
      const count = ready.length / size;
      const places = shuffled(Array.from({ length: count }, (_, t) =>
        Array<number>(size - ready.filter((m) => m.team === t).length).fill(t)).flat(), secureRng);
      for (const m of ready) if (m.team === null || m.team >= count) m.team = places.pop()!;
    }

    this.game = new Game(
      ready.map((m) => (size ? { id: m.id, name: m.name, team: m.team! } : { id: m.id, name: m.name })),
      this.settings,
      this.lastWinner ? { lastWinner: this.lastWinner } : {},
    );
    this.gameNumber++;
    for (const m of this.members) m.back = true;
    this.results = null;
    this.pausedAt = null;
    this.timeUpSent = false;
    this.seenTurn = 0;
    this.gameEnds = this.settings.timer === "infinite"
      ? Infinity
      : now + gameMinutes(ready.length, this.settings.startingCards) * 60_000;
    this.afterMove(now);
  }

  private stopGame(): void {
    this.game = null;
    this.pausedAt = null;
    this.pausedForYou = false;
    this.botStep = "";
    this.botWatching = null;
    this.botCatchesAt = Infinity;
  }

  // ---------------------------------------------------------------- clocks

  /** Runs after every move: ends the game or restarts the turn clock. */
  private afterMove(now: number): void {
    const game = this.game;
    if (!game) return;

    if (game.phase === "over") {
      this.results = {
        result: game.result!,
        names: Object.fromEntries(game.players.map((p) => [p.id, p.name])),
        teams: Object.fromEntries(game.players.map((p) => [p.id, p.team])),
        styles: { ...this.styles },
      };
      this.lastWinner = game.result!.winners[0];
      this.stopGame();
      for (const m of this.members) m.back = m.bot; // the bot is always ready for more
      return;
    }

    const t = this.clockNow(now);
    const infinite = this.settings.timer === "infinite";
    if (game.turnNumber !== this.seenTurn) {
      this.seenTurn = game.turnNumber;
      this.turnEnds = infinite ? Infinity : t + TURN_MS;
      const current = this.members.find((m) => m.id === game.current.id);
      this.offlineEnds = !current || current.offlineSince !== null ? t + GRACE_MS : null;
    } else if (game.phase !== this.seenPhase && game.phase !== "turn") {
      this.turnEnds = Math.max(this.turnEnds, t + GRACE_MS); // time to look at the new card or pick
    }
    this.seenPhase = game.phase;
  }

  /** While paused, the clocks stand still at the moment of pausing. */
  private clockNow(now: number): number {
    return this.pausedAt ?? now;
  }

  private resume(now: number): void {
    this.requireGame();
    if (this.pausedAt === null) return;
    const away = now - this.pausedAt;
    this.turnEnds += away;
    this.gameEnds += away;
    if (this.offlineEnds !== null) this.offlineEnds += away;
    this.pausedAt = null;
    this.pausedForYou = false;
    if (this.botMovesAt) this.botMovesAt += away;
    this.botCatchesAt += away;
  }

  /** Lets the computer think for a moment, then make one move. */
  private runBot(now: number): boolean {
    const game = this.game, bot = this.members.find((m) => m.bot), level = this.botLevel;
    if (!game || !bot || !level) return false;
    const chance = (percent: number) => secureRng(100) < percent;

    // Did someone else forget to press UNO? It decides once whether it noticed.
    if (game.catchable !== this.botWatching) {
      this.botWatching = game.catchable;
      const noticed = this.botWatching !== null && this.botWatching !== bot.id && chance(CATCHES[level]);
      this.botCatchesAt = noticed ? now + 900 + secureRng(700) : Infinity;
    }
    if (now >= this.botCatchesAt && game.catchable) {
      game.catchUno(bot.id, game.catchable);
      this.botCatchesAt = Infinity;
      this.botStep = ""; // think again after that
      this.afterMove(now);
      return true;
    }

    if (game.current.id !== bot.id || this.botCatchesAt !== Infinity) return false;
    const view = game.viewFor(bot.id);
    const step = `${game.turnNumber} ${view.phase} ${view.needsTarget} ${this.gameNumber}`;
    if (step !== this.botStep) {
      this.botStep = step;
      this.botMovesAt = now + (view.phase === "turn" ? 1100 + secureRng(1100) : 700 + secureRng(600));
      return false;
    }
    if (now < this.botMovesAt) return false;
    const move = decide(view, bot.id, level, this.settings, game.events, secureRng);
    try {
      if (move.type === "play" && view.hand.length === 2 && !chance(FORGETS[level])) game.callUno(bot.id);
      this.act(bot.id, move, now);
    } catch (error) {
      // Should never happen. If it does, the game carries on as if the bot ran out of time.
      console.error("Bot move refused:", error);
      game.timeout();
      this.afterMove(now);
    }
    return true;
  }

  /** The server calls this a few times a second. Returns true if anything changed. */
  tick(now: number): boolean {
    let changed = false;

    // People who have been gone too long (players still in the game keep their place).
    for (const m of [...this.members]) {
      if (m.offlineSince === null || now - m.offlineSince < OFFLINE_LIMIT_MS) continue;
      if (m.id === this.adminId && this.members.some((o) => o.offlineSince === null && !o.bot)) {
        this.passAdminOn();
        changed = true;
      }
      if (!this.game?.active.some((p) => p.id === m.id)) {
        this.leave(m.id, now);
        changed = true;
      }
    }

    if (this.game && this.pausedAt === null) {
      if (now >= this.gameEnds && !this.timeUpSent) {
        this.timeUpSent = true;
        this.game.gameTimeUp();
        changed = true;
      }
      if (now >= Math.min(this.turnEnds, this.offlineEnds ?? Infinity)) {
        this.game.timeout();
        // Same turn can continue only if nothing ended it; never let a clock fire twice.
        this.afterMove(now);
        changed = true;
      }
      if (this.game && this.runBot(now)) changed = true;
    }
    return changed;
  }

  /** True when the server can throw this room away. */
  isDead(now: number): boolean {
    const people = this.members.filter((m) => !m.bot);
    if (people.length === 0) return true;
    if (people.some((m) => m.offlineSince === null)) {
      this.emptySince = null;
      return false;
    }
    this.emptySince ??= now;
    return now - this.emptySince > EMPTY_ROOM_MS;
  }

  // ---------------------------------------------------------- what people see

  viewFor(memberId: string, now: number) {
    const me = this.member(memberId);
    const t = this.clockNow(now);
    const left = (end: number) => (end === Infinity ? null : Math.max(0, Math.round(end - t)));
    const game = this.game;
    return {
      type: "state" as const,
      screen: game ? ("game" as const) : me.back ? ("lobby" as const) : ("results" as const),
      code: this.code,
      you: memberId,
      admin: this.adminId,
      locked: this.locked,
      botLevel: this.botLevel,
      maxPlayers: this.maxPlayers,
      limit: this.limit,
      settings: this.settings,
      members: this.members.map((m) => ({
        id: m.id, name: m.name, online: m.offlineSince === null, back: m.back, team: m.team, style: m.style, bot: m.bot,
      })),
      teamSizes: teamSizesFor(this.ready.length),
      startProblem: game ? null : this.startProblem(),
      results: this.results,
      paused: this.pausedAt !== null,
      turnMs: game ? left(Math.min(this.turnEnds, this.offlineEnds ?? Infinity)) : null,
      gameMs: game ? left(this.gameEnds) : null,
      game: game?.viewFor(memberId) ?? null,
      styles: this.styles,
      gameNumber: this.gameNumber,
      log: game?.events.slice(-20) ?? [],
      /** How many things have happened so far, so the screen can tell which are new. */
      logEnd: game?.events.length ?? 0,
    };
  }
}

export type RoomView = ReturnType<Room["viewFor"]>;

function toLevel(level: unknown): BotLevel {
  return BOT_LEVELS.find((l) => l === level) ?? "normal";
}

function toStyle(style: unknown): NameStyle {
  return NAME_STYLES.find((s) => s === style) ?? "comic";
}

function pickChoice(a: { color?: Choice["color"]; target?: string }): Choice {
  const choice: Choice = {};
  if (a.color !== undefined) choice.color = a.color;
  if (a.target !== undefined) choice.target = a.target;
  return choice;
}

/** Takes only known settings with allowed values. Anything else is refused. */
function mergeSettings(old: Settings, patch: unknown): Settings {
  const next = structuredClone(old) as unknown as Record<string, unknown>;
  const allowed: Record<string, readonly unknown[]> = {
    startingCards: [7, 8, 9, 10],
    stacking: ["off", "two", "all"],
    drawRule: ["one", "untilPlayable"],
    wildDraw: ["strict", "anytime"],
    gameEnds: ["first", "podium"],
    timer: ["default", "infinite"],
    whoStarts: ["random", "lastWinner"],
    teamSize: [null, 2, 3, 4, 5],
    teammatesSeeCards: [true, false],
  };
  for (const [key, value] of Object.entries((patch ?? {}) as Record<string, unknown>)) {
    if (key === "specials") {
      const specials = next.specials as Record<string, boolean>;
      for (const [name, on] of Object.entries((value ?? {}) as Record<string, unknown>)) {
        if (!Object.hasOwn(specials, name) || typeof on !== "boolean") throw new MoveError("Unknown special card.");
        specials[name] = on;
      }
    } else if (Object.hasOwn(allowed, key) && allowed[key]!.includes(value)) {
      next[key] = value;
    } else {
      throw new MoveError("That setting isn't allowed.");
    }
  }
  return next as unknown as Settings;
}
