import { describe, expect, it } from "vitest";
import { AppError } from "@/platform/errors";
import { availableEvents, defineMachine, edges, transition } from "@/platform/state-machine";
import { fulfillmentMachine } from "./fulfillment";
import { DELIVERY_STATUSES, deliveryMachine, type DeliveryEvent, type DeliveryStatus } from "./logistics";
import { ORDER_STATUSES, orderMachine } from "./orders";

describe("state machine engine", () => {
  it("refuses definitions with events leaving a terminal state", () => {
    expect(() =>
      defineMachine<"a" | "b", "go">({ entity: "x", initial: "a", terminal: ["b"], transitions: { go: { from: ["b"], to: "a" } } }),
    ).toThrow(/terminal/);
  });
});

describe("delivery machine", () => {
  const happyPath: [DeliveryEvent, DeliveryStatus][] = [
    ["request_driver", "searching_for_driver"],
    ["assign", "assigned"],
    ["arrive_at_pickup", "at_pickup"],
    ["pick_up", "picked_up"],
    ["start_transit", "in_transit"],
    ["deliver", "delivered"],
  ];

  it("walks the happy path", () => {
    let state: DeliveryStatus = deliveryMachine.initial;
    for (const [event, expected] of happyPath) {
      const result = transition(deliveryMachine, state, event);
      expect(result.kind).toBe("changed");
      if (result.kind === "changed") state = result.to;
      expect(state).toBe(expected);
    }
  });

  it("treats a retried 'deliver' as a no-op instead of a second completion", () => {
    expect(transition(deliveryMachine, "delivered", "deliver")).toEqual({ kind: "already_applied", state: "delivered" });
  });

  it("rejects a second assignment instead of silently accepting another rider", () => {
    expect(() => transition(deliveryMachine, "assigned", "assign")).toThrow(AppError);
  });

  it("does not allow cancelling once the goods are with the rider", () => {
    for (const s of ["picked_up", "in_transit"] as const) {
      expect(() => transition(deliveryMachine, s, "cancel")).toThrow(/can't be updated/);
    }
  });

  it("supports failed attempt, retry and return", () => {
    expect(transition(deliveryMachine, "in_transit", "fail_attempt")).toMatchObject({ to: "failed" });
    expect(transition(deliveryMachine, "failed", "retry")).toMatchObject({ to: "in_transit" });
    expect(transition(deliveryMachine, "failed", "start_return")).toMatchObject({ to: "returning" });
    expect(transition(deliveryMachine, "returning", "complete_return")).toMatchObject({ to: "returned" });
  });

  it("returns a delivery to the search pool when a rider drops it before pickup", () => {
    expect(transition(deliveryMachine, "at_pickup", "unassign")).toMatchObject({ to: "searching_for_driver" });
    expect(() => transition(deliveryMachine, "picked_up", "unassign")).toThrow(AppError);
  });

  it("offers nothing from terminal states", () => {
    for (const s of deliveryMachine.terminal) expect(availableEvents(deliveryMachine, s)).toEqual([]);
  });

  it("can reach every status from the initial state", () => {
    const reachable = new Set<DeliveryStatus>([deliveryMachine.initial]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of edges(deliveryMachine)) {
        if (reachable.has(e.from) && !reachable.has(e.to)) {
          reachable.add(e.to);
          grew = true;
        }
      }
    }
    expect([...reachable].sort()).toEqual([...DELIVERY_STATUSES].sort());
  });
});

describe("order machine", () => {
  it("allows cancelling before fulfilment only", () => {
    for (const s of ["pending", "confirmed", "preparing", "ready"] as const) {
      expect(transition(orderMachine, s, "cancel")).toMatchObject({ to: "cancelled" });
    }
    expect(() => transition(orderMachine, "fulfilled", "cancel")).toThrow(AppError);
  });

  it("allows repeated partial refunds but rejects refunds on unfulfilled orders", () => {
    expect(transition(orderMachine, "partially_refunded", "refund_partial")).toMatchObject({ kind: "changed" });
    expect(() => transition(orderMachine, "pending", "refund_partial")).toThrow(AppError);
  });

  it("treats a retried confirm as a no-op", () => {
    expect(transition(orderMachine, "confirmed", "confirm")).toEqual({ kind: "already_applied", state: "confirmed" });
  });

  it("uses every declared status", () => {
    const used = new Set(edges(orderMachine).flatMap((e) => [e.from, e.to]));
    for (const s of ORDER_STATUSES) expect(used.has(s)).toBe(true);
  });
});

describe("fulfillment machine", () => {
  it("lets simple items skip picking and packing", () => {
    expect(transition(fulfillmentMachine, "accepted", "mark_ready")).toMatchObject({ to: "ready_for_pickup" });
  });

  it("cannot hand off before ready", () => {
    expect(() => transition(fulfillmentMachine, "packing", "hand_off")).toThrow(AppError);
  });
});
