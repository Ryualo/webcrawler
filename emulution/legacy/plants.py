"""
Plant and food system for evolution simulation
Featuring spreading plants, clustering, and energy boost mechanics
"""
import pygame
import numpy as np
import random
import math
from utils import distance, clamp


class PlantType:
    """Plant type constants"""
    GREEN_FOOD = "green_food"  # All plants are green food sources


class Plant:
    """Represents a plant/food source in the ecosystem"""
    
    def __init__(self, pos, plant_type=PlantType.GREEN_FOOD, size=5.0):
        self.pos = np.array(pos, dtype=float)
        self.type = plant_type
        self.size = size
        self.max_size = 15.0
        self.growth_rate = 1.0  # 10x FASTER: Reach max size in ~10 seconds (was 0.1 = 100 seconds)
        self.energy_value = 25.0  # All plants provide same energy
        self.spread_cooldown = 0.0
        self.spread_interval = 1.0  # 3x MORE SPREADING: Every 1 second (was 3.0)
        self.alive = True
        self.being_eaten = False
        self.transfer_ready = False  # Ready to be dispersed by prey
        
        # Visual properties - BLUE for easy detection
        self.pulse_timer = random.uniform(0, math.pi * 2)
        self.color = (80, 150, 255)  # Blue color for prey to detect and eat
    
    def update(self, dt, nearby_plants, map_size):
        """Update plant growth and spreading"""
        if not self.alive:
            return
        
        # Grow over time
        if self.size < self.max_size:
            self.size += self.growth_rate * dt
            self.size = min(self.size, self.max_size)
        
        # Mark as ready for transfer when max size reached
        if self.size >= self.max_size and not self.transfer_ready:
            self.transfer_ready = True
        
        # Pulse effect
        self.pulse_timer += dt * 2
        
        # Spread cooldown
        self.spread_cooldown -= dt
    
    def can_spread(self):
        """Check if plant can spread/reproduce - ONLY at max size for survival"""
        return self.alive and self.spread_cooldown <= 0 and self.size >= self.max_size * 0.95
    
    def spread(self, map_size):
        """Create a new plant nearby"""
        if not self.can_spread():
            return None
        
        # Spawn near parent with some randomness
        spread_distance = random.uniform(30, 80)
        angle = random.uniform(0, math.pi * 2)
        
        new_pos = self.pos + np.array([
            math.cos(angle) * spread_distance,
            math.sin(angle) * spread_distance
        ])
        
        # Clamp to map bounds
        new_pos = np.clip(new_pos, 10, map_size - 10)
        
        # Reset spread cooldown
        self.spread_cooldown = self.spread_interval + random.uniform(-0.5, 0.5)
        
        # Create offspring
        return Plant(new_pos, self.type, size=3.0)
    
    def consume(self):
        """Mark plant as consumed"""
        self.alive = False
        self.being_eaten = True
        return self.energy_value
    
    def render(self, screen, offset_x, offset_y):
        """Render plant as organic blob with petal-like growths"""
        if not self.alive:
            return
        
        screen_pos = (int(self.pos[0] + offset_x), int(self.pos[1] + offset_y))
        
        # Pulsing effect (subtle, organic)
        pulse = math.sin(self.pulse_timer) * 0.15 + 1.0
        current_size = self.size * pulse
        
        # Subtle glow for transfer-ready (NOT obvious)
        if self.transfer_ready:
            glow_size = int(current_size * 1.3)
            glow_alpha = 40  # Very subtle
            glow_surf = pygame.Surface((glow_size * 2, glow_size * 2), pygame.SRCALPHA)
            glow_color = (*self.color[:3], glow_alpha)
            pygame.draw.circle(glow_surf, glow_color, (glow_size, glow_size), glow_size)
            screen.blit(glow_surf, (screen_pos[0] - glow_size, screen_pos[1] - glow_size))
        
        # ========== ORGANIC BLOB WITH PETAL GROWTHS ==========
        # Central blob body (irregular organic shape)
        blob_points = []
        num_blob_sides = 8
        for i in range(num_blob_sides):
            angle = i * (2 * math.pi / num_blob_sides)
            # Add organic irregularity
            irregularity = 0.85 + random.random() * 0.25
            radius = current_size * 0.6 * irregularity
            px = screen_pos[0] + radius * math.cos(angle)
            py = screen_pos[1] + radius * math.sin(angle)
            blob_points.append((int(px), int(py)))
        
        # Draw central blob
        pygame.draw.polygon(screen, self.color, blob_points)
        
        # Petal-like outward growths (4-6 petals depending on size)
        num_petals = 4 if self.size < 8 else 6
        petal_length = current_size * 0.8
        
        for i in range(num_petals):
            angle = i * (2 * math.pi / num_petals) + self.pulse_timer * 0.1
            
            # Petal tip position
            tip_x = screen_pos[0] + petal_length * math.cos(angle)
            tip_y = screen_pos[1] + petal_length * math.sin(angle)
            
            # Petal base positions (two sides)
            base_width = current_size * 0.3
            base_angle_offset = 0.3
            base1_x = screen_pos[0] + (current_size * 0.4) * math.cos(angle - base_angle_offset)
            base1_y = screen_pos[1] + (current_size * 0.4) * math.sin(angle - base_angle_offset)
            base2_x = screen_pos[0] + (current_size * 0.4) * math.cos(angle + base_angle_offset)
            base2_y = screen_pos[1] + (current_size * 0.4) * math.sin(angle + base_angle_offset)
            
            # Draw petal as triangle
            petal_color = tuple(max(0, c - 30) for c in self.color[:3])
            petal_points = [
                (int(tip_x), int(tip_y)),
                (int(base1_x), int(base1_y)),
                (int(base2_x), int(base2_y))
            ]
            pygame.draw.polygon(screen, petal_color, petal_points)
            pygame.draw.polygon(screen, self.color, petal_points, 1)
        
        # Inner core detail (darker center)
        inner_color = tuple(max(0, c - 40) for c in self.color[:3])
        core_size = max(2, int(current_size * 0.35))
        pygame.draw.circle(screen, inner_color, screen_pos, core_size)


