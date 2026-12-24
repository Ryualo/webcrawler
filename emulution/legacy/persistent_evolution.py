import pygame, numpy as np, math, random, json, os
from plants import PlantSystem, PlantType

# ================= CONFIG =================
pygame.init()
INFO = pygame.display.Info()
W, H = INFO.current_w, INFO.current_h
MAP_SIZE = 700  
OFFSET_X, OFFSET_Y = (W - MAP_SIZE) // 2, (H - MAP_SIZE) // 2

FPS, TIME_SCALE = 60, 1.0
SAVE_DIR = "evolution_vault"
if not os.path.exists(SAVE_DIR): os.makedirs(SAVE_DIR)
BEST_FILE = os.path.join(SAVE_DIR, "generation_history.json")

MAX_TOTAL = 50 
PRED_LIMIT, PREY_LIMIT = 150, 75  # Increased predator energy: 100→150 (50% more survival time)
PRED_REPRO_COST, PREY_REPRO_COST = 30, 20

# UI Scroll offset
ui_scroll_offset = 0

# Neural Network Visualization constants
NN_X = OFFSET_X + MAP_SIZE + 40  # Right side of map
NN_Y = OFFSET_Y + 300  # Under creature details
NN_LAYER_SPACING = 100
NN_NODE_RADIUS = 12
NN_NODE_SPACING = 30

