// Shared Chanda rules. The server imports this module and is the authority
// for dice, legal moves, captures, tod, turns, and winning.
const COLORS = [
  { id: "laal", name: "Laal", color: "#c9473d", seat: 0 },
  { id: "hara", name: "Hara", color: "#39865b", seat: 1 },
  { id: "peela", name: "Peela", color: "#d6a629", seat: 2 },
  { id: "neela", name: "Neela", color: "#3976b9", seat: 3 }
];

const CENTER = { r: 2, c: 2 };

// Outer route starts at the bottom player's chita and moves to that player's RIGHT.
// Rotating the route for each seat preserves right-hand movement for all players.
const BASE_OUTER = [
  [4,2], [4,3], [4,4], [3,4], [2,4], [1,4], [0,4], [0,3],
  [0,2], [0,1], [0,0], [1,0], [2,0], [3,0], [4,0], [4,1]
];

// Inner route starts at the bottom player's left-side entry and continues rightward.
// Rotate this list for the other seats.
const BASE_INNER = [
  // Preserve the previously approved inner-loop direction:
  // enter from the left-side entry, go straight for three cells,
  // turn right, follow the lower edge, and finish at Ghar.
  [3,1], [2,1], [1,1], [1,2], [1,3], [2,3], [3,3], [3,2]
];

function rotatePoint([r, c], turns) {
  let p = [r, c];
  for (let i = 0; i < turns; i++) p = [p[1], 4 - p[0]];
  return p;
}
function key(p) { return `${p[0]},${p[1]}`; }
function point(p) { return { r: p[0], c: p[1] }; }

const ROUTES = COLORS.map(player => {
  const turns = player.seat; // seat 0 is bottom; then rotate to left, top, and right.
  return {
    outer: BASE_OUTER.map(p => point(rotatePoint(p, turns))),
    inner: BASE_INNER.map(p => point(rotatePoint(p, turns))),
    chita: point(rotatePoint(BASE_OUTER[0], turns))
  };
});

function createGame(seats) {
  return {
    started: true,
    finished: false,
    winner: null,
    turn: 0,
    pendingRoll: null,
    lastRoll: null,
    lastAction: "Game started. Laal begins.",
    consecutiveEights: 0,
    teamMode: false,
    initialTurnsDone: [],
    teamControlEnabled: false,
    players: seats.map((seat, i) => ({
      ...seat,
      id: COLORS[i].id,
      name: seat.name || COLORS[i].name,
      color: COLORS[i].color,
      seat: i,
      captures: 0,
      home: 0,
      tod: false,
      goti: [0, 0, 0, 0] // progress 0 means in chita; 24 means ghar
    }))
  };
}

function rollSticks() {
  const sticks = Array.from({ length: 4 }, () => Math.random() < 0.5 ? "seedha" : "ulta");
  const up = sticks.filter(x => x === "seedha").length;
  const value = up === 4 ? 8 : up === 0 ? 4 : up;
  return { sticks, value };
}

function positionFor(game, playerIndex, progress) {
  const route = ROUTES[playerIndex];
  if (progress <= 0) return route.chita;
  if (progress <= 15) return route.outer[progress];
  if (progress <= 23) return route.inner[progress - 16];
  return CENTER;
}
function cellKey(p) { return `${p.r},${p.c}`; }
function isSafe(game, playerIndex, progress) {
  if (progress === 0 || progress >= 24) return true;
  const p = positionFor(game, playerIndex, progress);
  return COLORS.some((_, i) => cellKey(ROUTES[i].chita) === cellKey(p));
}
function partnerOf(index) { return index === 0 ? 2 : index === 2 ? 0 : index === 1 ? 3 : 1; }
function eligibleOwners(game, playerIndex) {
  if (!game.teamMode || !game.teamControlEnabled) return [playerIndex];
  return [playerIndex, partnerOf(playerIndex)];
}
function getLegalMoves(game, playerIndex, roll) {
  if (!game || game.finished || !roll || playerIndex !== game.turn) return [];
  const result = [];
  for (const ownerIndex of eligibleOwners(game, playerIndex)) {
    const player = game.players[ownerIndex];
    if (!player) continue;
    for (let i = 0; i < player.goti.length; i++) {
      const progress = player.goti[i];
      if (progress >= 24) continue;
      let next = progress + roll;
      if (!player.tod && next > 15) next = next % 16;
      else if (player.tod && next > 24) continue;
      result.push(game.teamMode ? { ownerIndex, gotiIndex: i } : i);
    }
  }
  return result;
}
function markTurnComplete(game, playerIndex) {
  if (!game.teamMode || game.initialTurnsDone.includes(playerIndex)) return;
  game.initialTurnsDone.push(playerIndex);
  if (game.initialTurnsDone.length === 4) game.teamControlEnabled = true;
}
function advanceTurn(game, playerIndex) {
  markTurnComplete(game, playerIndex);
  game.turn = nextActiveTurn(game, playerIndex);
}

