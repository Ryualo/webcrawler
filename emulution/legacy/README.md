# Emulution - Advanced Evolution Simulator

An immersive neural network-based predator-prey evolution simulator with persistent genetics, personality systems, and environmental dynamics.

## Features

### Core Evolution System
- **Neural Network Brains**: Each creature has a 2-layer neural network that evolves through natural selection
- **Genetic DNA System**: 8-character DNA sequences that mutate and evolve across generations
- **Personality Types**: 12+ distinct behavioral patterns (Aggressive, Cautious, Stalker, Pack Hunter, etc.)
- **Elite & Apex Status**: Exceptional creatures gain special abilities and visual indicators
- **Persistent Evolution**: Generations are saved and loaded automatically

### Advanced Creature Behaviors
- **Smell Tracking System**: Predators can detect and follow scent trails
- **Pack Hunting**: Coordinated group behavior for enhanced hunting
- **Migration Patterns**: Strategic movement across the map
- **Panic Response**: Prey flee intelligently from threats
- **Energy Management**: Dynamic metabolism and reproduction costs

### New Enhancement Systems

#### 🌍 Environment System (`environment.py`)
- **Terrain Types**: Grassland, Forest, Water, Mountain with unique properties
- **Terrain Effects**: Movement speed, visibility, and energy modifiers
- **Weather System**: Clear, Rain, Storm cycles affecting gameplay
- **Environmental Hazards**: Fire, Flood, Storm events that challenge survival
- **Procedural Generation**: Coherent terrain using noise-based algorithms

#### 📊 Statistics & Analytics (`statistics_analyzer.py`)
- **Real-time Analysis**: Population health, energy trends, genetic diversity
- **Trend Detection**: Automatic identification of population patterns
- **Health Assessment**: 5-tier health rating (Excellent → Critical)
- **Insights Generator**: AI-driven observations and warnings
- **Data Export**: JSON export for external analysis

#### 🏆 Achievement System (`achievements.py`)
- **12+ Achievements**: Bronze, Silver, Gold, Platinum tiers
- **Progress Tracking**: Persistent unlock history with timestamps
- **Milestone Detection**: Generation markers, population records, rare events
- **Completion Percentage**: Track your simulation mastery

#### 🎯 Event System (`event_system.py`)
- **Event Logging**: Track kills, births, extinctions, and milestones
- **Visual Notifications**: On-screen alerts with fade effects
- **Event Statistics**: Analyze simulation history
- **Audio Feedback**: Optional sound effects for major events

#### 🛠️ Utilities (`utils.py`)
- **Math Helpers**: Distance, angles, interpolation, smoothstep
- **Color Functions**: Gradients, personality colors, lerping
- **Data Analysis**: Fitness calculation, diversity metrics, population health
- **JSON Management**: Simplified save/load operations

#### ⚙️ Configuration System (`config.json`)
- **Centralized Settings**: Adjust all simulation parameters from one file
- **Display Options**: FPS, time scale, UI toggles
- **Creature Parameters**: Speed, energy, vision ranges, reproduction costs
- **Environment Settings**: Enable/disable terrain, weather, hazards
- **Feature Toggles**: Achievements, audio, statistics

## Installation

### Prerequisites
```bash
# Python 3.8 or higher required
python --version
```

### Install Dependencies
```bash
pip install -r requirements.txt
```

Required packages:
- `pygame>=2.5.0` - Graphics and game engine
- `numpy>=1.24.0` - Numerical computations
- `pandas>=2.0.0` - Data analysis (optional)
- `matplotlib>=3.7.0` - Visualization (optional)

## Usage

### Running the Simulation
```bash
python persistent_evolution.py
```

### Controls
- **Mouse Click**: Select and track individual creatures
- **Scroll Wheel**: Adjust UI scroll position
- **ESC**: Quit simulation
- **Space**: Pause/Resume (if implemented)

### Configuration
Edit `config.json` to customize:
```json
{
  "simulation": {
    "max_total_creatures": 50,
    "mutation_rate": 0.15
  },
  "environment": {
    "enabled": true,
    "weather_enabled": true
  }
}
```

## Project Structure

```
emulution/
├── persistent_evolution.py      # Main simulation (1195 lines)
├── config.json                  # Configuration settings
├── requirements.txt             # Python dependencies
├── README.md                    # This file
├── utils.py                     # Utility functions (260 lines)
├── event_system.py              # Event logging & notifications (185 lines)
├── environment.py               # Terrain & weather system (231 lines)
├── achievements.py              # Achievement tracking (193 lines)
├── statistics_analyzer.py       # Advanced analytics (295 lines)
└── evolution_vault/             # Save data directory
    ├── generation_history.json  # Evolution history
    └── achievements.json        # Achievement progress
```

## Architecture

### Creature System
Each creature has:
- **Brain**: Neural network (5 inputs → 12 hidden → 2 outputs)
- **DNA**: Genetic code influencing traits
- **Personality**: Behavioral archetype
- **Status**: Elite/Apex designations
- **Memory**: Smell trails, targets, migration routes

### Neural Network Inputs
1. Nearest target distance (normalized)
2. Angle to target
3. Current energy level
4. Nearest threat distance (prey only)
5. Population density / terrain info

### Neural Network Outputs
1. Turn angle (-1 to 1)
2. Speed multiplier (0 to 1)

## Performance

- **60 FPS** target with 50 creatures
- **Statistics Update**: Every 10 frames (reduces overhead)
- **Terrain Rendering**: Optimized grid system
- **Event Processing**: Circular buffer with max history

## Data Persistence

### Generation History
- Top 15 prey and 10 predators saved per generation
- Neural network weights preserved
- DNA sequences tracked
- Located in `evolution_vault/generation_history.json`

### Achievement Progress
- Unlock times and progress percentages
- Persistent across sessions
- Located in `evolution_vault/achievements.json`

## Extending the Simulation

### Adding New Personalities
Edit the `_determine_personality()` method in `Creature` class.

### Adding New Achievements
Register in `achievements.py`:
```python
self.register(Achievement(
    "my_achievement",
    "Achievement Name",
    "Description",
    lambda w: condition_check(w),
    tier="gold"
))
```

### Adding New Terrain Types
Extend `TerrainType` class in `environment.py` and update generation logic.

## Troubleshooting

### Low FPS
- Reduce `max_total_creatures` in config.json
- Disable environment rendering
- Increase `update_interval` in statistics analyzer

### Save File Corruption
- Delete `evolution_vault/generation_history.json`
- Simulation will start fresh with new population

### Import Errors
- Ensure all enhancement files are in the same directory
- Check Python version (3.8+ required)
- Reinstall requirements: `pip install -r requirements.txt`

## Credits

Enhanced evolution simulator featuring:
- Neural network evolution
- Genetic algorithms
- Behavioral emergence
- Ecological simulation
- Persistent world state

## License

Open source - feel free to modify and extend!

## Future Enhancements

Potential additions:
- [ ] Multi-biome maps with migration
- [ ] Sexual reproduction with DNA crossover
- [ ] Day/night cycles
- [ ] Food sources and resource competition
- [ ] Social hierarchy and territories
- [ ] Replay system for interesting moments
- [ ] Web-based visualization dashboard
- [ ] Machine learning analysis of strategies

---

**Enjoy watching evolution unfold!** 🧬🦎🌿