# ================= ENTITY =================
class Creature:
    def __init__(self, predator, pos=None, brain=None, dna=None, elite_lineage=False):
        self.predator = predator
        self.brain = brain if brain else Brain(is_predator=predator)
        self.dna = dna if dna else "".join(random.choice("ATGC") for _ in range(8))
        self.pos = np.array(pos, dtype=float) if pos is not None else np.random.rand(2) * MAP_SIZE
        self.vel = np.zeros(2)
        self.angle = random.uniform(0, math.tau)
        self.energy = 60.0
        self.kills, self.age = 0, 0
        self.layer, self.focus_level = 0, 0.1 
        self.ability_cooldown = 0
        self.migrating = False
        self.scanning = False
        self.scan_timer = 0
        self.migration_timer = 0
        self.migration_target = None
        self.migration_duration = 0
        
        # Extract genetic traits directly from brain weights
        self.genetic_traits = self._extract_genetic_traits()
        
        # Personality based on genetic traits
        self.personality = self._determine_personality()
        
        # Elite/Apex tracking
        self.elite_status = False
        self.apex_status = False
        self.elite_timer = 0
        self.apex_timer = 0
        self.consecutive_survival = 0
        
        # Decision making
        self.hunger_level = 0.0
        self.idle_timer = 0.0
        self.last_action = "none"
        
        # ========== ELITE LINEAGE TRACKING ==========
        # User requirement: "keep track of survivor DNA codes so u can do it in the next round"
        # Tracks whether creature was spawned from elite dynasty DNA (True) or fresh random (False)
        self.elite_lineage = elite_lineage
        
        # ========== CHASE TARGET LOCKING ==========
        # Fix: Predator shows "CHASING" but freezes when prey leaves FOV during turns
        # Solution: Lock onto target for 2.5s to maintain pursuit through temporary FOV loss
        self.chase_target = None  # Currently chased prey
        self.chase_lock_timer = 0.0  # Time remaining on chase lock
        
        # ========== PREY DIGESTION & POOPING SYSTEM ==========
        # User requirement: "the food should spread as the prey poop ykyk br"
        self.digestion_timer = 0.0  # Time until prey poops plant seed
        self.digestion_duration = 8.0  # Poop after 8 seconds of digestion
        
        # ========== LEARNING & ADAPTATION MODE ==========
        # User requirement: "Add unnecessary mode that affects their learning and adapating"
        # Young creatures explore randomly (learning), older creatures become efficient (adapted)
        self.learning_mode = True  # Start in learning mode (exploration)
        self.adaptation_level = 0.0  # 0 = pure learning, 1 = fully adapted
        self.exploration_noise = random.uniform(0.2, 0.5)  # Genetic exploration intensity
        self.learning_energy_cost = 1.3  # Energy cost multiplier when learning (30% more)
        
        # Store NN activations for visualization
        self.nn_inputs = np.zeros(5)  # 5 inputs for both predators and prey
        self.hidden_activations = np.zeros(8)  # 8 hidden neurons
        self.outputs = np.zeros(2)
        
        # ========== SMELL TRACKING SYSTEM ==========
        self.smell_memory = []  # List of recent prey positions with timestamps
        self.current_smell_target = None  # Currently tracked prey position
        self.smell_confidence = 0.0  # Confidence in current smell trail (0-1)
        self.smell_trail = []  # Recent smell trail positions for visualization
        self.smell_detection_range = 350  # How far predators can smell
        self.smell_memory_duration = 8.0  # How long smells last in memory
        
        # Enhanced tracking for strategists/stalkers
        if self.predator:
            # Personality-based smell enhancements
            if self.personality == "STALKER":
                self.smell_detection_range = 450
                self.smell_memory_duration = 12.0
            elif self.personality == "STRATEGIST":
                self.smell_detection_range = 400
                self.smell_memory_duration = 10.0
            elif self.personality == "PACK_HUNTER":
                self.smell_detection_range = 380
                # Pack hunters share smell info (implemented in update)
        
    def _extract_genetic_traits(self):
        """Extract meaningful traits from SMARTER brain structure (3 layers)"""
        traits = {}
        # Intel: combination of all layer complexities
        traits['intel'] = (np.mean(np.abs(self.brain.w1)) * 0.3 + 
                          np.mean(np.abs(self.brain.w2)) * 0.3 + 
                          np.mean(np.abs(self.brain.w3)) * 0.4)
        # Aggression: output layer variance (w3 is now output)
        traits['aggression'] = np.std(self.brain.w3) * 0.4
        # Caution: early processing sensitivity (input→hidden1)
        traits['caution'] = np.mean(np.abs(self.brain.w1[:3, :])) * 0.3
        traits['persistence'] = np.mean(self.brain.w2.flatten()) * 0.2 + 0.5
        traits['speed'] = np.mean(np.abs(self.brain.w1[2, :])) * 0.3 + 0.5
        traits['social'] = np.mean(np.abs(self.brain.w1[3:, :])) * 0.2
        traits['reaction'] = np.std(self.brain.w1) * 0.2
        return traits
    
    def _determine_personality(self):
        """Determine personality based on genetic trait combinations"""
        traits = self.genetic_traits
        
        if self.predator:
            if traits['intel'] > 0.7 and traits['aggression'] < 0.4 and traits['caution'] > 0.5:
                return "STRATEGIST"
            elif traits['aggression'] > 0.6 and traits['reaction'] > 0.4:
                return "BERSERKER"
            elif traits['caution'] > 0.6 and traits['persistence'] > 0.6:
                return "STALKER"
            elif traits['persistence'] > 0.7 and traits['aggression'] < 0.5:
                return "PERSISTENT"
            elif traits['intel'] > 0.6 and traits['aggression'] > 0.5 and traits['caution'] > 0.4:
                return "TACTICIAN"
            elif traits['speed'] > 0.7 and traits['aggression'] > 0.4:
                return "CHASER"
            elif traits['social'] > 0.6 and traits['intel'] > 0.5:
                return "PACK_HUNTER"
            elif traits['caution'] < 0.3 and traits['aggression'] < 0.3:
                return "SCAVENGER"
            else:
                if traits['intel'] > 0.5:
                    return "HUNTER"
                elif traits['speed'] > 0.6:
                    return "SPRINTER"
                else:
                    return "AMBUSHER"
        else:
            if traits['intel'] > 0.7 and traits['caution'] > 0.6:
                return "SAGE"
            elif traits['caution'] > 0.7 and traits['reaction'] > 0.5:
                return "NERVOUS"
            elif traits['persistence'] > 0.6 and traits['social'] > 0.5:
                return "GRAZER"
            elif traits['intel'] > 0.6 and traits['caution'] > 0.5:
                return "SENTRY"
            elif traits['speed'] > 0.7 and traits['reaction'] > 0.5:
                return "FLEEING"
            elif traits['social'] > 0.7:
                return "HERDING"
            elif traits['caution'] < 0.3 and traits['speed'] < 0.4:
                return "CURIOUS"
            elif traits['aggression'] > 0.5:
                return "DEFIANT"
            else:
                if traits['speed'] > 0.6:
                    return "FORAGER"
                elif traits['caution'] > 0.5:
                    return "ALERT"
                else:
                    return "PASSIVE"
    
    def update(self, dt, others):
        self.age += dt
        self.consecutive_survival += dt
        self.hunger_level = 1.0 - (self.energy / 100.0)
        
        weight = 1.0 if self.predator else 0.4
        energy_cost = (4 + np.sum(self.vel**2) * 0.0002) * weight * dt
        
        if self.predator:
            if self.personality == "BERSERKER":
                energy_cost *= 1.3
            elif self.personality == "STALKER":
                energy_cost *= 0.8
            elif self.personality == "PACK_HUNTER":
                energy_cost *= 0.9
        
        self.energy -= energy_cost
        
        # ========== PREY MUST EAT PLANTS TO SURVIVE ==========
        # Prey have NEGATIVE energy balance - they MUST find and eat plants
        if not self.predator: 
            decay_rate = -6.0  # Net energy loss over time
            if self.personality == "GRAZER":
                decay_rate *= 0.8  # Grazers slightly more efficient
            elif self.personality == "CURIOUS":
                decay_rate *= 1.2  # Curious ones burn more energy exploring
            self.energy += decay_rate * dt  # This is negative, so energy decreases
        
        if self.ability_cooldown > 0: self.ability_cooldown -= dt
        if self.migration_timer > 0: self.migration_timer -= dt
        if self.idle_timer > 0: self.idle_timer -= dt
        
        if self.migrating:
            self.migration_duration -= dt
            if self.migration_duration <= 0:
                self.migrating = False
                self.migration_target = None
        
        if self.elite_timer > 0: self.elite_timer -= dt
        if self.apex_timer > 0: self.apex_timer -= dt
        
        if self.predator:
            if self.hunger_level > 0.7 and self.idle_timer > 2.0:
                self._start_migration()
            
            if self.kills >= 2 or (self.kills >= 1 and self.age > 20):
                self.elite_status = True
                self.elite_timer = 5.0
            if self.kills >= 4 or (self.kills >= 2 and self.age > 40):
                self.apex_status = True
                self.apex_timer = 7.0
        else:
            if self.age > 30 or self.consecutive_survival > 40:
                self.elite_status = True
                self.elite_timer = 5.0
            if self.age > 60 or self.consecutive_survival > 80:
                self.apex_status = True
                self.apex_timer = 7.0
        
        if self.elite_timer <= 0: self.elite_status = False
        if self.apex_timer <= 0: self.apex_status = False
        
        if self.energy <= 0: return "dead"

        # FIXED: Prey have 330° FOV (except 30° blind spot behind)
        base_v_range = 240 if self.predator else 140
        base_v_fov = 60 if self.predator else 330  # 330 degrees for prey
        
        v_range = base_v_range * (0.8 + self.genetic_traits['intel'] * 0.4)
        v_fov = base_v_fov * (0.7 + self.genetic_traits['caution'] * 0.6)
        
        self.v_range = v_range
        self.v_fov = v_fov
        
        # Ray casting for vision (5 rays as shown in the image)
        ray_angles = [-60, -30, 0, 30, 60]  # 5 rays at different angles
        ray_hits = [1.0] * 5  # Default to max distance
        ray_types = [0] * 5   # 0 = nothing, 1 = prey, 2 = predator, 3 = same type, 4 = plant (BLUE FOOD)
        ray_in_fov = [True] * 5  # Track if ray detection is within FOV (not blind spot)
        ray_priorities = [0] * 5  # Priority of detection: 10=urgent, 5=important, 1=low
        
        for i, angle_offset in enumerate(ray_angles):
            ray_angle = self.angle + math.radians(angle_offset)
            ray_dir = np.array([math.cos(ray_angle), math.sin(ray_angle)])
            
            # Check if this ray is within creature's FOV (not in blind spot)
            # Prey: 330° FOV (blind spot at back ±15°)
            # Predator: 60° FOV (narrow forward vision)
            in_fov = abs(angle_offset) <= (v_fov / 2)
            ray_in_fov[i] = in_fov
            
            min_dist = v_range
            hit_type = 0
            
            for o in others:
                if o is self:
                    continue
                    
                dist = np.linalg.norm(o.pos - self.pos)
                
                # Check if object is within ray range
                if dist < v_range:
                    # Simple ray-object intersection check
                    to_obj = o.pos - self.pos
                    dot_product = np.dot(to_obj, ray_dir)
                    
                    if dot_product > 0:  # Object is in front of ray direction
                        # Distance from ray to object (perpendicular distance)
                        perp_dist = np.linalg.norm(to_obj - ray_dir * dot_product)
                        
                        # If object is close enough to the ray
                        if perp_dist < 15:  # Ray width
                            # Check if this is the closest hit
                            if dot_product < min_dist:
                                min_dist = dot_product
                                
                                # Determine type based on relationship
                                if o.predator == self.predator:
                                    hit_type = 3  # Same type
                                elif self.predator and not o.predator:
                                    hit_type = 1  # Prey (for predator)
                                elif not self.predator and o.predator:
                                    hit_type = 2  # Predator (for prey)
            
            # ========== PLANT DETECTION FOR AI VISION ==========
            # Check if plants are visible in this ray (AI learns to find food)
            if hasattr(world, 'plant_system') and not self.predator:
                nearby_plants = world.plant_system.get_plants_in_range(self.pos, v_range)
                
                for plant in nearby_plants:
                    if not plant.alive:
                        continue
                    
                    dist = np.linalg.norm(plant.pos - self.pos)
                    
                    if dist < v_range:
                        to_plant = plant.pos - self.pos
                        dot_product = np.dot(to_plant, ray_dir)
                        
                        if dot_product > 0:  # Plant is in front of ray
                            perp_dist = np.linalg.norm(to_plant - ray_dir * dot_product)
                            
                            if perp_dist < 15:  # Ray width
                                if dot_product < min_dist:
                                    min_dist = dot_product
                                    hit_type = 4  # Plant detected (GREEN = FOOD)
            
            ray_hits[i] = min_dist / v_range  # Normalize to 0-1
            ray_types[i] = hit_type
            
            # ========== PRIORITY SYSTEM: FOV-AWARE DECISION MAKING ==========
            # Calculate priority for this detection based on type, distance, and FOV
            priority = 0
            normalized_dist = ray_hits[i]  # 0.0 = very close, 1.0 = far away
            
            if hit_type == 2 and not self.predator:  # PREDATOR detected by PREY
                # CRITICAL: Only flee from predators VISIBLE in FOV (not blind spot!)
                if in_fov and normalized_dist < 0.5:
                    priority = 10  # URGENT - visible threat close
                elif in_fov:
                    priority = 6   # HIGH - visible threat
                else:
                    priority = 1   # LOW - blind spot (can't see, don't panic)
                    
            elif hit_type == 1 and self.predator:  # PREY detected by PREDATOR
                # Hunt visible prey aggressively
                if in_fov and normalized_dist < 0.6:
                    priority = 8   # HIGH - good hunting opportunity
                elif in_fov:
                    priority = 5   # MEDIUM - visible prey
                else:
                    priority = 1   # LOW - blind spot
                    
            elif hit_type == 4 and not self.predator:  # FOOD (blue plant) detected by PREY
                # Seek food when safe
                if in_fov and normalized_dist < 0.7:
                    priority = 5   # IMPORTANT - close food
                elif in_fov:
                    priority = 3   # MEDIUM - visible food
                else:
                    priority = 1   # LOW - blind spot food
                    
            elif hit_type == 3:  # Same type detected
                priority = 2 if in_fov else 1  # LOW priority
                
            else:  # Nothing detected (hit_type == 0)
                priority = 0
            
            ray_priorities[i] = priority
        
        # Calculate speed and angular velocity
        speed = np.linalg.norm(self.vel) / 15.0  # Normalized
        angular_vel = (self.angle - self.prev_angle if hasattr(self, 'prev_angle') else 0) / dt if dt > 0 else 0
        angular_vel = min(1.0, max(-1.0, angular_vel / 10.0))  # Normalized
        
        # Store current angle for next frame
        self.prev_angle = self.angle
        
        # Create neural network inputs (5 ray distances + 5 ray types + speed + angular velocity = 12 inputs)
        # Ray types: 0=nothing, 1=prey, 2=predator, 3=same, 4=plant (AI learns BLUE=food)
        self.nn_inputs = np.array([
            ray_hits[0], ray_types[0] / 4.0,  # Normalize 0-4 to 0-1
            ray_hits[1], ray_types[1] / 4.0,
            ray_hits[2], ray_types[2] / 4.0,
            ray_hits[3], ray_types[3] / 4.0,
            ray_hits[4], ray_types[4] / 4.0,
            speed,
            angular_vel
        ])
        
        # Run neural network
        res = self.brain.forward(self.nn_inputs)
        self.hidden_activations = self.brain.hidden_activations if hasattr(self.brain, 'hidden_activations') else np.zeros(8)
        self.outputs = res
        
        # ========== LEARNING & ADAPTATION MODE ==========
        # Young creatures explore randomly (learning), older become efficient (adapted)
        # Update adaptation level based on age (0 at birth → 1 at age 100)
        self.adaptation_level = min(1.0, self.age / 100.0)
        
        # Still in learning mode if less than 60% adapted
        self.learning_mode = self.adaptation_level < 0.6
        
        # Add exploration noise when learning (random actions to discover strategies)
        if self.learning_mode:
            # Noise intensity decreases as creature adapts (max when young, less when older)
            noise_intensity = self.exploration_noise * (1.0 - self.adaptation_level)
            exploration_noise = np.random.randn(2) * noise_intensity
            self.outputs += exploration_noise
            # Clamp outputs to valid range [-1, 1]
            self.outputs = np.clip(self.outputs, -1, 1)
        
        # ========== SMELL DETECTION SYSTEM - NEW ==========
        strongest_smell = 0.0
        smell_target = None
        smell_direction = 0.0
        
        if self.predator:
            # Clear old smells from memory
            current_time = pygame.time.get_ticks() / 1000.0
            self.smell_memory = [(pos, time) for pos, time in self.smell_memory 
                                if current_time - time < self.smell_memory_duration]
            
            # Detect prey through smell (works even outside FOV)
            for o in others:
                if o is self or o.predator:
                    continue  # Only track prey
                    
                dist = np.linalg.norm(o.pos - self.pos)
                
                # Check if prey is within smell range (even if not in FOV)
                if dist < self.smell_detection_range:
                    # Calculate smell intensity based on distance and freshness
                    smell_intensity = 1.0 - (dist / self.smell_detection_range)
                    
                    # Prey that just moved leaves stronger smell
                    speed_factor = min(1.0, np.linalg.norm(o.vel) / 10.0)
                    smell_intensity *= (0.7 + speed_factor * 0.3)
                    
                    # Add to smell memory
                    self.smell_memory.append((o.pos.copy(), current_time))
                    
                    # Track strongest current smell
                    if smell_intensity > strongest_smell:
                        strongest_smell = smell_intensity
                        smell_target = o.pos.copy()
            
            # Process smell memory to find patterns
            if self.smell_memory and self.personality in ["STRATEGIST", "STALKER", "TACTICIAN"]:
                # Analyze recent smells to predict movement
                recent_smells = [pos for pos, time in self.smell_memory 
                               if current_time - time < 3.0]
                
                if len(recent_smells) >= 2:
                    # Calculate average movement direction
                    movements = []
                    for i in range(1, len(recent_smells)):
                        movements.append(recent_smells[i] - recent_smells[i-1])
                    
                    if movements:
                        avg_movement = np.mean(movements, axis=0)
                        if np.linalg.norm(avg_movement) > 5:  # Significant movement
                            # Predict future position
                            predicted_pos = recent_smells[-1] + avg_movement * 2.0
                            predicted_pos = np.clip(predicted_pos, 0, MAP_SIZE)
                            
                            # Blend prediction with current strongest smell
                            if smell_target is not None:
                                blend_factor = self.genetic_traits['intel'] * 0.5
                                smell_target = smell_target * (1 - blend_factor) + predicted_pos * blend_factor
                            else:
                                smell_target = predicted_pos
            
            # Update current smell target
            if smell_target is not None:
                # Personality affects how predators react to smells
                reactiveness = 0.7
                
                if self.personality == "BERSERKER":
                    reactiveness = 0.9  # React strongly to any smell
                elif self.personality == "STALKER":
                    reactiveness = 0.8  # Carefully follow smells
                elif self.personality == "STRATEGIST":
                    reactiveness = 0.6  # Strategic about following smells
                elif self.personality == "SCAVENGER":
                    reactiveness = 0.4  # Less motivated by smells
                
                if strongest_smell > 0.3 * reactiveness:
                    self.current_smell_target = smell_target
                    self.smell_confidence = strongest_smell * reactiveness
                    
                    # Store trail for visualization
                    self.smell_trail.append((self.current_smell_target.copy(), current_time))
                    # Keep only recent trail points
                    self.smell_trail = [(pos, time) for pos, time in self.smell_trail 
                                       if current_time - time < 5.0]
                else:
                    self.smell_confidence = max(0, self.smell_confidence - dt * 0.5)
                    if self.smell_confidence < 0.1:
                        self.current_smell_target = None
            else:
                self.smell_confidence = max(0, self.smell_confidence - dt * 0.5)
                if self.smell_confidence < 0.1:
                    self.current_smell_target = None
            
            # Pack hunters can "share" smell info
            if self.personality == "PACK_HUNTER" and self.current_smell_target is not None:
                for o in others:
                    if o is self or not o.predator:
                        continue
                        
                    if np.linalg.norm(o.pos - self.pos) < 150:  # Nearby pack members
                        # Share smell information
                        if o.current_smell_target is None or self.smell_confidence > o.smell_confidence:
                            o.current_smell_target = self.current_smell_target.copy()
                            o.smell_confidence = self.smell_confidence * 0.8

        # Personality-based behavior - FIXED: No more spinning
        if self.predator:
            # ========== PRIORITY-BASED HUNTING: Only chase VISIBLE prey in FOV ==========
            # Check highest priority prey detection
            max_prey_priority = 0
            prey_detected = False
            
            for i in range(5):
                if ray_types[i] == 1:  # Prey detected
                    max_prey_priority = max(max_prey_priority, ray_priorities[i])
                    if ray_priorities[i] >= 5:  # High priority visible prey
                        prey_detected = True
            
            # ========== URGENT HUNTING: Low-energy predators hunt aggressively ==========
            # User requirement: "predator would pass when their energy is low and freeze"
            # Solution: Lower priority threshold when desperate (no more freezing!)
            energy_percentage = self.energy / PRED_LIMIT
            
            if energy_percentage < 0.3:  # Below 30% - DESPERATE (starving!)
                priority_threshold = 3  # Chase even medium-priority prey
                speed_multiplier = 1.5  # Hunt faster
            elif energy_percentage < 0.5:  # Below 50% - URGENT (very hungry)
                priority_threshold = 4  # Lower standards
                speed_multiplier = 1.2  # Hunt faster
            else:  # Normal energy
                priority_threshold = 5  # Normal standards
                speed_multiplier = 1.0
            
            # ========== CHASE TARGET LOCKING: Fix freezing during turns ==========
            # Problem: Prey leaves FOV during aggressive turn → chase breaks → predator freezes
            # Solution: Lock onto target for 2.5s to maintain pursuit through temporary FOV loss
            
            # Decrease chase lock timer
            if self.chase_lock_timer > 0:
                self.chase_lock_timer -= dt
            
            # Chase if: (1) New prey detected in FOV, OR (2) Active chase lock
            prey_in_fov = prey_detected and max_prey_priority >= priority_threshold
            has_locked_target = self.chase_lock_timer > 0 and self.chase_target is not None
            should_chase = prey_in_fov or has_locked_target
            
            if should_chase:
                # If NEW prey detected in FOV: Lock onto closest prey
                if prey_in_fov:
                    closest_prey = None
                    closest_dist = v_range
                    
                    for o in others:
                        if o is self or o.predator:
                            continue
                        
                        dist = np.linalg.norm(o.pos - self.pos)
                        if dist < closest_dist:
                            closest_dist = dist
                            closest_prey = o
                    
                    if closest_prey:
                        # LOCK TARGET for 2.5 seconds
                        self.chase_target = closest_prey
                        self.chase_lock_timer = 2.5
                
                # Chase the LOCKED target (even if outside FOV now!)
                if self.chase_target:
                    target_vector = self.chase_target.pos - self.pos
                    target_angle = math.atan2(target_vector[1], target_vector[0])
                    angle_diff = (target_angle - self.angle + math.pi) % math.tau - math.pi
                    
                    # Turn towards prey
                    self.angle += angle_diff * 5.0 * dt
                    
                    # Move forward (faster when desperate!)
                    self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * (400 * speed_multiplier * dt)
                    self.last_action = "CHASING"
            
            # ========== SMELL-BASED CHASE: Detect nearby prey outside FOV ==========
            # User requirement: "make sure predator smell near their prey so they can detect even if it is not far from FOV"
            # Solution: Chase by smell when prey is nearby but outside visual range
            elif self.current_smell_target is not None and self.smell_confidence > 0.6:
                # Prey detected by smell (works even outside FOV!)
                smell_dist = np.linalg.norm(self.current_smell_target - self.pos)
                
                # Only chase if smell is VERY close (nearby but outside FOV)
                if smell_dist < 200:
                    # Turn toward smell direction
                    to_smell = self.current_smell_target - self.pos
                    smell_angle = math.atan2(to_smell[1], to_smell[0])
                    angle_diff = (smell_angle - self.angle + math.pi) % (2 * math.pi) - math.pi
                    
                    # Turn aggressively toward smell
                    self.angle += angle_diff * 6.0 * dt
                    
                    # Chase at full hunting speed (use speed_multiplier from urgent hunting)
                    self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * (400 * speed_multiplier * dt)
                    self.last_action = "CHASING_SMELL"
            
            elif self.hunger_level > 0.6:
                # Use smell to guide migration if available
                if self.current_smell_target is not None and self.smell_confidence > 0.4:
                    # Follow smell trail instead of random migration
                    self.migrating = True
                    self.migration_target = self.current_smell_target
                    self.migration_duration = 4.0
                    self.last_action = "SNIFFING"
                elif not self.migrating:
                    self._start_migration()
            
            elif not self.migrating:
                # ========== ACTIVE PATROL: No more freezing! ==========
                # User requirement: "Remove wandering for predators gng they just freezeeeee"
                # Problem: Neural network outputs too small (0.01 * 200 = 2 speed = looks frozen)
                # Solution: Constant speed patrol with random turning (always moving)
                
                # Random turning for exploration
                self.angle += (random.random() - 0.5) * 2.5 * dt
                
                # Constant forward speed (NEVER freeze!)
                self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * 180 * dt
                self.last_action = "PATROLLING"
        
        else:  # Prey behavior
            # ========== PRIORITY-BASED FLEEING: Only flee from VISIBLE predators in FOV ==========
            # User requirement: "They shouldn't run when a predator is at their back"
            # Prey should NOT panic about predators in blind spot (back)
            predator_near = False
            max_predator_priority = 0
            
            for i in range(5):
                if ray_types[i] == 2:  # Predator detected
                    max_predator_priority = max(max_predator_priority, ray_priorities[i])
            
            # Only flee if HIGH PRIORITY predator (priority >= 6 = visible in FOV, close/medium)
            # Predators in blind spot have priority 1, so prey won't panic (realistic!)
            predator_near = max_predator_priority >= 6
            
            # ========== SMART PLANT EATING: Hungry prey actively seek food when safe ==========
            # User requirement: "prey should eat if their energy is low and if they are not in danger"
            energy_percentage = self.energy / PREY_LIMIT
            is_hungry = energy_percentage < 0.75  # Below 75% energy (more proactive survival)
            is_safe = max_predator_priority < 6  # No urgent predator threats
            is_desperate = energy_percentage < 0.3  # Below 30% energy - EMERGENCY MODE!
            
            seeking_food = False
            # Emergency mode: Desperate prey (< 30% energy) risk danger for food survival
            if ((is_hungry and is_safe) or is_desperate) and hasattr(world, 'plant_system'):
                # Find nearest plant
                nearby_plants = world.plant_system.get_plants_in_range(self.pos, 300)
                if nearby_plants:
                    # Filter for alive plants
                    alive_plants = [p for p in nearby_plants if p.alive]
                    if alive_plants:
                        nearest_plant = min(alive_plants, key=lambda p: np.linalg.norm(p.pos - self.pos))
                        dist_to_plant = np.linalg.norm(nearest_plant.pos - self.pos)
                        
                        if dist_to_plant < 100:  # Plant is close enough to pursue
                            # Move toward plant intelligently
                            to_plant = nearest_plant.pos - self.pos
                            plant_angle = math.atan2(to_plant[1], to_plant[0])
                            angle_diff = (plant_angle - self.angle + math.pi) % math.tau - math.pi
                            
                            # Turn toward plant
                            self.angle += angle_diff * 6.0 * dt
                            # Move toward plant
                            self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * 250 * dt
                            self.last_action = "SEEKING_FOOD"
                            seeking_food = True
            
            if not seeking_food and predator_near:
                # Find closest predator and flee
                closest_predator = None
                closest_dist = v_range
                
                for o in others:
                    if o is self or not o.predator:
                        continue
                    
                    dist = np.linalg.norm(o.pos - self.pos)
                    if dist < closest_dist:
                        closest_dist = dist
                        closest_predator = o
                
                if closest_predator:
                    # Calculate actual distance for panic mode
                    predator_distance = np.linalg.norm(closest_predator.pos - self.pos)
                    
                    # Flee away from predator
                    flee_vector = self.pos - closest_predator.pos
                    flee_angle = math.atan2(flee_vector[1], flee_vector[0])
                    
                    # ========== SMART EVASION: Zigzag pattern makes prey harder to catch ==========
                    # User requirement: "Prey is quite dumb brrr" - Make them smarter!
                    # Add oscillating movement to confuse predators
                    zigzag_offset = math.sin(self.age * 5.0) * 0.4  # Oscillate based on age
                    flee_angle += zigzag_offset
                    
                    angle_diff = (flee_angle - self.angle + math.pi) % math.tau - math.pi
                    
                    # Turn away from predator (aggressive turning)
                    self.angle += angle_diff * 8.0 * dt
                    
                    # ========== PANIC MODE: Extra speed burst when predator very close ==========
                    if predator_distance < 50:
                        flee_speed = 700  # PANIC SPEED! (40% faster)
                        self.last_action = "PANICKING"
                    elif predator_distance < 100:
                        flee_speed = 600  # Urgent fleeing
                        self.last_action = "FLEEING"
                    else:
                        flee_speed = 500  # Normal flee speed
                        self.last_action = "FLEEING"
                    
                    # Move forward with distance-based urgency
                    self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * flee_speed * dt
            elif not seeking_food:
                # Normal wandering based on neural network (only if not seeking food or fleeing)
                # FIX CIRCLING: Clamp thrust to forward-only (prevent backward movement)
                thrust = max(0, self.outputs[0])  # Only forward movement [0, 1]
                turn = self.outputs[1]  # Keep turn as is [-1, 1]
                
                self.angle += (turn * 2.0 * dt)  # Turn based on neural network
                self.vel += np.array([math.cos(self.angle), math.sin(self.angle)]) * (thrust * 150 * dt)
                self.last_action = "WANDERING"

        # Apply friction
        friction = 0.86 + self.genetic_traits['persistence'] * 0.1
        self.vel *= friction
        
        # Update position
        old_pos = self.pos.copy()
        self.pos = (self.pos + self.vel * dt) % MAP_SIZE
        
        # Check for teleportation (wrap around)
        if np.linalg.norm(self.pos - old_pos) > MAP_SIZE * 0.5: 
            self.migration_timer = 1.5 
        
        # ========== SIMPLE PLANT EATING (NO SPEED BOOST) ==========
        # Only prey can eat plants
        if not self.predator and hasattr(world, 'plant_system'):
            nearby_plants = world.plant_system.get_plants_in_range(self.pos, 30)
            
            for plant in nearby_plants:
                if not plant.alive:
                    continue
                
                # Check if close enough to eat
                dist = np.linalg.norm(plant.pos - self.pos)
                if dist < 15:
                    # Eat the plant and gain energy
                    energy_gained = plant.consume()
                    self.energy += energy_gained
                    # START DIGESTION: Will poop plant seed after 8 seconds (spreading food!)
                    self.digestion_timer = self.digestion_duration
                    self.last_action = "EATING"
                    break
        
        # ========== PREY DIGESTION & POOPING SYSTEM ==========
        # User requirement: "the food should spread as the prey poop ykyk br"
        # Prey digest plants and poop seeds after 8 seconds, spreading food naturally!
        if not self.predator and self.digestion_timer > 0:
            self.digestion_timer -= dt
            if self.digestion_timer <= 0:
                # POOP: Create new plant seed at current location
                world.plant_system.add_plant(self.pos.copy(), size=3.0)
                self.digestion_timer = 0  # Reset (don't poop continuously)
        
        # ========== LEARNING MODE ENERGY COST ==========
        # Exploration/learning is expensive - creates selection pressure for efficient learners
        # Creatures with high exploration_noise waste more energy
        if self.learning_mode:
            # Energy cost scales with exploration intensity (more random = more costly)
            learning_penalty = self.learning_energy_cost * self.exploration_noise * dt
            self.energy -= learning_penalty
        
        return "live"
    
    def _start_migration(self):
        self.migration_target = np.random.rand(2) * MAP_SIZE
        self.migrating = True
        base_duration = 3.0
        if self.personality in ["BERSERKER", "CHASER"]:
            base_duration = 2.0
        elif self.personality in ["STALKER", "STRATEGIST"]:
            base_duration = 4.0
        
        self.migration_duration = random.uniform(base_duration * 0.5, base_duration * 1.5)

    def draw(self, surf, is_speculated):
        if self.predator:
            base_color = (255, 80, 80)
            if self.apex_status:
                outline_color = (255, 215, 0)
                fill_color = (255, 150, 50)
            elif self.elite_status:
                outline_color = (200, 200, 255)
                fill_color = (255, 100, 100)
            else:
                outline_color = base_color
                fill_color = base_color
        else:
            base_color = (80, 255, 80)
            if self.apex_status:
                outline_color = (255, 255, 100)
                fill_color = (150, 255, 150)
            elif self.elite_status:
                outline_color = (180, 255, 200)
                fill_color = (100, 255, 100)
            else:
                outline_color = base_color
                fill_color = base_color
        
        if self.scanning:
            fill_color = (255, 200, 100)
        elif self.migrating:
            if self.predator:
                fill_color = (180, 100, 100)
            else:
                fill_color = (100, 180, 100)
        elif self.last_action == "FLEEING":
            fill_color = (255, 255, 150)  # Bright yellow for fleeing
        
        pos = self.pos + [OFFSET_X, OFFSET_Y]
        
        if is_speculated:
            # Draw FOV with prey having 330° vision
            for r, c in [(1.0, (100,100,100,20)), 
                         (0.7, (200,50,50,30) if self.predator else (50,200,50,30)), 
                         (0.35, (255,255,255,50))]:
                self._draw_fov_cone(surf, pos, self.v_range*r, self.v_fov, c)
            
            # Draw blind spot for prey (30° behind)
            if not self.predator:
                blind_spot_fov = 30  # 30 degree blind spot
                blind_surf = pygame.Surface((W, H), pygame.SRCALPHA)
                pts = [pos]
                for a in range(-blind_spot_fov//2, blind_spot_fov//2 + 1, 5):
                    rad = self.angle + math.pi + math.radians(a)  # Behind the creature
                    pts.append(pos + np.array([math.cos(rad), math.sin(rad)]) * self.v_range * 0.5)
                pygame.draw.polygon(blind_surf, (255, 50, 50, 40), pts)
                surf.blit(blind_surf, (0,0))
            
            pygame.draw.circle(surf, (255, 255, 255), pos.astype(int), 22, 1)
            
            font = pygame.font.SysFont("Consolas", 12, bold=True)
            personality_text = font.render(self.personality, True, outline_color)
            text_rect = personality_text.get_rect(center=(pos[0], pos[1] - 25))
            surf.blit(personality_text, text_rect)
            
            action_text = font.render(self.last_action.upper(), True, (255, 255, 255))
            action_rect = action_text.get_rect(center=(pos[0], pos[1] + 30))
            surf.blit(action_text, action_rect)
            
            # Draw smell trail for predators (when speculated)
            if self.predator and self.smell_trail:
                current_time = pygame.time.get_ticks() / 1000.0
                
                # Draw smell trail points
                for i in range(len(self.smell_trail) - 1):
                    pos1, time1 = self.smell_trail[i]
                    pos2, time2 = self.smell_trail[i + 1]
                    
                    # Fade older points
                    age1 = current_time - time1
                    age2 = current_time - time2
                    alpha1 = max(0, 100 - age1 * 40)
                    alpha2 = max(0, 100 - age2 * 40)
                    
                    if alpha1 > 0 and alpha2 > 0:
                        # Convert to screen coordinates
                        screen_pos1 = pos1 + [OFFSET_X, OFFSET_Y]
                        screen_pos2 = pos2 + [OFFSET_X, OFFSET_Y]
                        
                        # Draw trail line
                        pygame.draw.line(surf, (255, 150, 50, int(alpha1)), 
                                       screen_pos1.astype(int), 
                                       screen_pos2.astype(int), 2)
                
                # Draw current smell target if confidence is high enough
                if self.current_smell_target is not None and self.smell_confidence > 0.3:
                    screen_target = self.current_smell_target + [OFFSET_X, OFFSET_Y]
                    
                    # Draw pulsing circle at smell target
                    pulse = abs(math.sin(pygame.time.get_ticks() * 0.005))
                    radius = 15 + pulse * 5
                    
                    # Create surface for glow effect
                    glow_surf = pygame.Surface((radius*4, radius*4), pygame.SRCALPHA)
                    pygame.draw.circle(glow_surf, (255, 150, 50, int(80 * self.smell_confidence)), 
                                     (radius*2, radius*2), radius)
                    surf.blit(glow_surf, (screen_target[0] - radius*2, screen_target[1] - radius*2))
                    
                    # Draw connecting line from predator to smell target
                    predator_screen_pos = self.pos + [OFFSET_X, OFFSET_Y]
                    pygame.draw.line(surf, (255, 150, 50, int(150 * self.smell_confidence)), 
                                   predator_screen_pos.astype(int), 
                                   screen_target.astype(int), 1)
        
        if self.apex_status:
            pygame.draw.circle(surf, outline_color, pos.astype(int), 14, 1)
            star_points = []
            for i in range(5):
                angle = math.pi/2 + i * 4*math.pi/5
                outer_x = pos[0] + 10 * math.cos(angle)
                outer_y = pos[1] + 10 * math.sin(angle)
                inner_x = pos[0] + 5 * math.cos(angle + 2*math.pi/10)
                inner_y = pos[1] + 5 * math.sin(angle + 2*math.pi/10)
                star_points.append((outer_x, outer_y))
                star_points.append((inner_x, inner_y))
            pygame.draw.polygon(surf, outline_color, star_points, 0)
        elif self.elite_status:
            pygame.draw.circle(surf, outline_color, pos.astype(int), 12, 1)
            elite_points = [
                (pos[0], pos[1] - 8),
                (pos[0] - 5, pos[1] + 3),
                (pos[0] + 5, pos[1] + 3)
            ]
            pygame.draw.polygon(surf, outline_color, elite_points, 0)
        
        bar_surf = pygame.Surface((24, 8), pygame.SRCALPHA)
        pygame.draw.rect(bar_surf, (0, 255, 100, 180), (0, 0, 24 * (min(1, self.energy/100)), 2))
        pygame.draw.rect(bar_surf, (0, 150, 255, 180), (0, 4, 24 * self.focus_level, 2))
        
        if not is_speculated:
            trait_colors = {
                "intel": (100, 100, 255),
                "aggression": (255, 50, 50),
                "caution": (255, 255, 100),
                "persistence": (255, 150, 50),
                "speed": (200, 100, 255),
                "social": (100, 200, 255)
            }
            dominant_trait = max(self.genetic_traits, key=lambda k: self.genetic_traits[k])
            color = trait_colors.get(dominant_trait, (200, 200, 200))
            pygame.draw.circle(surf, color, (int(pos[0]), int(pos[1] - 18)), 3)
        
        surf.blit(bar_surf, (pos[0]-12, pos[1]+12))
        
        s, c = math.sin(self.angle), math.cos(self.angle)
        
        # ========== BLOB-LIKE CREATURE RENDERING WITH EYES ==========
        # Main body blob (irregular circle with organic shape)
        blob_radius = 10
        num_blob_points = 12
        blob_points = []
        for i in range(num_blob_points):
            angle = i * (2 * math.pi / num_blob_points)
            # Add irregularity for organic blob shape
            irregularity = 0.8 + random.random() * 0.4 if random.random() < 0.3 else 1.0
            radius = blob_radius * irregularity
            px = pos[0] + radius * math.cos(angle)
            py = pos[1] + radius * math.sin(angle)
            blob_points.append((px, py))
        
        # Draw blob body
        pygame.draw.polygon(surf, fill_color, blob_points)
        pygame.draw.polygon(surf, outline_color, blob_points, 2)
        
        # Draw eyes with direction indicator
        eye_offset = 6
        eye_size = 3
        pupil_size = 1.5
        
        # Left eye position
        left_eye_x = pos[0] + eye_offset * c - 3 * s
        left_eye_y = pos[1] + eye_offset * s + 3 * c
        
        # Right eye position  
        right_eye_x = pos[0] + eye_offset * c + 3 * s
        right_eye_y = pos[1] + eye_offset * s - 3 * c
        
        # Draw eye whites
        pygame.draw.circle(surf, (255, 255, 255), (int(left_eye_x), int(left_eye_y)), eye_size)
        pygame.draw.circle(surf, (255, 255, 255), (int(right_eye_x), int(right_eye_y)), eye_size)
        
        # Draw pupils pointing in movement direction
        pupil_offset = 1.2
        pygame.draw.circle(surf, (0, 0, 0), 
                          (int(left_eye_x + pupil_offset * c), int(left_eye_y + pupil_offset * s)), 
                          pupil_size)
        pygame.draw.circle(surf, (0, 0, 0),
                          (int(right_eye_x + pupil_offset * c), int(right_eye_y + pupil_offset * s)),
                          pupil_size)

    def _draw_fov_cone(self, surf, pos, r, fov, color):
        f_surf = pygame.Surface((W, H), pygame.SRCALPHA)
        pts = [pos]
        for a in range(-int(fov)//2, int(fov)//2 + 1, 10):
            rad = self.angle + math.radians(a)
            pts.append(pos + np.array([math.cos(rad), math.sin(rad)]) * r)
        pygame.draw.polygon(f_surf, color, pts)
        surf.blit(f_surf, (0,0))

    def draw_neural_network(self, surf):
        """Draw neural network visualization on right side under creature details"""
        # Draw background for neural network
        nn_bg_rect = pygame.Rect(NN_X - 10, NN_Y - 10, 320, 320)
        pygame.draw.rect(surf, (20, 20, 30), nn_bg_rect)
        pygame.draw.rect(surf, (40, 40, 50), nn_bg_rect, 2)
        
        # Title
        title_font = pygame.font.SysFont("Consolas", 14, bold=True)
        title = title_font.render("NEURAL NETWORK", True, (0, 255, 180))
        surf.blit(title, (NN_X, NN_Y - 5))
        
        # Layer positions
        input_x = NN_X + 20
        hidden_x = NN_X + NN_LAYER_SPACING + 20
        output_x = NN_X + NN_LAYER_SPACING * 2 + 20
        
        # Draw input layer (12 nodes: 5 rays × 2 values each + speed + angular velocity)
        input_labels = [
            "Ray 0 dist", "Ray 0 type",
            "Ray 1 dist", "Ray 1 type",
            "Ray 2 dist", "Ray 2 type",
            "Ray 3 dist", "Ray 3 type",
            "Ray 4 dist", "Ray 4 type",
            "Speed", "Angular vel"
        ]
        
        for i in range(12):
            y = NN_Y + 20 + i * (NN_NODE_SPACING * 0.9)
            activation = self.nn_inputs[i] if i < len(self.nn_inputs) else 0
            
            # Node color based on activation
            node_color = self._get_node_color(activation)
            node_size = NN_NODE_RADIUS * (0.6 + abs(activation) * 0.4)
            
            pygame.draw.circle(surf, node_color, (int(input_x), int(y)), int(node_size))
            pygame.draw.circle(surf, (255, 255, 255), (int(input_x), int(y)), int(node_size), 1)
            
            # Label
            label_font = pygame.font.SysFont("Consolas", 8)
            label = label_font.render(f"{input_labels[i]}: {activation:.2f}", True, (200, 200, 200))
            surf.blit(label, (input_x + 15, y - 6))
        
        # Draw hidden layer (8 nodes)
        for i in range(8):
            y = NN_Y + 40 + i * NN_NODE_SPACING
            activation = self.hidden_activations[i] if i < len(self.hidden_activations) else 0
            
            node_color = self._get_node_color(activation)
            node_size = NN_NODE_RADIUS * (0.6 + abs(activation) * 0.4)
            
            pygame.draw.circle(surf, node_color, (int(hidden_x), int(y)), int(node_size))
            pygame.draw.circle(surf, (255, 255, 255), (int(hidden_x), int(y)), int(node_size), 1)
            
            # Draw connections from input layer with pulsing effect
            pulse = abs(math.sin(pygame.time.get_ticks() * 0.005))
            for j in range(12):
                input_y = NN_Y + 20 + j * (NN_NODE_SPACING * 0.9)
                weight = self.brain.w1[j, i] if j < 12 and i < 8 else 0
                
                if abs(weight) > 0.1:  # Only draw significant connections
                    color = self._get_connection_color(weight)
                    width = max(1, min(3, abs(weight) * 2 * (0.7 + pulse * 0.3)))
                    
                    pygame.draw.line(surf, color, 
                                   (input_x + NN_NODE_RADIUS, input_y),
                                   (hidden_x - NN_NODE_RADIUS, y),
                                   int(width))
        
        # Draw output layer (2 nodes)
        output_labels = ["THRUST", "TURN"]
        for i in range(2):
            y = NN_Y + 80 + i * NN_NODE_SPACING * 2
            activation = self.outputs[i] if i < len(self.outputs) else 0
            
            node_color = self._get_node_color(activation)
            node_size = NN_NODE_RADIUS * (1.0 + abs(activation) * 0.5)  # Larger for outputs
            
            # Glow effect for active outputs
            if abs(activation) > 0.3:
                glow_size = node_size * 1.5
                glow_surf = pygame.Surface((glow_size*2, glow_size*2), pygame.SRCALPHA)
                pygame.draw.circle(glow_surf, (*node_color[:3], 60), (glow_size, glow_size), glow_size)
                surf.blit(glow_surf, (output_x - glow_size, y - glow_size))
            
            pygame.draw.circle(surf, node_color, (int(output_x), int(y)), int(node_size))
            pygame.draw.circle(surf, (255, 255, 255), (int(output_x), int(y)), int(node_size), 2)
            
            # Label
            label_font = pygame.font.SysFont("Consolas", 10, bold=True)
            label = label_font.render(f"{output_labels[i]}: {activation:.2f}", True, (255, 255, 255))
            surf.blit(label, (output_x + 20, y - 8))
            
            # Draw connections from hidden layer
            pulse = abs(math.sin(pygame.time.get_ticks() * 0.005 + i))
            for j in range(8):
                hidden_y = NN_Y + 40 + j * NN_NODE_SPACING
                weight = self.brain.w2[j, i] if j < 8 and i < 2 else 0
                
                if abs(weight) > 0.1:
                    color = self._get_connection_color(weight)
                    width = max(1, min(4, abs(weight) * 2.5 * (0.7 + pulse * 0.3)))
                    
                    pygame.draw.line(surf, color,
                                   (hidden_x + NN_NODE_RADIUS, hidden_y),
                                   (output_x - NN_NODE_RADIUS, y),
                                   int(width))
    
    def _get_node_color(self, activation):
        """Get color for neuron based on activation"""
        if activation > 0:
            intensity = min(255, int(150 + activation * 105))
            return (intensity, 100, 100)  # Red for positive
        else:
            intensity = min(255, int(150 + abs(activation) * 105))
            return (100, 100, intensity)  # Blue for negative
    
    def _get_connection_color(self, weight):
        """Get color for connection based on weight"""
        if weight > 0:
            intensity = min(255, int(150 + weight * 105))
            return (intensity, 50, 50)  # Red for positive
        else:
            intensity = min(255, int(150 + abs(weight) * 105))
            return (50, 50, intensity)  # Blue for negative

# ================= BRAIN & WORLD =================
class Brain:
    """SMARTER Neural Network with 2 hidden layers for sophisticated behavior"""
    def __init__(self, w1=None, w2=None, w3=None, is_predator=True):
        # Input: 12 neurons (5 rays × 2 values + speed + angular velocity)
        input_size = 12
        hidden1_size = 24  # INCREASED from 8 to 24 (3x smarter)
        hidden2_size = 16  # NEW second hidden layer (adds depth)
        output_size = 2    # Thrust and turn
        
        # Initialize weights with better scaling
        self.w1 = w1 if (w1 is not None and w1.shape == (input_size, hidden1_size)) else np.random.randn(input_size, hidden1_size) * 0.5
        self.w2 = w2 if (w2 is not None and w2.shape == (hidden1_size, hidden2_size)) else np.random.randn(hidden1_size, hidden2_size) * 0.5
        self.w3 = w3 if (w3 is not None and w3.shape == (hidden2_size, output_size)) else np.random.randn(hidden2_size, output_size) * 0.5
        
        self.hidden1_activations = np.zeros(hidden1_size)
        self.hidden2_activations = np.zeros(hidden2_size)
        self.input_size = input_size
    
    def forward(self, x):
        """Forward pass through SMARTER 2-layer network"""
        # Ensure input matches expected size
        if len(x) != self.w1.shape[0]:
            if len(x) < self.w1.shape[0]:
                x = np.pad(x, (0, self.w1.shape[0] - len(x)))
            else:
                x = x[:self.w1.shape[0]]
        
        self.input_activations = x.copy()
        
        # First hidden layer (24 neurons)
        hidden1 = np.tanh(np.dot(x, self.w1))
        self.hidden1_activations = hidden1.copy()
        
        # Second hidden layer (16 neurons) - NEW for deeper thinking
        hidden2 = np.tanh(np.dot(hidden1, self.w2))
        self.hidden2_activations = hidden2.copy()
        
        # Output layer
        output = np.tanh(np.dot(hidden2, self.w3))
        return output
    
    def mutate(self, rate=0.15):
        """Mutate all three weight matrices"""
        new_w1 = self.w1 + np.random.randn(*self.w1.shape) * rate
        new_w2 = self.w2 + np.random.randn(*self.w2.shape) * rate
        new_w3 = self.w3 + np.random.randn(*self.w3.shape) * rate
        return Brain(new_w1, new_w2, new_w3)

class World:
    def __init__(self):
        self.creatures, self.gen = [], 1
        self.plant_system = PlantSystem(MAP_SIZE, initial_count=25)  # Initialize plant system
        self.stats_history = {
            "pop": [], 
            "elite_intel": [], 
            "apex_intel": [],
            "pred_elites": [],
            "pred_apexes": [],
            "prey_elites": [],
            "prey_apexes": [],
            "personalities": {}
        }
        self.load()

    def load(self):
        # ========== RESET PLANTS EACH GENERATION ==========
        # User requirement: "the map should scatter plant for every gen"
        # Clear all existing plants and scatter fresh ones across map at generation start
        
        self.plant_system.plants.clear()  # Remove all existing plants
        
        # Scatter 30 fresh plants randomly across the map
        for _ in range(30):
            pos = np.random.uniform(50, MAP_SIZE - 50, 2)
            self.plant_system.add_plant(pos, size=random.uniform(5, 10))
        
        # ========== ELITE DYNASTY SYSTEM: Best of the best across ALL generations ==========
        # User requirement: "take best of the best to the next generation so that after every generation they get smarter or stronger"
        # Strategy: Load elite DNA from ALL previous generations, seed new generation with mutated elites
        # Result: Progressive evolution - each generation inherits accumulated wisdom from ALL ancestors
        
        elite_pred_pool = []
        elite_prey_pool = []
        
        if os.path.exists(BEST_FILE):
            try:
                with open(BEST_FILE, 'r') as f:
                    hist = json.load(f)
                    
                    # Collect ALL elite creatures from ALL previous generations
                    for gen_key in hist.keys():
                        gen_data = hist[gen_key]
                        
                        # Add predator elites to pool
                        for pred_data in gen_data.get('pred', []):
                            elite_pred_pool.append(pred_data)
                        
                        # Add prey elites to pool
                        for prey_data in gen_data.get('prey', []):
                            elite_prey_pool.append(prey_data)
                    
                    if hist:
                        print(f"[DYNASTY] Loaded {len(elite_pred_pool)} elite predators, {len(elite_prey_pool)} elite prey from {len(hist)} generations")
            except Exception as e:
                print(f"[DYNASTY] Load error: {e}")
        
        # ========== SPAWN PREDATORS: 50% Elite Dynasty + 50% Fresh Blood ==========
        target_pred = 10
        pred_spawned = 0
        
        # Spawn elite predators with mutation
        if elite_pred_pool:
            elite_count = min(5, len(elite_pred_pool))  # Take up to 5 elites
            
            # Randomly sample from elite pool (favors diversity, includes ancient wisdom)
            selected_elites = random.sample(elite_pred_pool, min(elite_count, len(elite_pred_pool)))
            
            for elite_data in selected_elites:
                try:
                    # Create brain from saved weights
                    brain = Brain(
                        np.array(elite_data['w1']),
                        np.array(elite_data['w2']),
                        np.array(elite_data['w3'])
                    )
                    
                    # Mutate for variation (5% mutation rate for genetic diversity)
                    mutated_brain = brain.mutate(0.05)
                    
                    # Spawn with elite DNA
                    self.spawn(True, None, mutated_brain, elite_data['dna'], elite_lineage=True)
                    pred_spawned += 1
                except Exception as e:
                    print(f"[DYNASTY] Failed to spawn elite predator: {e}")
        
        # Fill remaining slots with random predators (fresh genetic diversity)
        while pred_spawned < target_pred:
            self.spawn(True)
            pred_spawned += 1
        
        # ========== SPAWN PREY: 50% Elite Dynasty + 50% Fresh Blood ==========
        target_prey = 15
        prey_spawned = 0
        
        # Spawn elite prey with mutation
        if elite_prey_pool:
            elite_count = min(7, len(elite_prey_pool))  # Take up to 7 elites
            
            # Randomly sample from elite pool
            selected_elites = random.sample(elite_prey_pool, min(elite_count, len(elite_prey_pool)))
            
            for elite_data in selected_elites:
                try:
                    brain = Brain(
                        np.array(elite_data['w1']),
                        np.array(elite_data['w2']),
                        np.array(elite_data['w3'])
                    )
                    
                    # Mutate for variation (5% mutation rate)
                    mutated_brain = brain.mutate(0.05)
                    
                    self.spawn(False, None, mutated_brain, elite_data['dna'], elite_lineage=True)
                    prey_spawned += 1
                except Exception as e:
                    print(f"[DYNASTY] Failed to spawn elite prey: {e}")
        
        # Fill remaining with random prey
        while prey_spawned < target_prey:
            self.spawn(False)
            prey_spawned += 1
        
        print(f"[DYNASTY] Gen {self.gen}: Spawned {pred_spawned} predators, {prey_spawned} prey")

    def spawn(self, pred, pos=None, brain=None, dna=None, elite_lineage=False):
        if len(self.creatures) < MAX_TOTAL: 
            self.creatures.append(Creature(pred, pos, brain, dna, elite_lineage))

    def update(self, dt):
        # Update plant system
        self.plant_system.update(dt)
        
        preds = [c for c in self.creatures if c.predator]
        preys = [c for c in self.creatures if not c.predator]
        
        if 0 < len(preys) <= 3:
            lucky_prey = random.choice(preys)
            self.spawn(False, lucky_prey.pos + np.random.uniform(-10,10,2), lucky_prey.brain.mutate(), lucky_prey.dna)

        if pygame.time.get_ticks() % 60 == 0:
            self.stats_history["pop"].append((len(preds), len(preys)))
            
            pred_elites = len([c for c in preds if c.elite_status])
            pred_apexes = len([c for c in preds if c.apex_status])
            prey_elites = len([c for c in preys if c.elite_status])
            prey_apexes = len([c for c in preys if c.apex_status])
            
            self.stats_history["pred_elites"].append(pred_elites)
            self.stats_history["pred_apexes"].append(pred_apexes)
            self.stats_history["prey_elites"].append(prey_elites)
            self.stats_history["prey_apexes"].append(prey_apexes)
            
            for c in self.creatures:
                if c.personality not in self.stats_history["personalities"]:
                    self.stats_history["personalities"][c.personality] = 0
                self.stats_history["personalities"][c.personality] += 1
            
            elite_preds = [c for c in preds if c.elite_status]
            apex_preds = [c for c in preds if c.apex_status]
            
            if elite_preds: 
                self.stats_history["elite_intel"].append(np.mean([c.genetic_traits['intel'] for c in elite_preds]))
            else:
                self.stats_history["elite_intel"].append(0)
                
            if apex_preds: 
                self.stats_history["apex_intel"].append(np.mean([c.genetic_traits['intel'] for c in apex_preds]))
            else:
                self.stats_history["apex_intel"].append(0)
            
            if len(self.stats_history["pop"]) > 150: 
                for k in self.stats_history: 
                    if isinstance(self.stats_history[k], list) and self.stats_history[k]:
                        self.stats_history[k].pop(0)

        for c in self.creatures[:]:
            state = c.update(dt, self.creatures)
            if state == "dead": 
                self.creatures.remove(c)
            elif c.energy >= (PRED_LIMIT if c.predator else PREY_LIMIT) * 0.95:
                c.energy -= (PRED_REPRO_COST if c.predator else PREY_REPRO_COST)
                self.spawn(c.predator, c.pos + np.random.uniform(-5,5,2), c.brain.mutate(), c.dna)
        
        # ========== DIRECTIONAL EATING: Predators can only eat from FRONT ==========
        # User requirement: "predator must only eat when it forward ykyk"
        # User requirement: "prey can avoid its attack and defend somehow ykyk by pushing predator"
        for p in preds:
            for v in self.creatures[:]:
                if p is v: continue
                dist = np.linalg.norm(p.pos - v.pos)
                
                if dist < 16:  # Within eating range
                    # NEW: Check if prey is in FRONT of predator (directional eating)
                    to_prey = v.pos - p.pos
                    prey_angle = math.atan2(to_prey[1], to_prey[0])
                    angle_diff = abs((prey_angle - p.angle + math.pi) % (2 * math.pi) - math.pi)
                    
                    # Can only eat if prey is within 90° of forward direction (front quadrant)
                    can_eat_from_front = angle_diff < math.radians(90)
                    
                    is_cannibal = p.predator and v.predator and p.hunger_level > 0.8
                    if not v.predator or is_cannibal:
                        if can_eat_from_front:
                            # SUCCESS: Predator eats prey from front
                            if v in self.creatures: 
                                self.creatures.remove(v)
                                p.energy = min(PRED_LIMIT, p.energy + (52 if not v.predator else 35))
                                p.kills += 1
                        else:
                            # DEFENSE: Prey pushes predator away (attack from side/back fails!)
                            # This gives prey a chance to escape and creates emergent defensive behavior
                            push_vector = p.pos - v.pos  # Direction from prey to predator
                            if np.linalg.norm(push_vector) > 0.1:
                                push_vector = push_vector / np.linalg.norm(push_vector)
                                # Strong push back - predator gets repelled
                                p.vel += push_vector * 300 * dt
                                # Prey also gets pushed slightly (Newton's 3rd law)
                                if hasattr(v, 'vel'):
                                    v.vel -= push_vector * 100 * dt
                                # Mark as defending (for learning)
                                if hasattr(v, 'last_action'):
                                    v.last_action = "DEFENDING"
        
        if not preds or not preys:
            self.gen += 1
            self.save()
            self.creatures.clear()
            self.load()

    def save(self):
        # ========== BETTER SELECTION: Smartest prey, strongest predators ==========
        # User requirement: "pick the smartest for prey"
        # User requirement: "strongest and strong-minded for the predators"
        
        # Prey: Favor INTELLIGENCE first (smartest), then survival age
        prey = sorted([c for c in self.creatures if not c.predator], 
                     key=lambda x: (x.genetic_traits['intel'], x.age), reverse=True)[:8]
        
        # Predators: Favor KILLS (strongest) and PERSISTENCE (strong-minded), then age
        pred = sorted([c for c in self.creatures if c.predator], 
                     key=lambda x: (x.kills, x.genetic_traits['persistence'], x.age), reverse=True)[:8]
        
        hist = {}
        if os.path.exists(BEST_FILE):
            try:
                with open(BEST_FILE, 'r') as f: 
                    hist = json.load(f)
            except:
                pass
        
        hist[str(self.gen)] = {
            "prey": [{"w1": c.brain.w1.tolist(), 
                     "w2": c.brain.w2.tolist(),
                     "w3": c.brain.w3.tolist(),
                     "dna": c.dna} for c in prey],
            "pred": [{"w1": c.brain.w1.tolist(), 
                     "w2": c.brain.w2.tolist(),
                     "w3": c.brain.w3.tolist(),
                     "dna": c.dna} for c in pred]
        }
        
        with open(BEST_FILE, 'w') as f: 
            json.dump(hist, f, indent=2)

# ================= MAIN =================
screen = pygame.display.set_mode((W, H), pygame.FULLSCREEN)
clock, world, speculator = pygame.time.Clock(), World(), None
font = pygame.font.SysFont("Consolas", 15, bold=True)
small_font = pygame.font.SysFont("Consolas", 12, bold=True)
tiny_font = pygame.font.SysFont("Consolas", 10, bold=True)

ui_scroll_offset = 0
scroll_speed = 30
max_scroll_offset = 800

while True:
    dt = (clock.tick(FPS)/1000) * TIME_SCALE
    for e in pygame.event.get():
        if e.type == pygame.KEYDOWN and e.key == pygame.K_ESCAPE: 
            pygame.quit()
            exit()
        if e.type == pygame.MOUSEBUTTONDOWN:
            mx, my = pygame.mouse.get_pos()
            world_m = np.array([mx - OFFSET_X, my - OFFSET_Y])
            if world.creatures: 
                speculator = min(world.creatures, key=lambda c: np.linalg.norm(c.pos - world_m))
        if e.type == pygame.KEYDOWN:
            if e.key in [pygame.K_1, pygame.K_2, pygame.K_3]: 
                TIME_SCALE = {pygame.K_1:1.0, pygame.K_2:3.0, pygame.K_3:9.0}[e.key]
            if e.key == pygame.K_UP:
                ui_scroll_offset = max(0, ui_scroll_offset - scroll_speed)
            if e.key == pygame.K_DOWN:
                ui_scroll_offset = min(max_scroll_offset, ui_scroll_offset + scroll_speed)
        if e.type == pygame.MOUSEWHEEL:
            ui_scroll_offset = max(0, min(max_scroll_offset, ui_scroll_offset - e.y * scroll_speed))

    world.update(dt)
    screen.fill((10, 10, 15))
    pygame.draw.rect(screen, (25, 25, 35), (OFFSET_X, OFFSET_Y, MAP_SIZE, MAP_SIZE))
    
    # Render plants (before creatures so they appear underneath)
    world.plant_system.render(screen, OFFSET_X, OFFSET_Y)
    
    for c in world.creatures: 
        c.draw(screen, c == speculator)
    
    lx, ly = 30, 40 - ui_scroll_offset
    
    preds = [c for c in world.creatures if c.predator]
    preys = [c for c in world.creatures if not c.predator]
    pred_elites = len([c for c in preds if c.elite_status])
    pred_apexes = len([c for c in preds if c.apex_status])
    prey_elites = len([c for c in preys if c.elite_status])
    prey_apexes = len([c for c in preys if c.apex_status])
    
    screen.blit(font.render(f"VAULT GEN: {world.gen}", True, (0, 255, 180)), (lx, ly))
    screen.blit(font.render(f"PREDATORS: {len(preds)}", True, (255, 100, 100)), (lx, ly + 20))
    screen.blit(font.render(f"PREY: {len(preys)}", True, (100, 255, 100)), (lx, ly + 40))
    
    screen.blit(font.render(f"PRED ELITES: {pred_elites}", True, (200, 200, 255)), (lx, ly + 70))
    screen.blit(font.render(f"PRED APEXES: {pred_apexes}", True, (255, 215, 0)), (lx, ly + 90))
    screen.blit(font.render(f"PREY ELITES: {prey_elites}", True, (180, 255, 200)), (lx, ly + 120))
    screen.blit(font.render(f"PREY APEXES: {prey_apexes}", True, (255, 255, 100)), (lx, ly + 140))
    
    # ========== ADD GRAPHS ==========
    # Population Graph
    graph_y = ly + 180
    pygame.draw.rect(screen, (20, 20, 30), (lx, graph_y, 180, 80))
    screen.blit(font.render("POPULATION TREND", True, (150, 150, 150)), (lx, graph_y - 20))
    
    if len(world.stats_history["pop"]) > 1:
        max_points = min(len(world.stats_history["pop"]), 180)
        for i in range(max_points - 1):
            p1, v1 = world.stats_history["pop"][i]
            p2, v2 = world.stats_history["pop"][i+1]
            pygame.draw.line(screen, (255, 100, 100), 
                           (lx+i, graph_y+80-p1*0.5), 
                           (lx+i+1, graph_y+80-p2*0.5), 2)
            pygame.draw.line(screen, (100, 255, 100), 
                           (lx+i, graph_y+80-v1*0.5), 
                           (lx+i+1, graph_y+80-v2*0.5), 2)
    
    # Elite/Apex Count Graph
    ey = graph_y + 100
    pygame.draw.rect(screen, (20, 20, 30), (lx, ey, 180, 80))
    screen.blit(font.render("ELITE/APEX COUNT", True, (150, 150, 150)), (lx, ey - 20))
    
    if len(world.stats_history["pred_elites"]) > 1:
        max_items = min(len(world.stats_history["pred_elites"]), 180)
        for i in range(max_items - 1):
            if i < len(world.stats_history["pred_elites"]) - 1:
                pe1, pe2 = world.stats_history["pred_elites"][i], world.stats_history["pred_elites"][i+1]
                pygame.draw.line(screen, (200, 200, 255), 
                               (lx+i, ey+80-pe1*2), 
                               (lx+i+1, ey+80-pe2*2), 1)
            if i < len(world.stats_history["pred_apexes"]) - 1:
                pa1, pa2 = world.stats_history["pred_apexes"][i], world.stats_history["pred_apexes"][i+1]
                pygame.draw.line(screen, (255, 215, 0), 
                               (lx+i, ey+80-pa1*2), 
                               (lx+i+1, ey+80-pa2*2), 2)
            if i < len(world.stats_history["prey_elites"]) - 1:
                pre1, pre2 = world.stats_history["prey_elites"][i], world.stats_history["prey_elites"][i+1]
                pygame.draw.line(screen, (180, 255, 200), 
                               (lx+i, ey+80-pre1*2), 
                               (lx+i+1, ey+80-pre2*2), 1)
            if i < len(world.stats_history["prey_apexes"]) - 1:
                pra1, pra2 = world.stats_history["prey_apexes"][i], world.stats_history["prey_apexes"][i+1]
                pygame.draw.line(screen, (255, 255, 100), 
                               (lx+i, ey+80-pra1*2), 
                               (lx+i+1, ey+80-pra2*2), 2)
    
    # Personality Distribution (moved below graphs)
    if world.stats_history["personalities"]:
        current_personalities = {}
        for c in world.creatures:
            current_personalities[c.personality] = current_personalities.get(c.personality, 0) + 1
        
        total_creatures = sum(current_personalities.values())
        
        py = ey + 110  # Moved below graphs
        screen.blit(small_font.render("PERSONALITY DISTRIBUTION:", True, (200, 200, 200)), (lx, py - 20))
        
        personality_colors = {
            "STRATEGIST": (100, 100, 255),
            "BERSERKER": (255, 50, 50),
            "STALKER": (200, 100, 255),
            "PERSISTENT": (255, 150, 50),
            "TACTICIAN": (100, 200, 255),
            "CHASER": (255, 100, 100),
            "PACK_HUNTER": (150, 150, 255),
            "SCAVENGER": (150, 100, 50),
            "HUNTER": (255, 80, 80),
            "SPRINTER": (255, 120, 80),
            "AMBUSHER": (180, 80, 120),
            "SAGE": (100, 200, 255),
            "NERVOUS": (255, 255, 100),
            "GRAZER": (150, 255, 150),
            "SENTRY": (200, 255, 200),
            "FLEEING": (255, 200, 100),
            "HERDING": (100, 255, 200),
            "CURIOUS": (255, 150, 255),
            "DEFIANT": (255, 100, 150),
            "FORAGER": (80, 255, 80),
            "ALERT": (100, 255, 100),
            "PASSIVE": (150, 200, 150)
        }
        
        sorted_personalities = sorted(current_personalities.items(), key=lambda x: x[1], reverse=True)
        
        i = 0
        for pers_type, count in sorted_personalities:
            if i < 8:  # Show only top 8
                percentage = (count / total_creatures) * 100 if total_creatures > 0 else 0
                color = personality_colors.get(pers_type, (200, 200, 200))
                
                pygame.draw.rect(screen, color, (lx, py + i*18, 8, 8))
                
                text_x = lx + 15
                count_text = f"{pers_type}: {count}"
                screen.blit(tiny_font.render(count_text, True, color), (text_x, py + i*18 - 2))
                
                bar_x = lx + 140
                bar_width = 40
                pygame.draw.rect(screen, (40, 40, 40), (bar_x, py + i*18 + 2, bar_width, 4))
                if percentage > 0:
                    pygame.draw.rect(screen, color, (bar_x, py + i*18 + 2, bar_width * (percentage/100), 4))
                
                percentage_text = f"{percentage:.0f}%"
                screen.blit(tiny_font.render(percentage_text, True, color), (bar_x + bar_width + 5, py + i*18 - 2))
                
                i += 1
    
    # Stats Right - Speculator info
    if speculator:
        side_x = OFFSET_X + MAP_SIZE + 40
        status_txt = "SCANNING" if speculator.scanning else ("MIGRATING" if speculator.migrating else ("CHASING" if speculator.last_action == "CHASING" else ("FLEEING" if speculator.last_action == "FLEEING" else "WANDERING")))
        
        rank_txt = ""
        if speculator.apex_status:
            rank_txt = "APEX ★"
        elif speculator.elite_status:
            rank_txt = "ELITE ▲"
        
        traits_text = f"INTEL: {speculator.genetic_traits['intel']:.2f}"
        traits_text += f"  AGGR: {speculator.genetic_traits['aggression']:.2f}"
        traits_text += f"  CAUT: {speculator.genetic_traits['caution']:.2f}"
        
        stats = [
            f"TYPE: {'PREDATOR' if speculator.predator else 'PREY'}",
            f"DNA: {speculator.dna}" + (" [ELITE LINEAGE]" if speculator.elite_lineage else " [FRESH BLOOD]"),
            f"PERSONALITY: {speculator.personality}",
            f"RANK: {rank_txt}" if rank_txt else "RANK: NORMAL",
            f"STATUS: {status_txt}", 
            f"ACTION: {speculator.last_action.upper()}",
            f"ENERGY: {int(speculator.energy)}%", 
            f"HUNGER: {int(speculator.hunger_level*100)}%",
            f"KILLS: {speculator.kills}" if speculator.predator else f"AGE: {int(speculator.age)}s",
            f"SURVIVAL: {int(speculator.consecutive_survival)}s",
            traits_text,
            f"SPEED: {speculator.genetic_traits['speed']:.2f}",
            f"PERSIST: {speculator.genetic_traits['persistence']:.2f}",
            f"SOCIAL: {speculator.genetic_traits['social']:.2f}",
            f"FOCUS: {speculator.focus_level:.2f}",
            f"VISION: {speculator.v_range:.0f}/{speculator.v_fov:.0f}°"
        ]
        
        for i, txt in enumerate(stats):
            color = (255, 215, 0) if speculator.apex_status else ((200, 200, 255) if speculator.elite_status else (220, 220, 220))
            screen.blit(font.render(txt, True, color), (side_x, OFFSET_Y + 50 + i*25))
        
        # Draw neural network UNDER the creature details
        speculator.draw_neural_network(screen)

    
    # Scroll indicator
    if ui_scroll_offset > 0:
        screen.blit(small_font.render("↑ SCROLL UP (UP ARROW/WHEEL)", True, (200, 200, 200)), (W - 300, 20))
    if ui_scroll_offset < max_scroll_offset:
        screen.blit(small_font.render("↓ SCROLL DOWN (DOWN ARROW/WHEEL)", True, (200, 200, 200)), (W - 300, 40))

    pygame.display.flip()