function applyMove(game, playerIndex, move) {
  const ownerIndex = game.teamMode ? Number(move && move.ownerIndex) : playerIndex;
  const gotiIndex = game.teamMode ? Number(move && move.gotiIndex) : Number(move);
  if (!Number.isInteger(ownerIndex) || ownerIndex < 0 || ownerIndex > 3) throw new Error("Invalid goti owner.");
  if (!eligibleOwners(game, playerIndex).includes(ownerIndex)) throw new Error("You cannot move that partner goti yet.");
  const roll = game.pendingRoll;
  const legal = getLegalMoves(game, playerIndex, roll);
  const allowed = game.teamMode ? legal.some(m => m.ownerIndex === ownerIndex && m.gotiIndex === gotiIndex) : legal.includes(gotiIndex);
  if (!allowed) throw new Error("That goti cannot move with this roll.");
  const player = game.players[ownerIndex];
  const old = player.goti[gotiIndex];
  let next = old + roll;
  if (!player.tod && next > 15) next = next % 16;
  if (player.tod && next > 24) throw new Error("You need an exact count to reach ghar.");
  const landed = positionFor(game, ownerIndex, next);
  let captured = 0;
  if (next > 0 && next < 24 && !isSafe(game, ownerIndex, next)) {
    for (let i = 0; i < game.players.length; i++) {
      if (i === ownerIndex || (game.teamMode && i === partnerOf(ownerIndex))) continue;
      const opponent = game.players[i];
      const matching = opponent.goti.map((progress, j) => ({progress, j})).filter(x => x.progress > 0 && x.progress < 24 && cellKey(positionFor(game, i, x.progress)) === cellKey(landed));
      // A single or triple stack is captured; pairs and groups of four are safe.
      if (matching.length === 1 || matching.length === 3) {
        for (const item of matching) { opponent.goti[item.j] = 0; captured++; }
        opponent.tod = opponent.captures > 0;
      }
    }
  }
  player.goti[gotiIndex] = next;
  if (captured > 0) { player.captures += captured; player.tod = true; }
  player.home = player.goti.filter(x => x === 24).length;
  const reachedHome = next === 24;
  game.lastAction = `${player.name} moved a goti${captured ? ` and captured ${captured}` : ""}${reachedHome ? " into ghar" : ""}.`;
  game.pendingRoll = null; game.legalMoves = [];
  if (game.teamMode) {
    const teamMate = partnerOf(ownerIndex);
    const teamHome = player.home + game.players[teamMate].goti.filter(x => x === 24).length;
    if (teamHome === 8) { game.finished = true; game.winner = ownerIndex; game.lastAction = `${player.name}'s team wins Chanda!`; return {captured,reachedHome,extraTurn:false}; }
  } else if (player.home === 4) {
    game.finished = true; game.winner = ownerIndex; game.lastAction = `${player.name} wins Chanda!`;
    return { captured, reachedHome, extraTurn: false };
  }
  const extraTurn = roll === 4 || roll === 8 || captured > 0;
  if (extraTurn) game.lastAction += " Roll again.";
  else advanceTurn(game, playerIndex);
  return { captured, reachedHome, extraTurn };
}

function nextActiveTurn(game, from) {
  // Traditional seating/turn sequence: Laal -> Neela -> Peela -> Hara.
  // Keep the color seats unchanged; only the turn sequence is reordered.
  const turnOrder = [0, 3, 2, 1];
  const current = turnOrder.indexOf(from);
  for (let step = 1; step <= turnOrder.length; step++) {
    const i = turnOrder[(Math.max(current, 0) + step) % turnOrder.length];
    if (game.players[i] && game.players[i].active !== false) return i;
  }
  return from;
}

