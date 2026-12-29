import { parseGameMode, type GameConfig, type GameMode } from "../shared/config";
import { canPlaceWall, isReturning } from "../shared/game";
import {
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  ROOM_CODE_PATTERN,
  type ClientMessage,
  type ServerMessage,
} from "../shared/protocol";
import type { Cell, Command, CommandRejection, PlayerIndex, PublicMatchState, WallPlacement } from "../shared/types";
import { EFFECT_MS, effectsBetween, type RunningEffect } from "./effects";
import { COMPACT, WIDE, createCamera, unproject, type Camera } from "./projection";
import { BoardRenderer, unitDrawPosition } from "./render";
import {
  fromScreenCell,
  grabbedUnit,
  isTap,
  moveOrder,
  nearBorder,
  pressDuringMatch,
  rightClickWall,
  screenSize,
  toScreenPoint,
  unitIndex,
  unitIndexForNumber,
  unitNumber,
  wallAtScreenPoint,
  wallFromStroke,
} from "./view";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const REJECTION_TEXT: Record<CommandRejection | "bad_message" | "rate_limited", string> = {
  not_playing: "試合中ではありません",
  not_placing: "船を置けるのは開始前だけです",
  not_your_home: "船は自陣（下の列）にだけ置けます",
  unknown_unit: "その船はありません",
  not_your_unit: "相手の船は動かせません",
  out_of_bounds: "盤の外です",
  blocked: "ほかの壁と重なるか交差します",
  occupied: "ほかの船がいるマスには置けません",
  unit_crossing: "船が通っている途中の境界には置けません",
  home_zone: "陣地の列の中には壁を置けません",
  no_stock: "壁のストックがありません",
  would_split_board: "盤を分断する置き方はできません",
  bad_message: "不正な操作です",
  rate_limited: "操作が速すぎます。少し待ってください",
};

const ROOM_FULL_TEXT = "この部屋は満員です";
const PING_INTERVAL_MS = 15_000;
/** With no message from the room for this long, reconnect. */
const SILENCE_TIMEOUT_MS = 40_000;
/** Close codes after which reconnecting would not help. */
const NO_RETRY_CODES = new Set([4000, 4001]);

