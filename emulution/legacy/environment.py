"""
Environment and terrain system for diverse ecological simulation
"""
import pygame
import numpy as np
import random
import math
from utils import point_in_rect, color_lerp


class TerrainType:
    """Terrain type constants"""
    GRASSLAND = "grassland"
    FOREST = "forest"
    WATER = "water"
    MOUNTAIN = "mountain"


class Terrain:
    """Represents a terrain tile with properties"""
    
    def __init__(self, terrain_type, position, size):
        self.type = terrain_type
        self.position = position  # (x, y)
        self.size = size
        self.properties = self._get_properties()
        self.color = self._get_color()
        self.resource_density = random.uniform(0.5, 1.0)
        
    def _get_properties(self):
        """Get movement and visibility modifiers for terrain"""
        props = {
            TerrainType.GRASSLAND: {"speed_mod": 1.0, "visibility_mod": 1.0, "energy_mod": 1.0},
            TerrainType.FOREST: {"speed_mod": 0.8, "visibility_mod": 0.7, "energy_mod": 0.9},
            TerrainType.WATER: {"speed_mod": 0.5, "visibility_mod": 1.2, "energy_mod": 0.7},
            TerrainType.MOUNTAIN: {"speed_mod": 0.6, "visibility_mod": 1.3, "energy_mod": 0.8},
        }
        return props.get(self.type, props[TerrainType.GRASSLAND])
    
    def _get_color(self):
        """Get base color for terrain type"""
        colors = {
            TerrainType.GRASSLAND: (100, 180, 80),
            TerrainType.FOREST: (40, 100, 40),
            TerrainType.WATER: (60, 120, 200),
            TerrainType.MOUNTAIN: (120, 120, 120),
        }
        return colors.get(self.type, (100, 100, 100))
    
    def get_rect(self):
        """Get pygame rect for this terrain"""
        return pygame.Rect(self.position[0], self.position[1], self.size, self.size)
    
    def contains_point(self, point):
        """Check if point is within this terrain"""
        return point_in_rect(point, (self.position[0], self.position[1], self.size, self.size))