function applyRoll(game, playerIndex) {
  if (game.finished) throw new Error("The game has ended.");
  if (playerIndex !== game.turn) throw new Error("It is not your turn.");
  if (game.pendingRoll) throw new Error("Move a highlighted goti first.");
  const roll = rollSticks();
  game.lastRoll = roll;
  if (roll.value === 8) {
    game.consecutiveEights++;
    if (game.consecutiveEights >= 3) {
      game.consecutiveEights = 0;
      game.pendingRoll = null;
      game.legalMoves = [];
      game.lastAction = `${game.players[playerIndex].name} rolled three 8s in a row. The third 8 is cancelled.`;
      advanceTurn(game, playerIndex);
      return { ...roll, cancelled: true, legalMoves: [] };
    }
  } else {
    game.consecutiveEights = 0;
  }
  game.pendingRoll = roll.value;
  const legalMoves = getLegalMoves(game, playerIndex, roll.value);
  game.legalMoves = legalMoves;
  if (!legalMoves.length) {
    game.pendingRoll = null;
    game.legalMoves = [];
    const extraTurn = roll.value === 4 || roll.value === 8;
    game.lastAction = `${game.players[playerIndex].name} has no legal move.${extraTurn ? " Roll again." : ""}`;
    if (!extraTurn) advanceTurn(game, playerIndex);
  } else {
    game.lastAction = `${game.players[playerIndex].name} rolled ${roll.value}. Choose a highlighted goti.`;
  }
  return { ...roll, cancelled: false, legalMoves };
}

function aiMoveDetails(game, playerIndex, move) {
  const ownerIndex = game.teamMode ? move.ownerIndex : playerIndex;
  const gotiIndex = game.teamMode ? move.gotiIndex : move;
  const player = game.players[ownerIndex];
  const old = player.goti[gotiIndex];
  let next = old + game.pendingRoll;
  if (!player.tod && next > 15) next %= 16;
  return { ownerIndex, gotiIndex, player, old, next, pos: positionFor(game, ownerIndex, next) };
}

function aiOpponentStackAt(game, ownerIndex, pos) {
  let total = 0;
  for (let i = 0; i < game.players.length; i++) {
    if (i === ownerIndex || (game.teamMode && i === partnerOf(ownerIndex))) continue;
    for (const progress of game.players[i].goti) {
      if (progress > 0 && progress < 24 && cellKey(positionFor(game, i, progress)) === cellKey(pos)) total++;
    }
  }
  return total;
}

// Estimate whether an opponent can land on this square on their next turn.
// Chanda stick values are 1, 2, 3, 4 and 8; only capturable stack sizes count.
function aiFriendlyStackAt(game, ownerIndex, pos) {
  let total = 0;
  const allies = game.teamMode ? [ownerIndex, partnerOf(ownerIndex)] : [ownerIndex];
  for (const i of allies) {
    for (const progress of game.players[i].goti) {
      if (progress > 0 && progress < 24 && cellKey(positionFor(game, i, progress)) === cellKey(pos)) total++;
    }
  }
  return total;
}

function aiThreatLevel(game, ownerIndex, pos) {
  // A stack of exactly two or four is protected by Chanda's group rule.
  // One or three friendly gotis at the destination can be captured together.
  const friendlyCount = aiFriendlyStackAt(game, ownerIndex, pos);
  const resultingStack = friendlyCount + 1;
  if (resultingStack === 2 || resultingStack === 4) return 0;

  let threat = 0;
  const possibleRolls = [1, 2, 3, 4, 8];
  for (let i = 0; i < game.players.length; i++) {
    if (i === ownerIndex || (game.teamMode && i === partnerOf(ownerIndex))) continue;
    const opponent = game.players[i];
    for (const roll of possibleRolls) {
      let arriving = 0;
      for (const progress of opponent.goti) {
        if (progress <= 0 || progress >= 24) continue;
        let next = progress + roll;
        if (!opponent.tod && next > 15) next %= 16;
        if (opponent.tod && next > 24) continue;
        if (next > 0 && next < 24 && cellKey(positionFor(game, i, next)) === cellKey(pos)) arriving++;
      }
      if (arriving === 1 || arriving === 3) threat = Math.max(threat, arriving === 3 ? 2 : 1);
    }
  }
  return threat;
}


function aiCountAtCell(game, pos, excludeOwner = -1, excludeGoti = -1) {
  const key = cellKey(pos);
  let count = 0;
  for (let i = 0; i < game.players.length; i++) {
    for (let j = 0; j < game.players[i].goti.length; j++) {
      if (i === excludeOwner && j === excludeGoti) continue;
      const progress = game.players[i].goti[j];
      if (progress >= 0 && progress < 24 &&
          cellKey(positionFor(game, i, progress)) === key) count++;
    }
  }
  return count;
}

function aiIsChita(pos) {
  return ROUTES.some(route => cellKey(route.chita) === cellKey(pos));
}

function aiOpponentCanCapture(game, ownerIndex, pos, resultingFriendlyCount) {
  // Only unprotected stacks (1 or 3) can be captured under Chanda rules.
  if (resultingFriendlyCount === 2 || resultingFriendlyCount === 4) return false;
  return aiThreatLevel(game, ownerIndex, pos) > 0;
}

