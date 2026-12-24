"""
Advanced statistics and analytics for evolution simulation
"""
import numpy as np
from collections import deque
from utils import (
    CircularBuffer, exponential_moving_average, calculate_diversity,
    analyze_population_health, get_dominant_personality, format_number, save_json
)


class StatisticsAnalyzer:
    """Analyzes and tracks detailed simulation statistics"""
    
    def __init__(self, max_history=1000):
        self.max_history = max_history
        
        # Time series data
        self.population_history = CircularBuffer(max_history)
        self.energy_history = CircularBuffer(max_history)
        self.diversity_history = CircularBuffer(max_history)
        self.kill_history = CircularBuffer(max_history)
        
        # Elite/Apex tracking
        self.elite_history = CircularBuffer(max_history)
        self.apex_history = CircularBuffer(max_history)
        
        # Personality distribution over time
        self.personality_history = CircularBuffer(max_history)
        
        # Generation milestones
        self.generation_milestones = []
        
        # Current frame statistics
        self.current_stats = {}
        
        # Trend indicators
        self.trends = {}
        
        # Update counter
        self.update_counter = 0
        self.update_interval = 10  # Update stats every N frames
    
    def update(self, world):
        """Update statistics from world state"""
        self.update_counter += 1
        
        # Only update statistics periodically to reduce overhead
        if self.update_counter % self.update_interval != 0:
            return
        
        preds = [c for c in world.creatures if c.predator]
        preys = [c for c in world.creatures if not c.predator]
        
        # Population statistics
        pop_data = {
            "total": len(world.creatures),
            "predators": len(preds),
            "prey": len(preys),
            "ratio": len(preds) / len(preys) if preys else 0
        }
        self.population_history.append(pop_data)
        
        # Energy statistics
        if world.creatures:
            avg_energy = sum(c.energy for c in world.creatures) / len(world.creatures)
            pred_energy = sum(c.energy for c in preds) / len(preds) if preds else 0
            prey_energy = sum(c.energy for c in preys) / len(preys) if preys else 0
            
            energy_data = {
                "average": avg_energy,
                "predator_avg": pred_energy,
                "prey_avg": prey_energy
            }
            self.energy_history.append(energy_data)
        
        # Diversity statistics
        diversity = calculate_diversity(world.creatures)
        pred_diversity = calculate_diversity(preds) if preds else 0
        prey_diversity = calculate_diversity(preys) if preys else 0
        
        diversity_data = {
            "overall": diversity,
            "predator": pred_diversity,
            "prey": prey_diversity
        }
        self.diversity_history.append(diversity_data)
        
        # Elite/Apex statistics
        elite_data = {
            "predators": sum(1 for c in preds if c.elite_status),
            "prey": sum(1 for c in preys if c.elite_status),
            "total": sum(1 for c in world.creatures if c.elite_status)
        }
        self.elite_history.append(elite_data)
        
        apex_data = {
            "predators": sum(1 for c in preds if c.apex_status),
            "prey": sum(1 for c in preys if c.apex_status),
            "total": sum(1 for c in world.creatures if c.apex_status)
        }
        self.apex_history.append(apex_data)
        
        # Kill statistics
        total_kills = sum(c.kills for c in preds)
        kill_data = {
            "total": total_kills,
            "average": total_kills / len(preds) if preds else 0
        }
        self.kill_history.append(kill_data)
        
        # Personality distribution
        personality_counts = {}
        for c in world.creatures:
            personality_counts[c.personality] = personality_counts.get(c.personality, 0) + 1
        self.personality_history.append(personality_counts)
        
        # Update current stats snapshot
        self.current_stats = {
            "population": pop_data,
            "energy": energy_data if world.creatures else {},
            "diversity": diversity_data,
            "elite": elite_data,
            "apex": apex_data,
            "kills": kill_data,
            "personalities": personality_counts,
            "generation": world.gen
        }
        
        # Calculate trends
        self._calculate_trends()
    
    def _calculate_trends(self):
        """Calculate trend indicators from historical data"""
        self.trends = {}
        
        # Population trend
        if len(self.population_history) >= 20:
            recent_pop = [p["total"] for p in self.population_history.get_recent(20)]
            self.trends["population"] = self._detect_trend(recent_pop)
        
        # Energy trend
        if len(self.energy_history) >= 20:
            recent_energy = [e["average"] for e in self.energy_history.get_recent(20)]
            self.trends["energy"] = self._detect_trend(recent_energy)
        
        # Diversity trend
        if len(self.diversity_history) >= 20:
            recent_diversity = [d["overall"] for d in self.diversity_history.get_recent(20)]
            self.trends["diversity"] = self._detect_trend(recent_diversity)
    
    def _detect_trend(self, data):
        """Detect trend direction from data series"""
        if len(data) < 10:
            return "stable"
        
        # Calculate linear regression slope
        x = np.arange(len(data))
        y = np.array(data)
        
        # Simple slope calculation
        slope = np.polyfit(x, y, 1)[0]
        
        # Classify trend
        if abs(slope) < 0.1:
            return "stable"
        elif slope > 0:
            return "increasing"
        else:
            return "decreasing"
    
    def get_population_health(self):
        """Get current population health assessment"""
        if not self.current_stats:
            return "unknown"
        
        pop = self.current_stats.get("population", {})
        energy = self.current_stats.get("energy", {})
        diversity = self.current_stats.get("diversity", {})
        
        # Health score calculation
        health_score = 0
        
        # Good population size
        if 20 <= pop.get("total", 0) <= 45:
            health_score += 30
        
        # Balanced predator/prey ratio
        ratio = pop.get("ratio", 0)
        if 0.3 <= ratio <= 0.7:
            health_score += 25
        
        # Good average energy
        avg_energy = energy.get("average", 0)
        if avg_energy > 40:
            health_score += 25
        
        # Good genetic diversity
        if diversity.get("overall", 0) > 0.5:
            health_score += 20
        
        # Classify health
        if health_score >= 80:
            return "excellent"
        elif health_score >= 60:
            return "good"
        elif health_score >= 40:
            return "fair"
        elif health_score >= 20:
            return "poor"
        else:
            return "critical"
    
    def get_insights(self):
        """Generate human-readable insights"""
        insights = []
        
        if not self.current_stats:
            return ["Insufficient data for analysis"]
        
        # Population insights
        pop_trend = self.trends.get("population", "stable")
        if pop_trend == "increasing":
            insights.append("Population is growing steadily")
        elif pop_trend == "decreasing":
            insights.append("⚠ Population declining - extinction risk")
        
        # Energy insights
        energy_trend = self.trends.get("energy", "stable")
        if energy_trend == "decreasing":
            insights.append("⚠ Energy levels dropping - food scarcity")
        
        # Diversity insights
        diversity = self.current_stats.get("diversity", {}).get("overall", 0)
        if diversity < 0.3:
            insights.append("⚠ Low genetic diversity - inbreeding risk")
        elif diversity > 0.7:
            insights.append("✓ High genetic diversity - healthy population")
        
        # Elite/Apex insights
        apex_total = self.current_stats.get("apex", {}).get("total", 0)
        if apex_total > 0:
            insights.append(f"✓ {apex_total} apex creature(s) present")
        
        # Predator/Prey balance
        ratio = self.current_stats.get("population", {}).get("ratio", 0)
        if ratio > 1.0:
            insights.append("⚠ Too many predators - prey endangered")
        elif ratio < 0.2:
            insights.append("⚠ Too few predators - prey overpopulation")
        
        return insights if insights else ["Population stable"]
    
    def export_statistics(self, filepath):
        """Export statistics to JSON file"""
        export_data = {
            "current_stats": self.current_stats,
            "trends": self.trends,
            "population_history": self.population_history.get_all(),
            "energy_history": self.energy_history.get_all(),
            "diversity_history": self.diversity_history.get_all(),
            "elite_history": self.elite_history.get_all(),
            "apex_history": self.apex_history.get_all(),
            "insights": self.get_insights(),
            "health": self.get_population_health()
        }
        return save_json(export_data, filepath)
    
    def get_summary(self):
        """Get text summary of current statistics"""
        if not self.current_stats:
            return "No statistics available yet"
        
        pop = self.current_stats.get("population", {})
        energy = self.current_stats.get("energy", {})
        
        summary = []
        summary.append(f"Generation: {self.current_stats.get('generation', 0)}")
        summary.append(f"Population: {pop.get('total', 0)} ({pop.get('predators', 0)}P/{pop.get('prey', 0)}R)")
        summary.append(f"Avg Energy: {energy.get('average', 0):.1f}")
        summary.append(f"Health: {self.get_population_health().upper()}")
        
        return " | ".join(summary)


# Global statistics analyzer
_stats_analyzer = None

def get_statistics_analyzer():
    """Get global statistics analyzer instance"""
    global _stats_analyzer
    if _stats_analyzer is None:
        _stats_analyzer = StatisticsAnalyzer()
    return _stats_analyzer

