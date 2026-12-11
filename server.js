const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const {
  COLORS, createGame, applyRoll, applyMove, getLegalMoves, chooseAIMove,
  nextActiveTurn, advanceTurn
} = require("./game");

/*
Socket events:
  create   - create a room and seat the host
  join     - join a room or reclaim a seat using the secret token
  start    - host starts a game (2+ seats, computer seats allowed)
  roll     - request a server-generated stick roll
  move     - request moving a goti by gotiIndex
  state    - server broadcasts the full room/game snapshot
  error    - server sends a readable action error to one client
  reaction - broadcast a short emoji reaction to the room
*/
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
const PORT = process.env.PORT || 3000;
const rooms = new Map();
let randomQueueRoom = null;
const TURN_MS = 45_000;
const EMPTY_ROOM_MS = 10 * 60_000;
const TAKEOVER_MS = 60_000;
const AI_DELAY_MS = 4800;
const AI_MOVE_DELAY_MS = 1400;
const REACTIONS = new Set(["👏", "😂", "😮", "❤️", "🔥", "🎉"]);

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.json({ ok: true, rooms: rooms.size }));

// Local developer-only automated test panel. Disabled in production.
if (process.env.NODE_ENV !== "production") {
  app.get("/__dev/ai-tests", (_req, res) => res.sendFile(path.join(__dirname, "test", "ai-test-runner.html")));
  app.post("/__dev/ai-tests/run", (_req, res) => {
    const { spawn } = require("child_process");
    const testFiles = require("fs").readdirSync(path.join(__dirname, "test")).filter(name => name.endsWith(".test.js")).map(name => path.join("test", name));
    const child = spawn(process.execPath, ["--test", ...testFiles], { cwd: __dirname });
    let output = "";
    child.stdout.on("data", chunk => output += chunk.toString());
    child.stderr.on("data", chunk => output += chunk.toString());
    child.on("close", code => res.status(code === 0 ? 200 : 500).json({ ok: code === 0, output }));
  });
}

