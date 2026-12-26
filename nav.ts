import { DOORS, ROOMS, doorCenter, roomAt, roomCenter } from "./map";
import { dist2 } from "./math";
import type { DoorState, Vec2 } from "./types";

export interface NavNode {
  id: string;
  x: number;
  z: number;
  roomId: string;
}

export function buildNav(doors: readonly DoorState[]): { nodes: NavNode[]; edges: Map<string, string[]> } {
  const open = new Set(doors.filter((d) => d.open).map((d) => d.id));
  const nodes: NavNode[] = [];
  for (const room of ROOMS) {
    const c = roomCenter(room);
    nodes.push({ id: `r-${room.id}`, x: c.x, z: c.z, roomId: room.id });
  }
  for (const door of DOORS) {
    if (!open.has(door.id)) continue;
    const c = doorCenter(door);
    nodes.push({ id: `d-${door.id}`, x: c.x, z: c.z, roomId: door.roomA });
  }
  const edges = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    const list = edges.get(a) ?? [];
    list.push(b);
    edges.set(a, list);
  };
  for (const door of DOORS) {
    if (!open.has(door.id)) continue;
    add(`r-${door.roomA}`, `d-${door.id}`);
    add(`d-${door.id}`, `r-${door.roomA}`);
    add(`r-${door.roomB}`, `d-${door.id}`);
    add(`d-${door.id}`, `r-${door.roomB}`);
  }
  return { nodes, edges };
}

export function nearestNode(nodes: readonly NavNode[], x: number, z: number, roomId?: string): NavNode | null {
  let best: NavNode | null = null;
  let bestD = Infinity;
  for (const node of nodes) {
    if (roomId && node.roomId !== roomId && !node.id.startsWith("d-")) continue;
    const d = dist2(x, z, node.x, node.z);
    if (d < bestD) {
      bestD = d;
      best = node;
    }
  }
  return best ?? nodes[0] ?? null;
}

export function findPath(
  nodes: readonly NavNode[],
  edges: Map<string, string[]>,
  fromId: string,
  toId: string,
): Vec2[] {
  if (fromId === toId) {
    const n = nodes.find((node) => node.id === fromId);
    return n ? [{ x: n.x, z: n.z }] : [];
  }
  const prev = new Map<string, string>();
  const q = [fromId];
  const seen = new Set([fromId]);
  while (q.length) {
    const cur = q.shift();
    if (!cur) break;
    for (const next of edges.get(cur) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      prev.set(next, cur);
      if (next === toId) {
        const ids = [toId];
        let walk = toId;
        while (walk !== fromId) {
          const p = prev.get(walk);
          if (!p) break;
          ids.push(p);
          walk = p;
        }
        ids.reverse();
        return ids
          .map((id) => nodes.find((n) => n.id === id))
          .filter((n): n is NavNode => Boolean(n))
          .map((n) => ({ x: n.x, z: n.z }));
      }
      q.push(next);
    }
  }
  return [];
}

export function pathToPoint(
  doors: readonly DoorState[],
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): Vec2[] {
  const { nodes, edges } = buildNav(doors);
  const fromRoom = roomAt(fromX, fromZ);
  const toRoom = roomAt(toX, toZ);
  const start = nearestNode(nodes, fromX, fromZ, fromRoom?.id);
  const goal = nearestNode(nodes, toX, toZ, toRoom?.id);
  if (!start || !goal) return [{ x: toX, z: toZ }];
  const path = findPath(nodes, edges, start.id, goal.id);
  path.push({ x: toX, z: toZ });
  return path;
}
