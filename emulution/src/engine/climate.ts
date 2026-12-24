// Time of day, seasons, weather and hazards. Weather keeps the original five-minute cycle
// (70% clear, 15% building rain, 15% storm) and its fire / flood / storm hazards.
import { Rng, TAU, clamp, sin } from "./math.ts";
import { B, CLIMATES, type World } from "./world.ts";

export const DAY_SECONDS = 120, YEAR_SECONDS = 960, WEATHER_CYCLE = 300;
export const HAZARD_TYPES = ["fire", "flood", "storm"] as const;
export interface Hazard { type: number; x: number; y: number; radius: number; life: number; span: number; damage: number }

export class Climatology {
  time = 0;
  daylight = 1;
  season = 0; // -1 winter .. 1 summer, added to temperature
  weather: "clear" | "rain" | "storm" = "clear";
  intensity = 0;
  hazards: Hazard[] = [];
  hazardTimer = 20;

  update(dt: number, world: World, rng: Rng) {
    this.time += dt;
    this.daylight = clamp(0.62 + 0.62 * sin((TAU * this.time) / DAY_SECONDS + 0.5), 0.12, 1);
    this.season = sin((TAU * this.time) / YEAR_SECONDS);
    const phase = (this.time % WEATHER_CYCLE) / WEATHER_CYCLE;
    if (phase < 0.7) { this.weather = "clear"; this.intensity = 0; }
    else if (phase < 0.85) { this.weather = "rain"; this.intensity = (phase - 0.7) / 0.15; }
    else { this.weather = "storm"; this.intensity = 1; }

    this.hazardTimer -= dt * CLIMATES[world.spec.climate].hazard;
    if (this.hazardTimer <= 0) {
      this.hazardTimer = rng.range(18, 45);
      this.spawnHazard(world, rng);
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) if ((this.hazards[i].life -= dt) <= 0) this.hazards.splice(i, 1);
  }

  /** Hazards arise where they make sense: fire in dry vegetation or ash, floods by water. */
  spawnHazard(world: World, rng: Rng, type = -1, x = 0, y = 0) {
    if (type < 0) {
      const i = world.landTiles[rng.int(world.landTiles.length)] ?? 0, b = world.biome[i];
      type = b === B.SHALLOW || b === B.WETLAND || b === B.SHORE ? 1 : b === B.ASH || (this.weather === "clear" && b !== B.SNOW) ? 0 : 2;
      x = ((i % 128) + 0.5) * world.tile;
      y = (Math.floor(i / 128) + 0.5) * world.tile;
    }
    const life = rng.range(12, 28);
    this.hazards.push({ type, x, y, radius: rng.range(55, 130), life, span: life, damage: type === 0 ? 9 : 5 });
  }
}