const PLAYER_ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function randomId(length: number, alphabet: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const roomFromUrl = new URLSearchParams(location.search).get("room")?.toUpperCase() ?? null;

function goToRoom(code: string, mode?: GameMode): void {
  const query = new URLSearchParams({ room: code });
  if (mode && mode !== "normal") query.set("mode", mode);
  location.search = `?${query}`;
}

if (roomFromUrl && ROOM_CODE_PATTERN.test(roomFromUrl)) {
  void resolvePlayerId(roomFromUrl).then((playerId) => startGame(roomFromUrl, playerId));
} else {
  showLobby();
}

function showLobby(): void {
  $("lobby").hidden = false;
  $("create-room").addEventListener("click", () => {
    // No 0/O/1/I to keep codes easy to read aloud.
    const picked = document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value;
    goToRoom(randomId(6, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"), parseGameMode(picked));
  });
  $<HTMLFormElement>("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const code = $<HTMLInputElement>("join-code").value.trim().toUpperCase();
    if (ROOM_CODE_PATTERN.test(code)) goToRoom(code);
  });
}

/**
 * One id per tab, so two tabs in the same browser are two different players
 * and a reload keeps your seat. Browsers copy sessionStorage when a tab is
 * duplicated, so ask other open tabs whether they already use the stored id
 * and pick a new one if so.
 */
async function resolvePlayerId(room: string): Promise<string> {
  const storageKey = `carrib:player:${room}`;
  let playerId = sessionStorage.getItem(storageKey);
  const channel = new BroadcastChannel(`carrib:tabs:${room}`);
  if (playerId) {
    const asked = playerId;
    const taken = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 200);
      channel.onmessage = (event: MessageEvent<{ type: string; id: string }>) => {
        if (event.data.type === "taken" && event.data.id === asked) {
          clearTimeout(timer);
          resolve(true);
        }
      };
      channel.postMessage({ type: "probe", id: asked });
    });
    if (taken) playerId = null;
  }
  if (!playerId) {
    playerId = randomId(24, PLAYER_ID_ALPHABET);
    sessionStorage.setItem(storageKey, playerId);
  }
  const mine = playerId;
  channel.onmessage = (event: MessageEvent<{ type: string; id: string }>) => {
    if (event.data.type === "probe" && event.data.id === mine) channel.postMessage({ type: "taken", id: mine });
  };
  return mine;
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function startGame(room: string, playerId: string): void {
  $("game").hidden = false;
  const info = $("room-info");
  info.append("部屋 ");
  const code = document.createElement("code");
  code.textContent = room;
  const infoNote = document.createElement("span");
  info.append(code, infoNote);

  const canvas = $<HTMLCanvasElement>("board");
  const ctx = canvas.getContext("2d")!;
  const pixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
  const status = $("status");
  const rematch = $<HTMLButtonElement>("rematch");

  let config: GameConfig | null = null;
  let mode: GameMode = "normal";
  let you: PlayerIndex | null = null;
  let match: PublicMatchState | null = null;
  let connected: [boolean, boolean] = [false, false];
  let rematchVotes: [boolean, boolean] = [false, false];
  let bots: [boolean, boolean] = [false, false];
  let disconnectForfeit: Extract<ServerMessage, { type: "state" }>["disconnectForfeit"] = null;
  let snapshotAt = performance.now();
  /** The camera on the board and the pictures drawn for it; see setUpBoard. */
  let board: { camera: Camera; renderer: BoardRenderer } | null = null;
  let effects: RunningEffect[] = [];
  let selectedIndex = 0;
  let wallMode = false;
  /** The pointer on the board, as a screen point in cell units. */
  let pointer: Cell | null = null;
  /** "mouse", "touch" or "pen": what last pressed on the board. */
  let lastPointerType = matchMedia("(pointer: coarse)").matches ? "touch" : "mouse";
  /**
   * The finger on the board, if any: where it started and is now (screen,
   * cell units), whether it has moved far enough to be a drag, and the squad
   * it grabbed, or `null` when it draws a wall.
   */
  let touch: { pointerId: number; start: Cell; current: Cell; moved: boolean; unitId: string | null } | null = null;
  let notice: { text: string; until: number } | null = null;
  /** Fatal message shown instead of the normal status. */
  let stopped: string | null = null;

  const showNotice = (text: string) => {
    notice = { text, until: performance.now() + 2000 };
  };

  /** Swap the game for a short message and a way back to the lobby. */
  const showRoomFull = () => {
    for (const id of ["room-info", "hud", "board", "rematch", "help"]) $(id).hidden = true;
    const back = document.createElement("a");
    back.href = "/";
    back.textContent = "トップに戻って別の部屋を作る";
    status.after(back);
  };

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const query = new URLSearchParams({ player: playerId });
  const page = new URLSearchParams(location.search);
  // Only counts for the first person in an empty room; the room keeps its rules after that.
  const wantedMode = parseGameMode(page.get("mode"));
  if (wantedMode !== "normal") query.set("mode", wantedMode);
  // Testing hook: `?room=CODE&opponent=bot` asks for an AI opponent in an empty room.
  if (page.get("opponent") === "bot") query.set("opponent", "bot");
  const socketUrl = `${protocol}//${location.host}/api/rooms/${room}/ws?${query}`;

  let socket: WebSocket;
  let lastMessageAt = performance.now();
  let retryDelayMs = 1_000;

  const send = (message: ClientMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const sendCommand = (command: Command) => send({ type: "command", command });

  // The same width as the phone layout in style.css.
  const phone = matchMedia("(max-width: 560px)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  /** Picks the camera for this screen and makes the canvas fit it. */
  const setUpBoard = () => {
    if (!config || you === null) return;
    const camera = createCamera(screenSize(config), phone.matches ? COMPACT : WIDE);
    // Draw at the screen's pixel density, so the board stays sharp. The phone
    // board stretches to the width of the screen, which can be a bit more.
    const stretch = phone.matches ? Math.min(Math.max(window.innerWidth / camera.width, 1), 1.5) : 1;
    const density = pixelRatio * stretch;
    canvas.width = Math.round(camera.width * density);
    canvas.height = Math.round(camera.height * density);
    const { style } = $("game");
    style.setProperty("--board-aspect", String(camera.width / camera.height));
    style.setProperty("--board-width", `${camera.width}px`);
    board = { camera, renderer: new BoardRenderer(camera, config, you, density) };
  };
  phone.addEventListener("change", setUpBoard);

  const onState = (next: PublicMatchState | null) => {
    const startedAt = performance.now();
    effects = effects.filter((e) => startedAt - e.startedAt < EFFECT_MS);
    for (const effect of effectsBetween(match, next)) effects.push({ ...effect, startedAt });
    match = next;
  };

  const connect = () => {
    const ws = new WebSocket(socketUrl);
    socket = ws;
    lastMessageAt = performance.now();
    ws.addEventListener("open", () => {
      retryDelayMs = 1_000;
    });
    ws.addEventListener("message", (event) => {
      if (ws !== socket) return;
      lastMessageAt = performance.now();
      if (event.data === HEARTBEAT_PONG) return;
      const message = JSON.parse(String(event.data)) as ServerMessage;
      switch (message.type) {
        case "welcome":
          config = message.config;
          mode = message.mode;
          // Start with squad number 1 selected, whichever side you play.
          // A reconnect keeps the current selection.
          if (you === null) selectedIndex = unitIndexForNumber(config, message.you, 1);
          you = message.you;
          setUpBoard();
          document.querySelectorAll("#hud .player").forEach((el) => el.classList.remove("you"));
          document.querySelector(`#hud .p${you}`)?.classList.add("you");
          break;
        case "room_full":
          stopped = ROOM_FULL_TEXT;
          showRoomFull();
          break;
        case "state":
          onState(message.match);
          connected = message.connected;
          rematchVotes = message.rematchVotes;
          bots = message.bots;
          disconnectForfeit = message.disconnectForfeit;
          snapshotAt = performance.now();
          break;
        case "rejected":
          showNotice(REJECTION_TEXT[message.reason]);
          break;
      }
    });
    ws.addEventListener("close", (event) => {
      // Ignore a socket we already gave up on and replaced.
      if (ws !== socket || stopped) return;
      if (NO_RETRY_CODES.has(event.code)) {
        if (event.code === 4001) {
          stopped = "別のタブでこの席に入り直しました";
        } else {
          stopped = ROOM_FULL_TEXT;
          showRoomFull();
        }
        return;
      }
      // Keep the last picture on screen and try again with a growing delay.
      setTimeout(connect, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
    });
  };
  connect();

  setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (performance.now() - lastMessageAt > SILENCE_TIMEOUT_MS) {
      // The connection looks dead (sleep, network change). Start over now
      // instead of waiting for the browser to notice.
      socket.close();
      connect();
      return;
    }
    socket.send(HEARTBEAT_PING);
  }, PING_INTERVAL_MS);

  const ownUnits = () => (match && you !== null ? match.units.filter((u) => u.owner === you) : []);

  /** The mouse or finger as a screen point in cell units: the point on the floor drawn there. */
  const pointAt = (event: MouseEvent): Cell | null => {
    if (!board) return null;
    const { camera } = board;
    const rect = canvas.getBoundingClientRect();
    return unproject(camera, {
      x: ((event.clientX - rect.left) / rect.width) * camera.width,
      y: ((event.clientY - rect.top) / rect.height) * camera.height,
    });
  };

  /** The board cell at a screen point. The board is turned on screen, see view.ts. */
  const cellAtPoint = (point: Cell | null): Cell | null =>
    point && config && you !== null
      ? fromScreenCell(config, you, { x: Math.floor(point.x), y: Math.floor(point.y) })
      : null;

  /** The wall a click at a screen point would place, on the borders nearest to it. */
  const wallAtPoint = (point: Cell | null): WallPlacement | null =>
    point && config && you !== null ? wallAtScreenPoint(config, you, point) : null;

  const placeWall = (wall: WallPlacement | null) => {
    if (wall) sendCommand({ type: "placeWall", at: { x: wall.x, y: wall.y }, orientation: wall.orientation });
  };

  canvas.addEventListener("mousemove", (event) => {
    pointer = pointAt(event);
  });
  canvas.addEventListener("mouseleave", () => {
    pointer = null;
  });
  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    // A long press on a touch screen opens this too; walls there are drawn instead.
    if (lastPointerType !== "mouse") return;
    // Only near a border, where the preview shows; wall mode places anywhere.
    const point = pointAt(event);
    if (point && config && you !== null) placeWall(rightClickWall(config, you, point));
  });
  canvas.addEventListener("click", (event) => {
    // A tap also fires a click; the touch handlers below already dealt with it.
    if (lastPointerType !== "mouse") return;
    if (wallMode) {
      placeWall(wallAtPoint(pointAt(event)));
      wallMode = false;
      return;
    }
    pressCell(cellAtPoint(pointAt(event)), event.shiftKey);
  });

  /** What a click, or a tap, on a board cell does. */
  const pressCell = (cell: Cell | null, shiftKey: boolean) => {
    if (!cell) return;
    const units = ownUnits();
    if (match?.phase === "countdown") {
      const unit = units[selectedIndex];
      const clicked = units.findIndex((u) => u.x === cell.x && u.y === cell.y);
      // Before the match: clicking a unit selects it, clicking a free cell of
      // your home row puts the selected unit there and moves on to the next.
      // Clicking the selected unit itself keeps it where it is.
      if (clicked >= 0 && clicked !== selectedIndex) {
        selectedIndex = clicked;
      } else if (unit && config && you !== null) {
        if (clicked < 0) sendCommand({ type: "placeUnit", unitId: unit.id, at: cell });
        // Move on in the order of the numbers drawn on the squads.
        const next = (unitNumber(config, you, unitIndex(unit.id)) % units.length) + 1;
        const wanted = unitIndexForNumber(config, you, next);
        const position = units.findIndex((u) => unitIndex(u.id) === wanted);
        if (position >= 0) selectedIndex = position;
      }
      return;
    }
    const press = pressDuringMatch(units, selectedIndex, cell, shiftKey);
    if (!press) return;
    if ("select" in press) selectedIndex = press.select;
    else sendCommand(press.order);
  };

  /*
   * Touch (and pen): one finger at a time, see the touch controls in view.ts.
   * A drag from one of your squads sends it to the cell where the finger
   * lifts (before the match, puts it there; with a package on board, sends it
   * there after the delivery). A drag from anywhere else draws
   * a wall along the nearest border and places it on lift, unless the
   * preview is red. A tap works like a click.
   */
  canvas.addEventListener("pointerdown", (event) => {
    lastPointerType = event.pointerType;
    if (event.pointerType === "mouse" || touch || !config || you === null) return;
    const start = pointAt(event);
    if (!start) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    pointer = null;
    const units = ownUnits();
    const conf = config;
    const me = you;
    const since = match?.phase === "playing" ? performance.now() - snapshotAt : 0;
    const centers = units.map((u) => {
      const p = unitDrawPosition(conf, u, since);
      return toScreenPoint(conf, me, { x: p.x + 0.5, y: p.y + 0.5 });
    });
    const grabbed = grabbedUnit(centers, start);
    touch = { pointerId: event.pointerId, start, current: start, moved: false, unitId: units[grabbed]?.id ?? null };
    if (grabbed >= 0) selectedIndex = grabbed;
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!touch || event.pointerId !== touch.pointerId) return;
    const point = pointAt(event);
    if (!point) return;
    touch.current = point;
    if (!isTap(touch.start, point)) touch.moved = true;
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!touch || event.pointerId !== touch.pointerId) return;
    const t = touch;
    touch = null;
    const end = pointAt(event) ?? t.current;
    if (!t.moved) {
      // A tap on a squad selects it, even a little off its cell.
      if (!t.unitId) pressCell(cellAtPoint(t.start), false);
      return;
    }
    if (t.unitId) {
      const target = cellAtPoint(end);
      if (!target || !match) return;
      if (match.phase === "countdown") {
        sendCommand({ type: "placeUnit", unitId: t.unitId, at: target });
      } else if (match.phase === "playing") {
        const unit = ownUnits().find((u) => u.id === t.unitId);
        const order = unit && moveOrder(unit, target);
        if (order) sendCommand(order);
      }
      return;
    }
    const preview = touchWall(t);
    if (!preview) return;
    if (preview.ok) placeWall(preview.wall);
    else showNotice(REJECTION_TEXT[preview.reason]);
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (touch && event.pointerId === touch.pointerId) touch = null;
  });

  /** The wall a finger drawing from off a squad would place, and whether it can go there. */
  const touchWall = (
    t: NonNullable<typeof touch>,
  ): { wall: WallPlacement; ok: true } | { wall: WallPlacement; ok: false; reason: CommandRejection } | null => {
    if (!t.moved || t.unitId || !config || !match || you === null || match.phase !== "playing") return null;
    const wall = wallFromStroke(config, you, t.start, t.current);
    if (!wall) return null;
    const check = canPlaceWall(config, match, you, wall);
    return check.ok ? { wall, ok: true } : { wall, ok: false, reason: check.reason };
  };
  window.addEventListener("keydown", (event) => {
    if (event.key >= "1" && event.key <= "9") {
      if (!config || you === null) return;
      // Keys follow the numbers drawn on the squads (see unitNumber in view.ts).
      const wanted = unitIndexForNumber(config, you, Number(event.key));
      const position = ownUnits().findIndex((u) => unitIndex(u.id) === wanted);
      if (position >= 0) selectedIndex = position;
    } else if (event.key === "w" || event.key === "W") {
      wallMode = !wallMode;
    } else if (event.key === "Escape") {
      wallMode = false;
    }
  });
  rematch.addEventListener("click", () => send({ type: "rematch" }));

  const updateRoomInfo = () => {
    const opponent = you === 0 ? 1 : 0;
    const modeNote = mode === "easy" ? " ・ イージー" : "";
    infoNote.textContent =
      modeNote +
      (you === null
        ? ""
        : bots[opponent]
          ? " ・ 相手はボットです"
          : (!match || match.phase === "finished") && !connected[opponent]
            ? " ・ 相手にこのページのURLを送ってください"
            : "");
    for (const p of [0, 1] as const) $(`bot-${p}`).hidden = !bots[p];
  };

  const statusText = (now: number): string => {
    if (notice && now < notice.until) return notice.text;
    if (!match) return connected[0] && connected[1] ? "" : "相手の参加を待っています…";
    const opponent = you === 0 ? 1 : 0;
    if (match.phase === "finished") {
      // Show the result even when the opponent has already left.
      const result =
        match.winner === "draw"
          ? "引き分け"
          : match.winner === you
            ? match.forfeitedBy === opponent
              ? "あなたの勝ち（相手の接続が切れたため）"
              : "あなたの勝ち"
            : match.forfeitedBy === you
              ? "あなたの負け（接続が切れていたため）"
              : "あなたの負け";
      // A forfeit already says the opponent left.
      const waiting = !connected[opponent]
        ? match.forfeitedBy === opponent
          ? ""
          : "（相手は退出しました）"
        : you !== null && rematchVotes[you]
          ? "（相手を待っています）"
          : "";
      return `${result}${waiting}`;
    }
    if (!connected[opponent]) {
      if (disconnectForfeit?.slot !== opponent) return "相手の接続が切れています";
      // Count down from the last snapshot; the room sends one every tick.
      const seconds = Math.ceil(Math.max(0, disconnectForfeit.remainingMs - (now - snapshotAt)) / 1000);
      return `相手の接続が切れています ・ あと ${seconds} 秒戻らなければあなたの勝ち`;
    }
    if (match.phase === "countdown") {
      const seconds = Math.ceil(match.countdownRemainingMs / 1000);
      const how =
        lastPointerType === "mouse"
          ? "自陣（下の列）のマスをクリックして船を置く"
          : "船を自陣（下の列）のマスまでなぞって置く";
      return `${how} ・ 開始まで ${seconds}`;
    }
    if (wallMode) return "壁モード: 壁を置きたいマスの境界をクリック（Esc で戻る）";
    const ship = ownUnits()[selectedIndex];
    if (!ship || !config || you === null || !isReturning(ship)) return "";
    const name = `船${unitNumber(config, you, unitIndex(ship.id))}`;
    if (ship.nextTarget) return `${name}は荷物を届けてから、旗のマスへ向かう`;
    return `${name}は自陣へ戻り中 ・ ${lastPointerType === "mouse" ? "マスをクリックすると" : "船からなぞると"}、届けた後の行き先を決められる`;
  };

  const frame = () => {
    const now = performance.now();
    const since = now - snapshotAt;
    if (config && you !== null && !stopped) updateRoomInfo();
    const live = { effects, nowMs: now, calm: reducedMotion.matches };
    if (config && you !== null && !match) {
      board?.renderer.draw(ctx, {
        config,
        match: null,
        you,
        selectedUnitId: null,
        hover: null,
        wallHover: null,
        wallMode: false,
        drag: null,
        sinceSnapshotMs: 0,
        ...live,
      });
    }
    if (config && match && you !== null) {
      const selected = ownUnits()[selectedIndex];
      // Outside wall mode, show a wall only with the pointer near a border, so
      // a click in the middle of a cell does not look like it places one.
      const showWall = match.phase === "playing" && pointer !== null && (wallMode || nearBorder(config, pointer));
      const wall = showWall ? wallAtPoint(pointer) : null;
      // A finger drawing a wall shows it as plainly as wall mode does, red where it can't go.
      const fingerWall = touch ? touchWall(touch) : null;
      const drag = touch?.unitId && touch.moved ? { unitId: touch.unitId, target: cellAtPoint(touch.current) } : null;
      board?.renderer.draw(ctx, {
        config,
        match,
        you,
        selectedUnitId: drag?.unitId ?? selected?.id ?? null,
        hover: cellAtPoint(pointer),
        wallHover: fingerWall ?? (wall ? { wall, ok: canPlaceWall(config, match, you, wall).ok } : null),
        wallMode: wallMode || fingerWall !== null,
        drag,
        sinceSnapshotMs: since,
        ...live,
      });
      const running = match.phase === "playing" ? since : 0;
      $("clock").textContent = formatClock(config.matchDurationMs - match.elapsedMs - running);
      for (const p of [0, 1] as const) {
        $(`score-${p}`).textContent = String(match.players[p].score);
        $(`walls-${p}`).textContent = String(match.players[p].wallStock);
      }
      canvas.classList.toggle("wall-mode", wallMode);
    }
    rematch.hidden = match?.phase !== "finished" || (you !== null && rematchVotes[you]);
    if (stopped) {
      status.textContent = stopped;
    } else if (socket.readyState === WebSocket.OPEN) {
      status.textContent = statusText(now);
    } else {
      status.textContent = "接続が切れました。つなぎ直しています…";
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