class Environment:
    """Manages terrain, weather, and environmental effects"""
    
    def __init__(self, map_size, tile_size=100):
        self.map_size = map_size
        self.tile_size = tile_size
        self.grid_size = map_size // tile_size
        
        # Generate terrain grid
        self.terrain_grid = self._generate_terrain()
        
        # Weather system
        self.weather_time = 0
        self.current_weather = "clear"
        self.weather_intensity = 0.0
        
        # Hazards
        self.hazards = []
        self.hazard_spawn_timer = 0
        
    def _generate_terrain(self):
        """Generate procedural terrain using perlin-like noise"""
        grid = []
        
        # Simple terrain generation using randomized patches
        for y in range(self.grid_size):
            row = []
            for x in range(self.grid_size):
                # Use position-based seeding for coherent terrain
                noise = self._simple_noise(x * 0.3, y * 0.3)
                
                # Determine terrain type based on noise value
                if noise < 0.2:
                    terrain_type = TerrainType.WATER
                elif noise < 0.5:
                    terrain_type = TerrainType.GRASSLAND
                elif noise < 0.8:
                    terrain_type = TerrainType.FOREST
                else:
                    terrain_type = TerrainType.MOUNTAIN
                
                pos = (x * self.tile_size, y * self.tile_size)
                row.append(Terrain(terrain_type, pos, self.tile_size))
            grid.append(row)
        
        return grid
    
    def _simple_noise(self, x, y):
        """Simple pseudo-noise function for terrain generation"""
        # Simplified noise - in production use proper Perlin/Simplex noise
        return (math.sin(x * 1.5) * math.cos(y * 1.5) + 
                math.sin(x * 3.0 + 1.0) * 0.5 + 
                math.cos(y * 2.0) * 0.5 + 1.5) / 3.0
    
    def get_terrain_at(self, position):
        """Get terrain at specific position"""
        grid_x = int(position[0] // self.tile_size)
        grid_y = int(position[1] // self.tile_size)
        
        if 0 <= grid_x < self.grid_size and 0 <= grid_y < self.grid_size:
            return self.terrain_grid[grid_y][grid_x]
        return None
    
    def apply_terrain_effects(self, creature):
        """Apply terrain effects to creature"""
        terrain = self.get_terrain_at(creature.pos)
        if terrain:
            return terrain.properties
        return {"speed_mod": 1.0, "visibility_mod": 1.0, "energy_mod": 1.0}
    
    def update(self, dt):
        """Update environmental systems"""
        # Update weather
        self.weather_time += dt
        self._update_weather(dt)
        
        # Update hazards
        self._update_hazards(dt)
    
    def _update_weather(self, dt):
        """Update weather patterns"""
        # Simple weather cycle
        cycle_length = 300  # 5 minutes per cycle
        phase = (self.weather_time % cycle_length) / cycle_length
        
        if phase < 0.7:
            self.current_weather = "clear"
            self.weather_intensity = 0.0
        elif phase < 0.85:
            self.current_weather = "rain"
            self.weather_intensity = (phase - 0.7) / 0.15
        else:
            self.current_weather = "storm"
            self.weather_intensity = 1.0
    
    def _update_hazards(self, dt):
        """Update environmental hazards"""
        self.hazard_spawn_timer -= dt
        
        # Spawn new hazards occasionally
        if self.hazard_spawn_timer <= 0 and random.random() < 0.1:
            self._spawn_hazard()
            self.hazard_spawn_timer = random.uniform(30, 60)
        
        # Update existing hazards
        for hazard in self.hazards[:]:
            hazard["lifetime"] -= dt
            if hazard["lifetime"] <= 0:
                self.hazards.remove(hazard)
    
    def _spawn_hazard(self):
        """Spawn a random environmental hazard"""
        hazard_types = ["fire", "flood", "storm"]
        hazard = {
            "type": random.choice(hazard_types),
            "position": (random.uniform(0, self.map_size), random.uniform(0, self.map_size)),
            "radius": random.uniform(30, 80),
            "lifetime": random.uniform(10, 30),
            "damage": 0.5
        }
        self.hazards.append(hazard)
    
    def render(self, screen, offset_x, offset_y):
        """Render terrain to screen"""
        for row in self.terrain_grid:
            for tile in row:
                rect = tile.get_rect()
                rect.x += offset_x
                rect.y += offset_y
                
                # Vary color slightly based on resource density
                color_variation = int(tile.resource_density * 30)
                adjusted_color = tuple(min(255, c + color_variation) for c in tile.color)
                
                pygame.draw.rect(screen, adjusted_color, rect)
                pygame.draw.rect(screen, (0, 0, 0), rect, 1)  # Border
        
        # Render hazards
        self._render_hazards(screen, offset_x, offset_y)
    
    def _render_hazards(self, screen, offset_x, offset_y):
        """Render environmental hazards"""
        for hazard in self.hazards:
            pos = (hazard["position"][0] + offset_x, hazard["position"][1] + offset_y)
            radius = hazard["radius"]
            
            # Pulsing effect
            pulse = math.sin(self.weather_time * 5) * 0.2 + 0.8
            current_radius = int(radius * pulse)
            
            # Color based on hazard type
            colors = {
                "fire": (255, 100, 0),
                "flood": (0, 100, 255),
                "storm": (150, 150, 150)
            }
            color = colors.get(hazard["type"], (200, 200, 0))
            
            # Draw hazard with transparency
            s = pygame.Surface((current_radius * 2, current_radius * 2), pygame.SRCALPHA)
            pygame.draw.circle(s, (*color, 100), (current_radius, current_radius), current_radius)
            screen.blit(s, (pos[0] - current_radius, pos[1] - current_radius))

