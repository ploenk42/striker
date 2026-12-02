// A stand-in for the host's "herdr" module under node (bridge.sim.mjs). S is the host's state: one for every copy of
// the mod, as in the app, where each part of the frame runs its own copy of the code over the same spaces,
// terminals and shared state.
export const S = {
  spaces: [], panes: [], terminals: [], agents: [], machines: [], shared: new Map(), runs: [], execs: [],
  sets: [], // the keys of shared state as they were written, one entry per write: every write redraws every part
  exec: async (_cmd, _args, _opts) => ({ code: 1, stdout: "", stderr: "" }), layout: {}, checking: false, onRun: null,
  props: {}, window: { platform: "linux", visible: true },
};
// what crosses the line between the host and a mod is a value, never a shared object
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const spaces = () => S.spaces;
export const panes = () => S.panes;
export const terminals = () => S.terminals;
export const agents = () => S.agents;
export const machines = () => S.machines;
export const shared = (k) => copy(S.shared.get(k));
export const setShared = (k, v) => { S.sets.push(k); S.shared.set(k, copy(v ?? null)); return null; };
export const run = (name, args) => { S.runs.push([name, copy(args)]); S.onRun?.(name, args); return null; };
export const exec = (cmd, args, opts) => { S.execs.push([cmd, args, opts]); return S.exec(cmd, args, opts); };
export const layout = () => copy(S.layout);
export const checking = () => S.checking;
export const settings = () => ({});
export const window = () => S.window;
export const props = () => S.props;
export const setAgentOrder = () => null;
export const openOverlay = () => "o1";
export const closeOverlay = () => null;
export const home = () => "/nowhere";
export const nextCommand = () => new Promise(() => {});