function code4() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do { code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(""); }
  while (rooms.has(code));
  return code;
}
function token() {
  return require("crypto").randomBytes(24).toString("hex");
}
function safeRoom(room, viewerSocketId = null) {
  // Never broadcast secret reconnect tokens to other players.
  const publicGame = room.game ? {
    ...room.game,
    players: room.game.players.map(p => {
      const { token: _secret, ...publicPlayer } = p;
      return publicPlayer;
    })
  } : null;
  return {
    code: room.code,
    hostToken: undefined,
    started: !!room.game,
    game: publicGame,
    seats: room.seats.map((s, i) => s ? {
      index: i, name: s.name, color: COLORS[i].color, colorName: COLORS[i].name,
      computer: !!s.computer, connected: !!s.socketId, local: !!viewerSocketId && s.socketId === viewerSocketId, isHost: s.token === room.hostToken
    } : { index: i, name: null, color: COLORS[i].color, colorName: COLORS[i].name,
      computer: false, connected: false, local: false, isHost: false }),
    turnDeadline: room.turnDeadline,
    reaction: room.reaction,
    computerMode: !!room.computerMode,
    teamMode: !!room.teamMode
  };
}
function broadcast(room) {
  // Send a per-connection snapshot so same-device local human seats can be
  // distinguished from humans playing on other devices.
  const recipients = new Set(room.seats.filter(Boolean).map(seat => seat.socketId).filter(Boolean));
  for (const socketId of recipients) io.to(socketId).emit("state", safeRoom(room, socketId));
}
function sendError(socket, message) { socket.emit("error", { message }); }
function findSeatByToken(room, secret) {
  return room.seats.findIndex(s => s && s.token === secret);
}
function cancelTimers(room) {
  if (room.turnTimer) clearTimeout(room.turnTimer);
  if (room.aiTimer) clearTimeout(room.aiTimer);
  room.turnTimer = null; room.aiTimer = null;
}
function updateHost(room) {
  const current = room.seats.find(s => s && s.token === room.hostToken && s.socketId);
  if (current) return;
  const next = room.seats.find(s => s && s.socketId && !s.computer);
  if (next) room.hostToken = next.token;
}
function emitRoomError(room, message) {
  if (room) io.to(room.code).emit("notice", { message });
}
function startTurnTimer(room) {
  if (!room.game || room.game.finished) return;
  if (room.turnTimer) clearTimeout(room.turnTimer);
  room.turnDeadline = Date.now() + TURN_MS;
  room.turnTimer = setTimeout(() => timeoutTurn(room.code), TURN_MS);
}
function afterAction(room) {
  if (room.game && !room.game.finished) {
    startTurnTimer(room);
    scheduleAI(room);
  } else {
    cancelTimers(room);
    room.turnDeadline = null;
  }
  broadcast(room);
}
function isComputerTurn(room) {
  if (!room.game) return false;
  const seat = room.seats[room.game.turn];
  return !!(seat && seat.computer && !room.game.finished);
}
function scheduleAI(room) {
  if (!isComputerTurn(room)) return;
  if (room.aiTimer) clearTimeout(room.aiTimer);
  room.aiTimer = setTimeout(() => {
    if (!rooms.has(room.code) || !room.game || room.game.finished || !isComputerTurn(room)) return;
    runComputerTurn(room);
  }, AI_DELAY_MS);
}
function runComputerTurn(room) {
  const idx = room.game.turn;
  try {
    if (!room.game.pendingRoll) {
      const result = applyRoll(room.game, idx);
      // Let everyone see the stick result before the computer chooses/moves.
      broadcast(room);
      if (!result.legalMoves.length) { afterAction(room); return; }
      room.aiTimer = setTimeout(() => {
        if (!rooms.has(room.code) || !room.game || room.game.finished || room.game.turn !== idx || !room.game.pendingRoll) return;
        try {
          const legal = getLegalMoves(room.game, idx, room.game.pendingRoll);
          if (legal.length) applyMove(room.game, idx, chooseAIMove(room.game, idx, legal));
          afterAction(room);
        } catch (e) { emitRoomError(room, e.message); afterAction(room); }
      }, AI_MOVE_DELAY_MS);
      return;
    }
    const legal = getLegalMoves(room.game, idx, room.game.pendingRoll);
    if (legal.length) applyMove(room.game, idx, chooseAIMove(room.game, idx, legal));
    afterAction(room);
  } catch (e) {
    emitRoomError(room, e.message);
    afterAction(room);
  }
}
function timeoutTurn(code) {
  const room = rooms.get(code);
  if (!room || !room.game || room.game.finished) return;
  const idx = room.game.turn;
  const seat = room.seats[idx];
  if (!seat) return;

  // Only server-controlled computer seats may make automatic moves.
  // A human timeout passes the turn; it never moves that player's pieces.
  if (!seat.computer) {
    room.game.pendingRoll = null;
    room.game.legalMoves = [];
    room.game.lastAction = `${room.game.players[idx].name}'s time ran out. Turn passed.`;
    advanceTurn(room.game, idx);
    afterAction(room);
    return;
  }

  try {
    if (!room.game.pendingRoll) {
      const result = applyRoll(room.game, idx);
      if (result.legalMoves.length) {
        applyMove(room.game, idx, chooseAIMove(room.game, idx, result.legalMoves));
        room.game.lastAction += " (automatic computer move after timeout)";
      } else {
        room.game.lastAction += " (automatic computer pass after timeout)";
        advanceTurn(room.game, idx);
      }
    } else {
      const legal = getLegalMoves(room.game, idx, room.game.pendingRoll);
      if (legal.length) applyMove(room.game, idx, chooseAIMove(room.game, idx, legal));
      else { room.game.pendingRoll = null; advanceTurn(room.game, idx); }
    }
    afterAction(room);
  } catch (e) {
    emitRoomError(room, e.message);
    afterAction(room);
  }
}

