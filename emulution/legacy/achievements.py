"""
Achievement and milestone tracking system
"""
import json
from datetime import datetime
from utils import save_json, load_json, timestamp


class Achievement:
    """Represents a single achievement"""
    
    def __init__(self, id, name, description, condition_fn, tier="bronze"):
        self.id = id
        self.name = name
        self.description = description
        self.condition_fn = condition_fn
        self.tier = tier  # bronze, silver, gold, platinum
        self.unlocked = False
        self.unlock_time = None
        self.progress = 0.0
    
    def check(self, world):
        """Check if achievement conditions are met"""
        if not self.unlocked:
            result = self.condition_fn(world)
            if isinstance(result, bool):
                if result:
                    self.unlock()
            elif isinstance(result, float):
                self.progress = result
                if result >= 1.0:
                    self.unlock()
    
    def unlock(self):
        """Unlock this achievement"""
        if not self.unlocked:
            self.unlocked = True
            self.unlock_time = timestamp()
            return True
        return False


class AchievementSystem:
    """Manages achievements and milestones"""
    
    def __init__(self, save_path="evolution_vault/achievements.json"):
        self.save_path = save_path
        self.achievements = {}
        self.recent_unlocks = []
        self._register_achievements()
        self.load()
    
    def _register_achievements(self):
        """Register all available achievements"""
        
        # Population achievements
        self.register(Achievement(
            "first_blood", "First Blood", "Witness your first predator kill",
            lambda w: any(c.kills > 0 for c in w.creatures if c.predator),
            tier="bronze"
        ))
        
        self.register(Achievement(
            "population_boom", "Population Boom", "Reach 40+ total creatures",
            lambda w: len(w.creatures) >= 40,
            tier="silver"
        ))
        
        self.register(Achievement(
            "apex_predator", "Apex Predator", "Have a predator reach apex status",
            lambda w: any(c.apex_status for c in w.creatures if c.predator),
            tier="gold"
        ))
        
        self.register(Achievement(
            "survivor", "Survivor", "Have a prey reach elite status",
            lambda w: any(c.elite_status for c in w.creatures if not c.predator),
            tier="gold"
        ))
        
        # Generation achievements
        self.register(Achievement(
            "generation_5", "Five Generations", "Reach generation 5",
            lambda w: w.gen >= 5,
            tier="bronze"
        ))
        
        self.register(Achievement(
            "generation_25", "Quarter Century", "Reach generation 25",
            lambda w: w.gen >= 25,
            tier="silver"
        ))
        
        self.register(Achievement(
            "generation_100", "Centennial", "Reach generation 100",
            lambda w: w.gen >= 100,
            tier="platinum"
        ))
        
        # Special achievements
        self.register(Achievement(
            "mass_extinction", "Mass Extinction", "Experience population drop to <5 creatures",
            lambda w: len(w.creatures) < 5 and w.gen > 2,
            tier="bronze"
        ))
        
        self.register(Achievement(
            "diversity", "Genetic Diversity", "Have 10+ unique DNA sequences at once",
            lambda w: len(set(c.dna for c in w.creatures)) >= 10,
            tier="silver"
        ))
        
        self.register(Achievement(
            "pack_hunters", "Pack Hunters", "Have 5+ predators with PACK_HUNTER personality",
            lambda w: sum(1 for c in w.creatures if c.predator and c.personality == "PACK_HUNTER") >= 5,
            tier="gold"
        ))
        
        self.register(Achievement(
            "marathon", "Marathon Runner", "Have a creature survive 500+ age ticks",
            lambda w: any(c.age > 500 for c in w.creatures),
            tier="platinum"
        ))
    
    def register(self, achievement):
        """Register an achievement"""
        self.achievements[achievement.id] = achievement
    
    def check_all(self, world):
        """Check all achievements"""
        newly_unlocked = []
        for achievement in self.achievements.values():
            achievement.check(world)
            if achievement.unlocked and achievement not in self.recent_unlocks:
                newly_unlocked.append(achievement)
                self.recent_unlocks.append(achievement)
        
        # Keep only recent 10 unlocks
        if len(self.recent_unlocks) > 10:
            self.recent_unlocks = self.recent_unlocks[-10:]
        
        return newly_unlocked
    
    def get_unlocked_count(self):
        """Get count of unlocked achievements"""
        return sum(1 for a in self.achievements.values() if a.unlocked)
    
    def get_total_count(self):
        """Get total achievement count"""
        return len(self.achievements)
    
    def get_completion_percentage(self):
        """Get overall completion percentage"""
        if not self.achievements:
            return 0.0
        return (self.get_unlocked_count() / self.get_total_count()) * 100
    
    def get_by_tier(self, tier):
        """Get all achievements of specific tier"""
        return [a for a in self.achievements.values() if a.tier == tier]
    
    def save(self):
        """Save achievement progress"""
        data = {}
        for id, achievement in self.achievements.items():
            data[id] = {
                "unlocked": achievement.unlocked,
                "unlock_time": achievement.unlock_time,
                "progress": achievement.progress
            }
        return save_json(data, self.save_path)
    
    def load(self):
        """Load achievement progress"""
        data = load_json(self.save_path)
        if data:
            for id, progress in data.items():
                if id in self.achievements:
                    self.achievements[id].unlocked = progress.get("unlocked", False)
                    self.achievements[id].unlock_time = progress.get("unlock_time")
                    self.achievements[id].progress = progress.get("progress", 0.0)


# Global achievement system
_achievement_system = None

def get_achievement_system():
    """Get global achievement system instance"""
    global _achievement_system
    if _achievement_system is None:
        _achievement_system = AchievementSystem()
    return _achievement_system

