import { bakeGround } from "./shared.ts";
import type { Terrain } from "../host/protocol.ts";
const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (e: MessageEvent<{ id: number; terrain: Terrain; res: number }>) => {
  const img = bakeGround(e.data.terrain, e.data.res);
  scope.postMessage({ id: e.data.id, img }, [img.data.buffer]);
};