function roomForSocket(socket) {
  const code = socket.data.roomCode;
  return code ? rooms.get(code) : null;
}
function actionRateOK(socket) {
  const now = Date.now();
  const times = (socket.data.actionTimes || []).filter(t => now - t < 1000);
  if (times.length >= 5) { socket.data.actionTimes = times; return false; }
  times.push(now); socket.data.actionTimes = times; return true;
}
function getHumanSeat(room, socket) {
  const idx = room.game?.turn;
  const seat = Number.isInteger(idx) ? room.seats[idx] : null;
  if (!seat || seat.computer || seat.socketId !== socket.id || room.game.players[idx]?.active === false)
    throw new Error("It is not your turn.");
  return idx;
}
function makeRoom(socket, name, playerCount = 4) {
  const code = code4();
  const secret = token();
  const room = {
    code, hostToken: secret, maxPlayers: Math.max(2, Math.min(4, Number(playerCount) || 4)), seats: [null, null, null, null],
    game: null, turnDeadline: null, turnTimer: null, aiTimer: null,
    emptyTimer: null, reaction: null, reactionTimer: null
  };
  room.seats[0] = { token: secret, name: cleanName(name), socketId: socket.id, computer: false, disconnectedAt: null, localGroupId: `local-${secret}`, localGroupIndex: 0 };
  rooms.set(code, room);
  socket.data.roomCode = code; socket.data.token = secret;
  socket.join(code);
  socket.emit("identity", { token: secret, room: code, seat: 0 });
  broadcast(room);
  return room;
}
function cleanName(value) {
  const name = String(value || "").trim().replace(/[<>]/g, "").slice(0, 18);
  return name || "Player";
}
function tryDeleteRoom(room) {
  if (room.seats.some(s => s && s.socketId)) return;
  if (room.emptyTimer) clearTimeout(room.emptyTimer);
  room.emptyTimer = setTimeout(() => {
    if (!room.seats.some(s => s && s.socketId) && rooms.get(room.code) === room) {
      cancelTimers(room);
      rooms.delete(room.code);
    }
  }, EMPTY_ROOM_MS);
}
function takeoverAfterDisconnect(room, idx) {
  const seat = room.seats[idx];
  if (!seat || seat.computer) return;
  seat.takeoverTimer = setTimeout(() => {
    const current = room.seats[idx];
    if (current && !current.socketId && !current.computer && current.disconnectedAt) {
      current.computer = true;
      current.name = `${COLORS[idx].name} Computer`;
      current.disconnectedAt = null;
      current.takeoverTimer = null;
      broadcast(room);
      if (room.game && room.game.turn === idx) scheduleAI(room);
    }
  }, TAKEOVER_MS);
}