function chooseAIMove(game, playerIndex, legalMoves) {
  if (!legalMoves || !legalMoves.length) return null;

  const roll = game.pendingRoll;
  const evaluated = legalMoves.map(move => {
    const d = aiMoveDetails(game, playerIndex, move);
    const { ownerIndex, gotiIndex, player, old, next, pos } = d;
    const scoreParts = {};
    let score = 0;

    // Capture only legal enemy stacks (one or three); two and four are safe.
    const enemyStack = next > 0 && next < 24 && !isSafe(game, ownerIndex, next)
      ? aiOpponentStackAt(game, ownerIndex, pos) : 0;
    if (enemyStack === 1) score += 420;
    if (enemyStack === 3) score += 520;

    // Ghar and exact progress are strong objectives.
    if (next === 24) score += 1600;
    else score += Math.min(next, 23) * 1.2;

    // Entering the inner route is allowed only after Tod, and must be evaluated
    // for danger just like every other non-safe square.
    const enteringInner = old <= 15 && next >= 16 && next < 24 && player.tod;
    if (enteringInner) score += 65;

    // Do not abandon an enemy chita while another colour is sharing it,
    // unless this move captures, the roll is 4/8, or the chita is uncontested.
    const oldPos = positionFor(game, ownerIndex, old);
    if (old > 0 && old < 24 && aiIsChita(oldPos)) {
      let otherColourCount = 0;
      const oldKey = cellKey(oldPos);
      for (let i = 0; i < game.players.length; i++) {
        if (i === ownerIndex || (game.teamMode && i === partnerOf(ownerIndex))) continue;
        otherColourCount += game.players[i].goti.filter(progress =>
          progress >= 0 && progress < 24 &&
          cellKey(positionFor(game, i, progress)) === oldKey
        ).length;
      }
      const allowedChitaExit = enemyStack === 1 || enemyStack === 3 || roll === 4 || roll === 8 || otherColourCount === 0;
      if (!allowedChitaExit) score -= 900;
      else score += 35;
    }

    // Leaving own chita: prefer the lowest-risk alternative; 4/8 and a
    // capture opportunity are valid reasons to bring a fresh goti out.
    if (old === 0) {
      const ownChitaKey = cellKey(ROUTES[ownerIndex].chita);
      let otherColoursInChita = 0;
      for (let i = 0; i < game.players.length; i++) {
        if (i === ownerIndex || (game.teamMode && i === partnerOf(ownerIndex))) continue;
        otherColoursInChita += game.players[i].goti.filter(progress =>
          progress >= 0 && progress < 24 &&
          cellKey(positionFor(game, i, progress)) === ownChitaKey
        ).length;
      }
      if (otherColoursInChita > 0 && roll !== 4 && roll !== 8 && enemyStack !== 1 && enemyStack !== 3)
        score -= 650;
      else score += 20;
    }

    // Evaluate the destination stack after this piece arrives. Chanda's
    // exactly-two/exactly-four groups are safe; one/three are vulnerable.
    if (next > 0 && next < 24) {
      const existingAllies = aiFriendlyStackAt(game, ownerIndex, pos);
      const resultingStack = existingAllies + 1;
      if (resultingStack === 2 || resultingStack === 4) score += 90;
      const threat = aiThreatLevel(game, ownerIndex, pos);
      if (!isSafe(game, ownerIndex, next) && resultingStack !== 2 && resultingStack !== 4) {
        if (threat === 2) score -= 520;
        else if (threat === 1) score -= 330;
      }
      if (enteringInner && threat > 0 && resultingStack !== 2 && resultingStack !== 4)
        score -= 650;
      if (isSafe(game, ownerIndex, next)) score += 45;
    }

    // Prioritize rescuing a piece already exposed to capture.
    if (old > 0 && old < 24 && !isSafe(game, ownerIndex, old)) {
      const oldThreat = aiThreatLevel(game, ownerIndex, oldPos);
      if (oldThreat > 0) score += 180 + oldThreat * 35;
    }

    // Prefer a move that reduces the opponent's immediate capture options.
    if (old > 0 && old < 24 && !isSafe(game, ownerIndex, oldPos)) {
      const beforeThreat = aiThreatLevel(game, ownerIndex, oldPos);
      if (beforeThreat > 0) score += 40;
    }

    // Tiny deterministic tie-break variation; never outweighs strategy.
    score += Math.random() * 0.001;
    return { move, score, ownerIndex, gotiIndex, old, next, enemyStack };
  });

  evaluated.sort((a, b) => b.score - a.score);
  return evaluated[0].move;
}

module.exports = {
  COLORS, CENTER, ROUTES, createGame, rollSticks, positionFor, isSafe, partnerOf,
  getLegalMoves, applyMove, applyRoll, nextActiveTurn, advanceTurn, chooseAIMove
};
