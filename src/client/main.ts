import type { GameConfig } from "../shared/config";
import { ROOM_CODE_PATTERN, type ClientMessage, type ServerMessage } from "../shared/protocol";
import type { Cell, Command, CommandRejection, MatchState, PlayerIndex } from "../shared/types";
import { CELL_SIZE, render } from "./render";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const REJECTION_TEXT: Record<CommandRejection | "bad_message", string> = {
  not_playing: "試合中ではありません",
  unknown_unit: "その小隊はいません",
  not_your_unit: "相手の小隊は動かせません",
  out_of_bounds: "盤の外です",
  blocked: "壁があります",
  occupied: "小隊か荷物がいるマスには置けません",
  home_zone: "陣地には壁を置けません",
  no_stock: "壁のストックがありません",
  would_split_board: "盤を分断する置き方はできません",
  bad_message: "不正な操作です",
};

function randomId(length: number, alphabet: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const roomFromUrl = new URLSearchParams(location.search).get("room")?.toUpperCase() ?? null;

function goToRoom(code: string): void {
  location.search = `?room=${encodeURIComponent(code)}`;
}

if (roomFromUrl && ROOM_CODE_PATTERN.test(roomFromUrl)) {
  startGame(roomFromUrl);
} else {
  showLobby();
}

function showLobby(): void {
  $("lobby").hidden = false;
  $("create-room").addEventListener("click", () => {
    // No 0/O/1/I to keep codes easy to read aloud.
    goToRoom(randomId(6, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"));
  });
  $<HTMLFormElement>("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const code = $<HTMLInputElement>("join-code").value.trim().toUpperCase();
    if (ROOM_CODE_PATTERN.test(code)) goToRoom(code);
  });
}

function startGame(room: string): void {
  $("game").hidden = false;
  const info = $("room-info");
  info.append("部屋 ");
  const code = document.createElement("code");
  code.textContent = room;
  info.append(code, " ・ 相手にこのページのURLを送ってください");

  // One id per tab, so two tabs in the same browser are two different players
  // and a reload keeps your seat.
  const storageKey = `carrib:player:${room}`;
  let playerId = sessionStorage.getItem(storageKey);
  if (!playerId) {
    playerId = randomId(24, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");
    sessionStorage.setItem(storageKey, playerId);
  }

  const canvas = $<HTMLCanvasElement>("board");
  const ctx = canvas.getContext("2d")!;
  const status = $("status");
  const rematch = $<HTMLButtonElement>("rematch");

  let config: GameConfig | null = null;
  let you: PlayerIndex | null = null;
  let match: MatchState | null = null;
  let connected: [boolean, boolean] = [false, false];
  let rematchVotes: [boolean, boolean] = [false, false];
  let snapshotAt = performance.now();
  let selectedIndex = 0;
  let wallMode = false;
  let hover: Cell | null = null;
  let notice: { text: string; until: number } | null = null;

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${protocol}//${location.host}/api/rooms/${room}/ws?player=${encodeURIComponent(playerId)}`,
  );

  const send = (message: ClientMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const sendCommand = (command: Command) => send({ type: "command", command });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    switch (message.type) {
      case "welcome":
        config = message.config;
        you = message.you;
        canvas.width = config.boardWidth * CELL_SIZE;
        canvas.height = config.boardHeight * CELL_SIZE;
        document.querySelector(`#hud .p${you}`)?.classList.add("you");
        break;
      case "room_full":
        status.textContent = "この部屋は満員です";
        break;
      case "state":
        match = message.match;
        connected = message.connected;
        rematchVotes = message.rematchVotes;
        snapshotAt = performance.now();
        break;
      case "rejected":
        notice = { text: REJECTION_TEXT[message.reason], until: performance.now() + 2000 };
        break;
    }
  });
  socket.addEventListener("close", () => {
    if (status.textContent !== "この部屋は満員です") status.textContent = "接続が切れました。再読み込みしてください";
    match = null;
  });

  const ownUnits = () => (match && you !== null ? match.units.filter((u) => u.owner === you) : []);

  const cellAt = (event: MouseEvent): Cell | null => {
    if (!config) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * config.boardWidth);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * config.boardHeight);
    if (x < 0 || y < 0 || x >= config.boardWidth || y >= config.boardHeight) return null;
    return { x, y };
  };

  canvas.addEventListener("mousemove", (event) => {
    hover = cellAt(event);
  });
  canvas.addEventListener("mouseleave", () => {
    hover = null;
  });
  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const cell = cellAt(event);
    if (cell) sendCommand({ type: "placeWall", at: cell });
  });
  canvas.addEventListener("click", (event) => {
    const cell = cellAt(event);
    if (!cell) return;
    if (wallMode) {
      sendCommand({ type: "placeWall", at: cell });
      wallMode = false;
      return;
    }
    const units = ownUnits();
    const clicked = units.findIndex((u) => u.x === cell.x && u.y === cell.y);
    if (clicked >= 0 && clicked !== selectedIndex) {
      selectedIndex = clicked;
      return;
    }
    const unit = units[selectedIndex];
    if (unit) sendCommand({ type: "move", unitId: unit.id, to: cell });
  });
  window.addEventListener("keydown", (event) => {
    if (event.key >= "1" && event.key <= "9") {
      const index = Number(event.key) - 1;
      if (index < ownUnits().length) selectedIndex = index;
    } else if (event.key === "w" || event.key === "W") {
      wallMode = !wallMode;
    } else if (event.key === "Escape") {
      wallMode = false;
    }
  });
  rematch.addEventListener("click", () => send({ type: "rematch" }));

  const formatClock = (ms: number) => {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  };

  const statusText = (now: number): string => {
    if (notice && now < notice.until) return notice.text;
    if (!match) return connected[0] && connected[1] ? "" : "相手の参加を待っています…";
    const opponent = you === 0 ? 1 : 0;
    if (!connected[opponent]) return "相手の接続が切れています";
    if (match.phase === "countdown") return `まもなく開始 ${Math.ceil(match.countdownRemainingMs / 1000)}`;
    if (match.phase === "finished") {
      const result = match.winner === "draw" ? "引き分け" : match.winner === you ? "あなたの勝ち" : "あなたの負け";
      const waiting = you !== null && rematchVotes[you] ? "（相手を待っています）" : "";
      return `${result}${waiting}`;
    }
    return wallMode ? "壁モード: 置くマスをクリック（Esc で戻る）" : "";
  };

  const frame = () => {
    const now = performance.now();
    const since = now - snapshotAt;
    if (config && match && you !== null) {
      const selected = ownUnits()[selectedIndex];
      render(ctx, {
        config,
        match,
        you,
        selectedUnitId: selected?.id ?? null,
        hover,
        wallMode,
        sinceSnapshotMs: since,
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
    if (status.textContent !== "この部屋は満員です" && socket.readyState === WebSocket.OPEN) {
      status.textContent = statusText(now);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
