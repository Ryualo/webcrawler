"""
Event system for tracking significant simulation events and providing audio/visual feedback
"""
import pygame
import random
from datetime import datetime
from utils import CircularBuffer, timestamp


class EventType:
    """Event type constants"""
    PREDATOR_KILL = "predator_kill"
    CREATURE_BIRTH = "creature_birth"
    CREATURE_DEATH = "creature_death"
    ELITE_ACHIEVED = "elite_achieved"
    APEX_ACHIEVED = "apex_achieved"
    MASS_EXTINCTION = "mass_extinction"
    POPULATION_BOOM = "population_boom"
    GENETIC_MUTATION = "genetic_mutation"
    GENERATION_MILESTONE = "generation_milestone"
    RARE_PERSONALITY = "rare_personality"
    PACK_FORMATION = "pack_formation"
    TERRITORY_ESTABLISHED = "territory_established"


class Event:
    """Represents a single simulation event"""
    
    def __init__(self, event_type, description, data=None, importance=1):
        self.type = event_type
        self.description = description
        self.data = data or {}
        self.importance = importance  # 1-5 scale
        self.timestamp = timestamp()
        self.display_timer = 5.0  # How long to display
        
    def __repr__(self):
        return f"Event({self.type}, {self.description})"


class EventSystem:
    """Manages event logging, notifications, and audio feedback"""
    
    def __init__(self, max_history=100, audio_enabled=True):
        self.max_history = max_history
        self.event_history = CircularBuffer(max_history)
        self.active_notifications = []
        self.audio_enabled = audio_enabled
        
        # Event statistics
        self.event_counts = {}
        self.total_events = 0
        
        # Initialize pygame mixer for sound
        if self.audio_enabled:
            try:
                pygame.mixer.init(frequency=22050, size=-16, channels=2, buffer=512)
                self.sounds_loaded = False  # Placeholder
            except:
                print("Audio unavailable - continuing without sound")
                self.audio_enabled = False
                self.sounds_loaded = False
        else:
            self.sounds_loaded = False
    
    def log_event(self, event_type, description, data=None, importance=1, play_sound=True):
        """Log a new event"""
        event = Event(event_type, description, data, importance)
        self.event_history.append(event)
        
        # Update statistics
        self.event_counts[event_type] = self.event_counts.get(event_type, 0) + 1
        self.total_events += 1
        
        # Add to active notifications if important enough
        if importance >= 2:
            self.active_notifications.append(event)
        
        return event
    
    def update(self, dt):
        """Update active notifications"""
        for notification in self.active_notifications[:]:
            notification.display_timer -= dt
            if notification.display_timer <= 0:
                self.active_notifications.remove(notification)
    
    def get_recent_events(self, count=10):
        """Get most recent events"""
        return self.event_history.get_recent(count)
    
    def get_events_by_type(self, event_type):
        """Get all events of specific type"""
        all_events = self.event_history.get_all()
        return [e for e in all_events if e.type == event_type]
    
    def get_event_count(self, event_type):
        """Get count of specific event type"""
        return self.event_counts.get(event_type, 0)
    
    def clear_notifications(self):
        """Clear all active notifications"""
        self.active_notifications.clear()
    
    def render_notifications(self, screen, x, y, font):
        """Render active notifications on screen"""
        if not self.active_notifications:
            return
        
        notification_height = 30
        padding = 5
        
        for i, event in enumerate(self.active_notifications[:5]):  # Show max 5
            # Background with alpha based on timer
            alpha = min(255, int(event.display_timer * 51))
            color = self._get_event_color(event.type)
            
            # Create surface for notification
            text_surface = font.render(event.description, True, (255, 255, 255))
            
            # Background rectangle
            bg_width = text_surface.get_width() + padding * 2
            bg_height = notification_height
            bg_rect = pygame.Rect(x, y + i * (bg_height + 5), bg_width, bg_height)
            
            # Draw with transparency
            s = pygame.Surface((bg_width, bg_height))
            s.set_alpha(alpha)
            s.fill(color)
            screen.blit(s, bg_rect)
            
            # Draw text
            screen.blit(text_surface, (x + padding, y + i * (bg_height + 5) + padding))
    
    def _get_event_color(self, event_type):
        """Get color for event type"""
        colors = {
            EventType.PREDATOR_KILL: (150, 0, 0),
            EventType.CREATURE_BIRTH: (0, 150, 0),
            EventType.CREATURE_DEATH: (100, 100, 100),
            EventType.ELITE_ACHIEVED: (200, 150, 0),
            EventType.APEX_ACHIEVED: (255, 200, 0),
            EventType.MASS_EXTINCTION: (200, 0, 0),
            EventType.POPULATION_BOOM: (0, 200, 100),
            EventType.GENETIC_MUTATION: (150, 0, 150),
            EventType.GENERATION_MILESTONE: (0, 150, 200),
            EventType.RARE_PERSONALITY: (200, 100, 200),
        }
        return colors.get(event_type, (128, 128, 128))
    
    def export_events(self, filepath):
        """Export event history to file"""
        events_data = []
        for event in self.event_history.get_all():
            events_data.append({
                "type": event.type,
                "description": event.description,
                "timestamp": event.timestamp,
                "importance": event.importance,
                "data": event.data
            })
        
        from utils import save_json
        return save_json({"events": events_data, "statistics": self.event_counts}, filepath)


# Global event system instance
_event_system = None

def get_event_system():
    """Get global event system instance"""
    global _event_system
    if _event_system is None:
        _event_system = EventSystem()
    return _event_system


def log_event(event_type, description, data=None, importance=1):
    """Convenience function to log events"""
    return get_event_system().log_event(event_type, description, data, importance)