class PlantSystem:
    """Manages all plants in the ecosystem"""
    
    def __init__(self, map_size, initial_count=20):
        self.map_size = map_size
        self.plants = []
        self.max_plants = 50
        self.spawn_timer = 0.0
        self.spawn_interval = 5.0
        
        # Spawn initial plants
        for _ in range(initial_count):
            pos = np.random.uniform(50, map_size - 50, 2)
            plant_type = PlantType.GREEN_FOOD  # All plants are green
            self.plants.append(Plant(pos, plant_type))
    
    def update(self, dt):
        """Update all plants"""
        # Update each plant
        for plant in self.plants[:]:
            if not plant.alive:
                self.plants.remove(plant)
                continue
            
            # Get nearby plants for clustering
            nearby = [p for p in self.plants if p != plant and distance(p.pos, plant.pos) < 100]
            plant.update(dt, nearby, self.map_size)
            
            # Spreading logic
            if plant.can_spread() and len(self.plants) < self.max_plants:
                new_plant = plant.spread(self.map_size)
                if new_plant:
                    self.plants.append(new_plant)
        
        # Spawn new plants periodically if population is low
        self.spawn_timer -= dt
        if self.spawn_timer <= 0 and len(self.plants) < self.max_plants // 2:
            self._spawn_plant()
            self.spawn_timer = self.spawn_interval
    
    def _spawn_plant(self):
        """Spawn a new plant at random location"""
        pos = np.random.uniform(50, self.map_size - 50, 2)
        plant_type = PlantType.GREEN_FOOD  # All plants are green
        self.plants.append(Plant(pos, plant_type, size=random.uniform(3, 6)))
    
    def add_plant(self, pos, size=5.0):
        """Add a new plant at specified position (used for prey pooping seeds)"""
        if len(self.plants) < self.max_plants:
            plant_type = PlantType.GREEN_FOOD
            self.plants.append(Plant(pos, plant_type, size=size))
            return True
        return False
    
    def get_plants_in_range(self, pos, range_distance):
        """Get all plants within range of position"""
        return [p for p in self.plants if p.alive and distance(p.pos, pos) <= range_distance]
    
    def transfer_plant(self, plant, new_pos):
        """Transfer plant to new location (dispersed by prey)"""
        if plant.transfer_ready and plant.alive:
            # Create new plant at target location
            new_plant = Plant(new_pos, plant.type, size=plant.size * 0.5)
            self.plants.append(new_plant)
            
            # Reduce original plant size
            plant.size *= 0.5
            plant.transfer_ready = False
            return True
        return False
    
    def render(self, screen, offset_x, offset_y):
        """Render all plants"""
        for plant in self.plants:
            plant.render(screen, offset_x, offset_y)
    
    def get_plant_count(self):
        """Get count of alive plants"""
        return len([p for p in self.plants if p.alive])


# Global plant system
_plant_system = None

def get_plant_system(map_size=700):
    """Get global plant system instance"""
    global _plant_system
    if _plant_system is None:
        _plant_system = PlantSystem(map_size)
    return _plant_system

