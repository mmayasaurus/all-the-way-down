/** Where things are, in metres. The console lies in the x-y plane, facing +z; its middle is the origin. */
import pcb from './pcb.json';

export const MM = 1e-3;
export const PCB = pcb as unknown as {
  w: number;
  h: number;
  chip: [number, number];
  lead: number;
  reach: number;
  pins: Record<'n' | 'e' | 's' | 'w', string[]>;
  goal: Record<string, [number, number]>;
  routes: { net: string; pts: [number, number, number][] }[];
};
/** heights in millimetres */
export const Z = { ground: -13.2, back: -12, board: -2, boardTop: -0.8, chipTop: 1.5, dieTop: 0.05, screen: 4.2, front: 8, frontTop: 9.6 };
export const DIE = { x: PCB.chip[0] * MM, y: PCB.chip[1] * MM, z: Z.dieTop * MM };
export const SCREEN = { x: 0, y: 34, size: 50 };
export const DPAD = { x: -25, y: -44 },
  BUTTONS = { x: 25, y: -44 };
export const BODY = { w: 90, h: 154, r: 17 };
/** key number -> where to press, in millimetres, and how near counts */
export const KEYS: [bit: number, x: number, y: number, r: number][] = [
  [0, DPAD.x - 8, DPAD.y, 6.5],
  [1, DPAD.x + 8, DPAD.y, 6.5],
  [2, DPAD.x, DPAD.y + 8, 6.5],
  [3, DPAD.x, DPAD.y - 8, 6.5],
  [4, BUTTONS.x + 6.6, BUTTONS.y + 4.4, 7],
  [5, BUTTONS.x - 6.6, BUTTONS.y - 4.4, 7],
  [6, 6.5, -57, 5],
  [7, -6.5, -57, 5],
];