io.on("connection", socket => {
  socket.on("create", payload => {
    if (!actionRateOK(socket)) return sendError(socket, "Slow down and try again.");
    try {
      const room = makeRoom(socket, payload && payload.name, payload && payload.playerCount);
      socket.emit("created", { code: room.code, token: socket.data.token, seat: 0 });
    } catch (e) { sendError(socket, e.message); }
  });


  socket.on("play-random", payload => {
    if (!actionRateOK(socket)) return sendError(socket, "Slow down and try again.");
    try {
      let room = randomQueueRoom ? rooms.get(randomQueueRoom) : null;
      if (!room || room.game || !room.seats[0] || !room.seats[0].socketId || room.seats[1]) {
        room = makeRoom(socket, payload && payload.name);
        randomQueueRoom = room.code;
        socket.emit("notice", { message: "Looking for a random player. Keep this page open…" });
        return;
      }
      const newToken = token();
      room.seats[1] = { token: newToken, name: cleanName(payload && payload.name), socketId: socket.id, computer: false, disconnectedAt: null };
      socket.data.token = newToken; socket.data.roomCode = room.code; socket.join(room.code);
      socket.emit("identity", { token: newToken, room: room.code, seat: 1 });
      randomQueueRoom = null;
      const gameSeats = room.seats.map((seat, i) => seat ? { name: seat.name, token: seat.token, computer: false, active: true } : { name: `${COLORS[i].name} (empty)`, token: null, computer: false, active: false });
      room.game = createGame(gameSeats);
      room.game.lastAction = "Random match found! Roll the dice.";
      afterAction(room);
    } catch (e) { sendError(socket, e.message); }
  });

  socket.on("play-computer", payload => {
    if (!actionRateOK(socket)) return sendError(socket, "Slow down and try again.");
    try {
      const total = Math.max(2, Math.min(4, Number(payload && payload.playerCount) || 4));
      const computers = Math.max(0, Math.min(total - 1, Number(payload && payload.computerCount) || 0));
      const humanCount = total - computers;
      let humanColors = Array.isArray(payload && payload.colorIndexes)
        ? payload.colorIndexes.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < 4)
        : [Math.max(0, Math.min(3, Number(payload && payload.colorIndex) || 0))];
      humanColors = [...new Set(humanColors)];
      for (let i = 0; humanColors.length < humanCount && i < 4; i++) if (!humanColors.includes(i)) humanColors.push(i);
      if (humanColors.length !== humanCount) throw new Error(`Choose ${humanCount} different player colours.`);

      const room = makeRoom(socket, payload && payload.name, total);
      room.fillComputers = true;
      room.computerMode = true;
      room.teamMode = !!(payload && payload.teamMode);
      if (room.teamMode && (total !== 4 || computers !== 2 || humanCount !== 2 || humanColors.length !== 2 || !((humanColors.includes(0) && humanColors.includes(2)) || (humanColors.includes(1) && humanColors.includes(3))))) { throw new Error("Team Play requires one complete partner pair and two computer opponents."); }
      const primaryHuman = room.seats[0];
      const baseName = cleanName(payload && payload.name);
      const groupId = primaryHuman.localGroupId;
      room.seats = [null, null, null, null];
      humanColors.forEach((colorIndex, humanIndex) => {
        const humanSeat = humanIndex === 0 ? primaryHuman : {
          token: token(), name: `${baseName} (Player ${humanIndex + 1})`, socketId: socket.id,
          computer: false, disconnectedAt: null, localGroupId: groupId, localGroupIndex: humanIndex
        };
        humanSeat.socketId = socket.id;
        humanSeat.computer = false;
        humanSeat.localGroupId = groupId;
        humanSeat.localGroupIndex = humanIndex;
        if (humanIndex === 0) humanSeat.name = baseName;
        room.seats[colorIndex] = humanSeat;
      });
      let added = 0;
      for (let i = 0; i < 4 && added < computers; i++) {
        if (humanColors.includes(i)) continue;
        room.seats[i] = { token: `computer-${room.code}-${i}`, name: `${COLORS[i].name} Computer`, socketId: null, computer: true, disconnectedAt: null };
        added++;
      }
      socket.emit("identity", { token: primaryHuman.token, room: room.code, seat: humanColors[0] });
      const gameSeats = room.seats.map(seat => seat ? ({ name: seat.name, token: seat.token, computer: !!seat.computer, active: true }) : ({ name: "Empty", token: null, computer: false, active: false }));
      room.game = createGame(gameSeats);
      room.game.teamMode = room.teamMode;
      room.game.turn = humanColors[0];
      room.game.lastAction = "Game started. Local players and computer opponents are ready! Roll the dice.";
      afterAction(room);
    } catch (e) { sendError(socket, e.message); }
  });

  socket.on("join", payload => {
    if (!actionRateOK(socket)) return sendError(socket, "Slow down and try again.");
    const code = String(payload && payload.code || "").trim().toUpperCase();
    const name = cleanName(payload && payload.name);
    const secret = payload && payload.token;
    const room = rooms.get(code);
    if (!room) return sendError(socket, "Room not found. Check the code and try again.");
    if (room.emptyTimer) { clearTimeout(room.emptyTimer); room.emptyTimer = null; }
    try {
      let idx = secret ? findSeatByToken(room, secret) : -1;
      if (idx >= 0) {
        const seat = room.seats[idx];
        const groupId = seat.localGroupId;
        const restore = room.seats.map((s, i) => ({ s, i })).filter(({s,i}) => s && (i === idx || (groupId && s.localGroupId === groupId)));
        for (const {s,i} of restore) {
          if (s.takeoverTimer) clearTimeout(s.takeoverTimer);
          s.socketId = socket.id;
          s.disconnectedAt = null;
          s.computer = false;
          if (s.name.endsWith(" Computer")) s.name = s.localGroupIndex ? `${name} (Player ${s.localGroupIndex + 1})` : name;
        }
        socket.data.token = secret;
        socket.data.roomCode = code;
        socket.join(code);
        socket.emit("identity", { token: secret, room: code, seat: idx });
        broadcast(room);
        if (room.game && room.game.turn >= 0 && room.seats[room.game.turn]?.socketId === socket.id) startTurnTimer(room);
        return;
      }
      if (room.game) return sendError(socket, "This game has already started. Rejoin with your saved player token.");
      idx = room.seats.findIndex((s, i) => i < (room.maxPlayers || 4) && !s);
      if (idx < 0) return sendError(socket, "This room is full.");
      const newToken = token();
      room.seats[idx] = { token: newToken, name, socketId: socket.id, computer: false, disconnectedAt: null };
      socket.data.token = newToken;
      socket.data.roomCode = code;
      socket.join(code);
      socket.emit("identity", { token: newToken, room: code, seat: idx });
      broadcast(room);
    } catch (e) { sendError(socket, e.message); }
  });

  socket.on("start", () => {
    if (!actionRateOK(socket)) return sendError(socket, "Slow down and try again.");
    const room = roomForSocket(socket);
    if (!room) return sendError(socket, "Join a room first.");
    const idx = findSeatByToken(room, socket.data.token);
    if (room.seats[idx]?.token !== room.hostToken) return sendError(socket, "Only the host can start the game.");
    if (room.game) return sendError(socket, "The game has already started.");
    const occupied = room.seats.filter(Boolean).length;
    if (occupied < 2) return sendError(socket, "At least 2 players are needed.");
    const seats = room.seats.map((s, i) => i < (room.maxPlayers || 4) ? (s || {
      token: `computer-${room.code}-${i}`, name: `${COLORS[i].name} Computer`,
      socketId: null, computer: true, disconnectedAt: null
    }) : null);
    // Keep empty seats empty unless host explicitly filled them with computers.
    if (room.fillComputers) {
      room.seats = seats;
    } else {
      room.seats = room.seats.map(s => s ? s : null);
    }
    const gameSeats = room.seats.map((s, i) => s ? {
      name: s.name, token: s.token, computer: !!s.computer, active: true
    } : { name: `${COLORS[i].name} (empty)`, token: null, computer: false, active: false });
    room.game = createGame(gameSeats);
    // If seat 0 is empty, start at the first active seat.
    if (!room.game.players[0].active) room.game.turn = nextActiveTurn(room.game, 3);
    room.game.lastAction = "Game started. Roll the sticks!";
    afterAction(room);
  });

  socket.on("fill-computers", enabled => {
    const room = roomForSocket(socket);
    if (!room) return sendError(socket, "Join a room first.");
    const idx = findSeatByToken(room, socket.data.token);
    if (room.seats[idx]?.token !== room.hostToken) return sendError(socket, "Only the host can change lobby settings.");
    room.fillComputers = !!enabled;
    if (enabled) {
      room.seats = room.seats.map((s, i) => i < (room.maxPlayers || 4) ? (s || ({
        token: `computer-${room.code}-${i}`, name: `${COLORS[i].name} Computer`,
        socketId: null, computer: true, disconnectedAt: null
      })) : null);
    } else {
      room.seats = room.seats.map(s => s && s.computer && String(s.token).startsWith("computer-") ? null : s);
    }
    broadcast(room);
  });

  socket.on("roll", () => {
    if (!actionRateOK(socket)) return sendError(socket, "Too many actions. Wait a moment.");
    const room = roomForSocket(socket);
    try {
      if (!room || !room.game) throw new Error("The game has not started.");
      const idx = getHumanSeat(room, socket);
      if (idx !== room.game.turn) throw new Error("It is not your turn.");
      const result = applyRoll(room.game, idx);
      if (result.legalMoves.length === 0 || result.cancelled) {
        afterAction(room);
      } else {
        startTurnTimer(room);
        broadcast(room);
      }
    } catch (e) { sendError(socket, e.message); }
  });

  socket.on("move", payload => {
    if (!actionRateOK(socket)) return sendError(socket, "Too many actions. Wait a moment.");
    const room = roomForSocket(socket);
    try {
      if (!room || !room.game) throw new Error("The game has not started.");
      const idx = getHumanSeat(room, socket);
      if (idx !== room.game.turn) throw new Error("It is not your turn.");
      const gotiIndex = Number(payload && payload.gotiIndex);
      const ownerIndex = room.teamMode ? Number(payload && payload.ownerIndex) : idx;
      if (!Number.isInteger(gotiIndex) || gotiIndex < 0 || gotiIndex > 3) throw new Error("Invalid goti.");
      applyMove(room.game, idx, room.teamMode ? { ownerIndex, gotiIndex } : gotiIndex);
      afterAction(room);
    } catch (e) { sendError(socket, e.message); }
  });

  socket.on("reaction", emoji => {
    if (!actionRateOK(socket)) return sendError(socket, "Too many reactions. Wait a moment.");
    const room = roomForSocket(socket);
    if (!room || !room.seats.some(s => s && s.socketId === socket.id)) return;
    if (room.seats.some(s => s && s.computer)) return sendError(socket, "Reactions are available in online multiplayer only.");
    if (!REACTIONS.has(emoji)) return sendError(socket, "That reaction is not allowed.");
    const seatIndex = room.seats.findIndex(s => s && s.socketId === socket.id);
    const seat = room.seats[seatIndex];
    room.reaction = { name: seat.name, emoji, seat: seatIndex, at: Date.now() };
    io.to(room.code).emit("reaction", room.reaction);
    if (room.reactionTimer) clearTimeout(room.reactionTimer);
    room.reactionTimer = setTimeout(() => { room.reaction = null; broadcast(room); }, 2400);
  });

  socket.on("restart-computer", () => {
    const room = roomForSocket(socket);
    if (!room || !room.game) return sendError(socket, "No active game found.");
    const idx = findSeatByToken(room, socket.data.token);
    if (!room.computerMode || idx < 0 || room.seats[idx]?.token !== room.hostToken)
      return sendError(socket, "Restart is available only to the host in computer mode.");
    cancelTimers(room);
    const seats = room.seats.map((seat, i) => seat ? {
      name: seat.name, token: seat.token, computer: !!seat.computer, active: true
    } : { name: `${COLORS[i].name} (empty)`, token: null, computer: false, active: false });
    room.game = createGame(seats);
    room.game.turn = idx;
    room.game.lastAction = "Game restarted. Roll the dice!";
    afterAction(room);
  });

  socket.on("leave-game", () => {
    const room = roomForSocket(socket);
    if (!room) { socket.emit("leave-ok"); return; }
    const idx = findSeatByToken(room, socket.data.token);
    if (idx >= 0 && room.seats[idx]?.socketId === socket.id) {
      const groupId = room.seats[idx].localGroupId;
      const removeIndexes = room.seats.map((seat,i)=>seat && seat.socketId===socket.id && (i===idx || (groupId && seat.localGroupId===groupId)) ? i : -1).filter(i=>i>=0);
      for (const seatIndex of removeIndexes) {
        const seat=room.seats[seatIndex];if(seat?.takeoverTimer)clearTimeout(seat.takeoverTimer);
        room.seats[seatIndex]=null;
        if(room.game?.players[seatIndex])room.game.players[seatIndex].active=false;
      }
      if (room.game && removeIndexes.includes(room.game.turn) && !room.game.finished) {
        room.game.pendingRoll = null;room.game.legalMoves = [];
        room.game.turn = nextActiveTurn(room.game, room.game.turn);
      }
      updateHost(room);socket.leave(room.code);socket.data.roomCode=null;socket.data.token=null;
      if (room.seats.some(seat => seat && seat.socketId)) afterAction(room);
      else { cancelTimers(room); broadcast(room); }
      tryDeleteRoom(room);
    }
    socket.emit("leave-ok");
  });

  socket.on("rematch", () => {
    const room = roomForSocket(socket);
    if (!room) return sendError(socket, "Join a room first.");
    const idx = findSeatByToken(room, socket.data.token);
    if (room.seats[idx]?.token !== room.hostToken) return sendError(socket, "Only the host can start a rematch.");
    if (!room.game || !room.game.finished) return sendError(socket, "The current game has not finished.");
    cancelTimers(room);
    const seats = room.seats.map((s, i) => s ? {
      name: s.name, token: s.token, computer: !!s.computer, active: true
    } : { name: `${COLORS[i].name} (empty)`, token: null, computer: false, active: false });
    room.game = createGame(seats);
    if (!room.game.players[0].active) room.game.turn = nextActiveTurn(room.game, 3);
    room.game.lastAction = "Rematch started!";
    afterAction(room);
  });

  socket.on("disconnect", () => {
    const room = roomForSocket(socket);
    if (!room) return;
    const idx = findSeatByToken(room, socket.data.token);
    if (idx >= 0 && room.seats[idx] && room.seats[idx].socketId === socket.id) {
      const groupId = room.seats[idx].localGroupId;
      const disconnected = room.seats.map((seat,i)=>seat && seat.socketId===socket.id && (i===idx || (groupId && seat.localGroupId===groupId)) ? i : -1).filter(i=>i>=0);
      for (const seatIndex of disconnected) {
        const seat=room.seats[seatIndex];seat.socketId=null;seat.disconnectedAt=Date.now();takeoverAfterDisconnect(room,seatIndex);
      }
      updateHost(room);broadcast(room);
    }
    tryDeleteRoom(room);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Chanda server listening on port ${PORT}`);
});
