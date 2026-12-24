"""
Utility functions and helpers for the evolution simulation
"""
import numpy as np
import math
import json
import os
from datetime import datetime


def clamp(value, min_val, max_val):
    """Clamp a value between min and max"""
    return max(min_val, min(max_val, value))


def distance(pos1, pos2):
    """Calculate Euclidean distance between two positions"""
    return np.linalg.norm(np.array(pos1) - np.array(pos2))


def angle_to(from_pos, to_pos):
    """Calculate angle from one position to another"""
    delta = np.array(to_pos) - np.array(from_pos)
    return math.atan2(delta[1], delta[0])


def normalize_vector(vec):
    """Normalize a vector to unit length"""
    norm = np.linalg.norm(vec)
    if norm == 0:
        return vec
    return vec / norm


def lerp(a, b, t):
    """Linear interpolation between a and b by factor t"""
    return a + (b - a) * clamp(t, 0, 1)


def smoothstep(edge0, edge1, x):
    """Smooth interpolation between edge0 and edge1"""
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def color_lerp(color1, color2, t):
    """Interpolate between two RGB colors"""
    return tuple(int(lerp(c1, c2, t)) for c1, c2 in zip(color1, color2))


def load_config(config_path="config.json"):
    """Load configuration from JSON file"""
    try:
        with open(config_path, 'r') as f:
            return json.load(f)
    except FileNotFoundError:
        print(f"Config file not found: {config_path}")
        return {}
    except json.JSONDecodeError as e:
        print(f"Error parsing config: {e}")
        return {}


def save_json(data, filepath):
    """Save data to JSON file"""
    try:
        os.makedirs(os.path.dirname(filepath), exist_ok=True)
        with open(filepath, 'w') as f:
            json.dump(data, f, indent=2)
        return True
    except Exception as e:
        print(f"Error saving JSON to {filepath}: {e}")
        return False


def load_json(filepath):
    """Load data from JSON file"""
    try:
        with open(filepath, 'r') as f:
            return json.load(f)
    except FileNotFoundError:
        return None
    except json.JSONDecodeError as e:
        print(f"Error loading JSON from {filepath}: {e}")
        return None


def format_time(seconds):
    """Format seconds into human-readable time string"""
    if seconds < 60:
        return f"{seconds:.1f}s"
    elif seconds < 3600:
        minutes = seconds / 60
        return f"{minutes:.1f}m"
    else:
        hours = seconds / 3600
        return f"{hours:.1f}h"


def format_number(num):
    """Format large numbers with K, M suffixes"""
    if num >= 1_000_000:
        return f"{num/1_000_000:.1f}M"
    elif num >= 1_000:
        return f"{num/1_000:.1f}K"
    else:
        return str(int(num))


def timestamp():
    """Get current timestamp string"""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def create_gradient(color1, color2, steps):
    """Create a color gradient between two colors"""
    gradient = []
    for i in range(steps):
        t = i / (steps - 1) if steps > 1 else 0
        gradient.append(color_lerp(color1, color2, t))
    return gradient


def point_in_circle(point, center, radius):
    """Check if point is inside circle"""
    return distance(point, center) <= radius


def point_in_rect(point, rect):
    """Check if point is inside rectangle (x, y, w, h)"""
    x, y = point
    rx, ry, rw, rh = rect
    return rx <= x <= rx + rw and ry <= y <= ry + rh


def wrap_position(pos, map_size):
    """Wrap position to stay within map boundaries"""
    return np.array([
        pos[0] % map_size,
        pos[1] % map_size
    ])


def calculate_fitness(creature):
    """Calculate overall fitness score for a creature"""
    base_score = creature.age * 0.1
    survival_bonus = creature.consecutive_survival * 5
    kill_bonus = creature.kills * 10 if creature.predator else 0
    energy_bonus = creature.energy * 0.5
    elite_bonus = 50 if creature.elite_status else 0
    apex_bonus = 100 if creature.apex_status else 0
    
    return base_score + survival_bonus + kill_bonus + energy_bonus + elite_bonus + apex_bonus


def get_personality_color(personality):
    """Get color associated with personality type"""
    colors = {
        "AGGRESSIVE": (255, 50, 50),
        "CAUTIOUS": (50, 150, 255),
        "BALANCED": (150, 255, 150),
        "STRATEGIC": (200, 100, 255),
        "OPPORTUNIST": (255, 200, 50),
        "EXPLORER": (100, 255, 200),
        "STALKER": (150, 50, 150),
        "PACK_HUNTER": (255, 150, 100),
        "BERSERKER": (200, 0, 0),
        "SURVIVOR": (50, 200, 50),
        "COWARD": (255, 255, 100),
        "SOCIAL": (100, 200, 255)
    }
    return colors.get(personality, (128, 128, 128))


def exponential_moving_average(data, alpha=0.1):
    """Calculate exponential moving average of data series"""
    if not data:
        return []
    
    ema = [data[0]]
    for value in data[1:]:
        ema.append(alpha * value + (1 - alpha) * ema[-1])
    return ema


def calculate_diversity(creatures):
    """Calculate genetic diversity in population"""
    if not creatures:
        return 0.0
    
    dna_sequences = [c.dna for c in creatures]
    unique_dna = len(set(dna_sequences))
    return unique_dna / len(creatures)


def analyze_population_health(creatures):
    """Analyze overall population health metrics"""
    if not creatures:
        return {
            "avg_energy": 0,
            "avg_age": 0,
            "diversity": 0,
            "elite_ratio": 0,
            "apex_ratio": 0
        }
    
    avg_energy = sum(c.energy for c in creatures) / len(creatures)
    avg_age = sum(c.age for c in creatures) / len(creatures)
    diversity = calculate_diversity(creatures)
    elite_count = sum(1 for c in creatures if c.elite_status)
    apex_count = sum(1 for c in creatures if c.apex_status)
    
    return {
        "avg_energy": avg_energy,
        "avg_age": avg_age,
        "diversity": diversity,
        "elite_ratio": elite_count / len(creatures),
        "apex_ratio": apex_count / len(creatures)
    }


def get_dominant_personality(creatures):
    """Get the most common personality in population"""
    if not creatures:
        return None
    
    personality_counts = {}
    for c in creatures:
        personality_counts[c.personality] = personality_counts.get(c.personality, 0) + 1
    
    return max(personality_counts.items(), key=lambda x: x[1])[0] if personality_counts else None


class CircularBuffer:
    """Fixed-size circular buffer for efficient data storage"""
    
    def __init__(self, max_size):
        self.max_size = max_size
        self.data = []
    
    def append(self, item):
        """Add item to buffer"""
        self.data.append(item)
        if len(self.data) > self.max_size:
            self.data.pop(0)
    
    def get_all(self):
        """Get all items in buffer"""
        return self.data.copy()
    
    def get_recent(self, n):
        """Get n most recent items"""
        return self.data[-n:] if n < len(self.data) else self.data.copy()
    
    def clear(self):
        """Clear all items"""
        self.data.clear()
    
    def __len__(self):
        return len(self.data)
