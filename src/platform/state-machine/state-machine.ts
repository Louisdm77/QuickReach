import { InvalidTransitionError } from "../errors";

/**
 * A small, explicit finite-state-machine definition used by orders, fulfillments
 * and deliveries (constitution sections 13 and 14).
 *
 * Each event lists the states it may fire from and the single state it leads to.
 * There is no way to "set" a status: only events move an entity, and only along
 * declared edges. The database mirrors the same edges in a trigger, so a bug that
 * bypasses this code still cannot write an illegal status.
 */
export type TransitionDef<S extends string> = {
  from: readonly S[];
  to: S;
  /**
   * Whether repeating this event on an entity already in `to` is a harmless replay.
   * Default true. Set false for events whose meaning depends on a payload
   * (e.g. assigning a *specific* driver): a second "assign" must be rejected,
   * not silently accepted for a different driver.
   */
  replayable?: boolean;
};

export type MachineDef<S extends string, E extends string> = {
  entity: string;
  initial: S;
  terminal: readonly S[];
  transitions: Readonly<Record<E, TransitionDef<S>>>;
};

export type TransitionResult<S extends string> =
  | { kind: "changed"; from: S; to: S }
  /** The entity is already in the event's target state: a retried request. Safe no-op. */
  | { kind: "already_applied"; state: S };

export function defineMachine<S extends string, E extends string>(def: MachineDef<S, E>): MachineDef<S, E> {
  for (const [event, t] of Object.entries(def.transitions) as [E, TransitionDef<S>][]) {
    for (const from of t.from) {
      if (def.terminal.includes(from)) {
        throw new Error(`${def.entity}: event "${event}" leaves terminal state "${from}"`);
      }
    }
  }
  return def;
}

export function canTransition<S extends string, E extends string>(machine: MachineDef<S, E>, from: S, event: E): boolean {
  return machine.transitions[event].from.includes(from);
}

/**
 * Resolve an event against the current state.
 * - Legal edge: returns the new state.
 * - Already in the target state (network retry): returns `already_applied`, never an error,
 *   so an offline driver replaying "delivered" cannot complete a delivery twice.
 * - Anything else: throws InvalidTransitionError.
 */
export function transition<S extends string, E extends string>(
  machine: MachineDef<S, E>,
  from: S,
  event: E,
): TransitionResult<S> {
  const def = machine.transitions[event];
  if (def.from.includes(from)) return { kind: "changed", from, to: def.to };
  if (from === def.to && def.replayable !== false) return { kind: "already_applied", state: from };
  throw InvalidTransitionError(machine.entity, from, event);
}

/** Every state reachable in one step from `from`. Used by UIs to show only valid actions. */
export function availableEvents<S extends string, E extends string>(machine: MachineDef<S, E>, from: S): E[] {
  return (Object.keys(machine.transitions) as E[]).filter((e) => canTransition(machine, from, e));
}

/** Flattened edge list, used to generate and verify the database transition table. */
export function edges<S extends string, E extends string>(machine: MachineDef<S, E>): { event: E; from: S; to: S }[] {
  return (Object.entries(machine.transitions) as [E, TransitionDef<S>][]).flatMap(([event, t]) =>
    t.from.map((from) => ({ event, from, to: t.to })),
  );
}
