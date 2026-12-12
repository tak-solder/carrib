import type { GameConfig } from "./config";
import type { Command, PlayerIndex, PublicMatchState } from "./types";

/** Everything an AI opponent is told when it is asked for a decision. */
export interface Observation {
  config: GameConfig;
  you: PlayerIndex;
  match: PublicMatchState;
}

/**
 * Something that plays a seat by producing commands, such as a rule bot or a
 * model behind an API. It may take a while to answer, so it is asynchronous.
 */
export interface Controller {
  decide(observation: Observation): Promise<Command[]>;
  /**
   * Asked once during the countdown for `placeUnit` commands. Without it, or
   * if it answers too late, the units keep the default placement.
   */
  place?(observation: Observation): Promise<Command[]>;
}

/**
 * Asks a controller for a decision at a fixed interval without ever blocking
 * the simulation. Only one request is in flight at a time, and answers that
 * arrive after `reset()` (for example after a rematch) are thrown away.
 */
export class ControllerDriver {
  private lastAskedAtMs = Number.NEGATIVE_INFINITY;
  private inFlight = false;
  private askedToPlace = false;
  private generation = 0;

  constructor(
    private readonly controller: Controller,
    /** How often to ask, in match time. Difficulty can change this. */
    private readonly intervalMs: number,
  ) {}

  /** Forget timing and drop any answer still on its way. */
  reset(): void {
    this.generation++;
    this.inFlight = false;
    this.askedToPlace = false;
    this.lastAskedAtMs = Number.NEGATIVE_INFINITY;
  }

  /**
   * Call on every countdown tick. Asks the controller where to place its
   * units, once per match, and hands the answer to `apply`.
   */
  pollPlacement(observe: () => Observation, apply: (commands: Command[]) => void): void {
    if (this.askedToPlace || !this.controller.place) return;
    this.askedToPlace = true;
    const generation = this.generation;
    let pending: Promise<Command[]>;
    try {
      pending = this.controller.place(observe());
    } catch {
      return;
    }
    pending.then(
      (commands) => {
        if (generation === this.generation) apply(commands);
      },
      () => {},
    );
  }

  /**
   * Call on every simulation tick. `apply` receives the commands once the
   * controller answers, unless the driver was reset in the meantime.
   */
  poll(nowMs: number, observe: () => Observation, apply: (commands: Command[]) => void): void {
    if (this.inFlight || nowMs - this.lastAskedAtMs < this.intervalMs) return;
    this.lastAskedAtMs = nowMs;
    this.inFlight = true;
    const generation = this.generation;
    let pending: Promise<Command[]>;
    try {
      pending = this.controller.decide(observe());
    } catch {
      this.inFlight = false;
      return;
    }
    pending.then(
      (commands) => {
        if (generation !== this.generation) return;
        this.inFlight = false;
        apply(commands);
      },
      () => {
        if (generation === this.generation) this.inFlight = false;
      },
    );
  }
}
