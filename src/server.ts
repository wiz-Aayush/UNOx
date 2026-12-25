// The server: hands out the web page and keeps a live connection to every player.
import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { MoveError } from "./game.ts";
import { Room, type Action } from "./room.ts";

const PUBLIC = new URL("../public/", import.meta.url);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ"; // no I, L or O: easy to mix up
const MAX_ROOMS = 2000;
const MAX_MESSAGES_PER_SECOND = 30;
const MAX_WRONG_CODES = 15;

interface Seat {
  room: Room;
  memberId: string;
}

export async function startServer(port: number) {
  const rooms = new Map<string, Room>();
  const seats = new Map<WebSocket, Seat>();

  const http = createServer(async (req, res) => {
    // Only plain file names inside public/ (and public/fonts/) can be opened.
    const path = req.url?.split("?")[0] === "/" ? "/index.html" : (req.url?.split("?")[0] ?? "");
    const type = TYPES[extname(path)];
    if (!type || !/^\/(fonts\/)?[a-z0-9-]+\.[a-z0-9]+$/.test(path)) {
      res.writeHead(404).end("Not found");
      return;
    }
    try {
      const file = await readFile(new URL(`.${path}`, PUBLIC));
      const cache = type === "font/woff2" ? "public, max-age=604800" : "no-cache";
      res.writeHead(200, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff" }).end(file);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  const wss = new WebSocketServer({ server: http, maxPayload: 4096 });

  const send = (socket: WebSocket, message: unknown) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  /** Send everyone in the room their own view. */
  const update = (room: Room) => {
    const now = Date.now();
    for (const [socket, seat] of seats) {
      if (seat.room !== room) continue;
      if (room.members.some((m) => m.id === seat.memberId)) {
        send(socket, room.viewFor(seat.memberId, now));
      } else {
        seats.delete(socket);
        send(socket, { type: "left", message: "You were removed from the room." });
      }
    }
  };

  const newCode = () => {
    let code: string;
    do {
      code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    } while (rooms.has(code));
    return code;
  };

  const sit = (socket: WebSocket, room: Room, memberId: string, token: string) => {
    // If this player is already connected somewhere else, the newest one wins.
    for (const [other, seat] of seats) {
      if (seat.room === room && seat.memberId === memberId && other !== socket) {
        seats.delete(other);
        send(other, { type: "left", message: "You opened the game somewhere else." });
      }
    }
    seats.set(socket, { room, memberId });
    room.setOnline(memberId, true, Date.now());
    send(socket, { type: "joined", code: room.code, token });
    update(room);
  };

  const getUp = (socket: WebSocket) => {
    const seat = seats.get(socket);
    if (!seat) return;
    seats.delete(socket);
    seat.room.setOnline(seat.memberId, false, Date.now());
    update(seat.room);
  };

  wss.on("connection", (socket) => {
    let alive = true;
    let wrongCodes = 0;
    let messages = 0;
    const perSecond = setInterval(() => (messages = 0), 1000);
    // Notices dead connections (phone locked, Wi-Fi gone) that never said goodbye.
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 10_000);
    socket.on("pong", () => (alive = true));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      clearInterval(perSecond);
      clearInterval(heartbeat);
      getUp(socket);
    });

    const findRoom = (code: unknown) => {
      const room = rooms.get(String(code ?? "").trim().toUpperCase());
      if (room) return room;
      if (++wrongCodes > MAX_WRONG_CODES) socket.close();
      throw new MoveError("No room has that code.");
    };

    socket.on("message", (data) => {
      if (++messages > MAX_MESSAGES_PER_SECOND) return socket.close();
      try {
        let msg: any;
        try { msg = JSON.parse(String(data)); } catch { throw new MoveError("Bad message."); }
        if (typeof msg !== "object" || msg === null) throw new MoveError("Bad message.");
        const seat = seats.get(socket);

        if (msg.type === "create" || msg.type === "createBot" || msg.type === "join" || msg.type === "rejoin") {
          if (seat) throw new MoveError("You're already in a room.");
          if (msg.type === "create" || msg.type === "createBot") {
            if (rooms.size >= MAX_ROOMS) throw new MoveError("The server is full. Try again later.");
            const room = new Room(newCode());
            const member = room.join(msg.name, msg.style); // may refuse the name, so save the room after
            if (msg.type === "createBot") room.addBot(msg.level);
            rooms.set(room.code, room);
            return sit(socket, room, member.id, member.token);
          }
          if (msg.type === "join") {
            const room = findRoom(msg.code);
            const member = room.join(msg.name, msg.style);
            return sit(socket, room, member.id, member.token);
          }
          const room = rooms.get(String(msg.code));
          const member = room?.byToken(msg.token);
          if (!room || !member) return send(socket, { type: "left", message: "That room is gone, or you lost your place in it." });
          return sit(socket, room, member.id, member.token);
        }

        if (!seat) throw new MoveError("Join a room first.");
        if (msg.type === "exit") {
          seats.delete(socket);
          seat.room.leave(seat.memberId, Date.now());
          send(socket, { type: "left", message: "" });
        } else {
          seat.room.act(seat.memberId, msg as Action, Date.now());
        }
        update(seat.room);
      } catch (error) {
        if (!(error instanceof MoveError)) console.error(error);
        send(socket, { type: "error", message: error instanceof MoveError ? error.message : "Something went wrong." });
      }
    });
  });

  const clock = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      try {
        if (room.tick(now)) update(room);
      } catch (error) {
        console.error(`Room ${code}:`, error);
      }
      if (room.isDead(now)) rooms.delete(code);
    }
  }, 200);

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    wss.once("error", reject);
    http.listen(port, () => resolve());
  });

  return {
    port: (http.address() as AddressInfo).port,
    rooms,
    close: () => {
      clearInterval(clock);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      return new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
