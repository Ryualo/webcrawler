import { decodeBaseTile, decodeBuildingTile, decodeRoadTile } from '@/data/tiles';
import { drawNightTile } from '@/map/nightTile';
import { buildChunk } from '@/reconstruction/chunk';

/** Pure functions that may run in a worker. Arguments and results must be structured-cloneable. */
export const tasks = { decodeBuildingTile, decodeRoadTile, decodeBaseTile, buildChunk, drawNightTile };

export type TaskName = keyof typeof tasks;
export type TaskArgs<N extends TaskName> = Parameters<(typeof tasks)[N]>;
export type TaskResult<N extends TaskName> = ReturnType<(typeof tasks)[N]>;
