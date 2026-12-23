/** The complete contract between UI surfaces and the SPIDAR engine. */
import type { ChatMessage, ChunkExplanationResult, ExplainLevel, MemoryNeuron, NeuralKnowledgeBase, NeuronRelationType, OutlineDocumentType, OutlineSectionItem, StructuredOutline, UploadedDocument, WebSearchCitation, WebSummaryResult } from '../types';
import type { ModelInfo, ModelRef, PublicSettings, Settings } from './settings';
import type { PageBlock, PageSnapshot } from '../page/types';
import type { Cluster } from '../memory/graph';
import type { IngestItem, Recall } from '../memory/service';
import type { UsageRow } from '../ai/orchestrator';
import type { ImagePart } from '../ai/providers';
import type { ReadingSession } from '../gaze/attention';
import type { ResearchConfig, ResearchJob, ResearchJobSummary } from '../research/types';
import type { PageChange } from '../research/changes';
import type { CalibrationReport, GazeStatus } from '../gaze/types';
import type { ScreenBox } from '../gaze/rough';
import type { DeviceStatus } from '../device/models';

export interface Suggestion {
  id: string;
  kind: 'term' | 'connection' | 'conflict' | 'concept' | 'question' | 'complex' | 'missing' | 'followup';
  title: string;
  detail: string;
  blockId?: string;
  memoryId?: string;
  url?: string;
  by: 'model' | 'memory';
}

export interface OverlookedNote {
  blockId: string;
  heading: string;
  concepts: string[];
  explanation: string;
  whyItMatters: string;
  by: string;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  links: { title: string; url: string }[];
  createdAt: number;
  updatedAt: number;
}

export interface SavedChat {
  id: string;
  title: string;
  url: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface SettingsForUi {
  settings: Settings;
  /** Providers that have a stored key. Keys themselves never leave storage. */
  keyed: string[];
}

export type MethodMap = {
  'settings.public': (p: null) => PublicSettings;
  'settings.get': (p: null) => SettingsForUi;
  'settings.save': (p: { settings: Settings }) => SettingsForUi;
  'settings.setKey': (p: { providerId: string; key: string }) => { keyed: string[] };
  'settings.speed': (p: { speed: number }) => PublicSettings;
  'models.list': (p: { providerId: string }) => ModelInfo[];
  'models.test': (p: ModelRef) => { latencyMs: number; reply: string };
  'usage.get': (p: null) => UsageRow[];
  'usage.reset': (p: null) => null;

  'page.summarize': (p: { page: PageSnapshot; save: boolean }) => WebSummaryResult;
  'page.explain': (p: { page: PageSnapshot; text: string; blockId?: string; index: number; level: ExplainLevel; save?: boolean }) => ChunkExplanationResult;
  'page.explainImage': (p: { page: PageSnapshot; blockId: string; image: ImagePart | null; src?: string; level: ExplainLevel }) => ChunkExplanationResult;
  'page.suggest': (p: { page: PageSnapshot; limit: number; /** Only what can be found without sending anything out. */ local?: boolean }) => Suggestion[];
  'page.overlooked': (p: { page: PageSnapshot; blockIds: string[] }) => OverlookedNote[];
  'page.handoff': (p: { page: PageSnapshot; view: string }) => null;
  'page.handed': (p: null) => PageSnapshot | null;
  'page.visit': (p: { page: PageSnapshot }) => { change: PageChange | null };

  'memory.view': (p: null) => NeuralKnowledgeBase;
  'memory.count': (p: null) => number;
  'memory.recall': (p: { query: string; limit?: number; excludeUrl?: string }) => Recall[];
  'memory.add': (p: { items: IngestItem[] }) => { added: string[]; merged: string[]; conflicts: { a: string; b: string; note: string }[] };
  'memory.update': (p: { id: string; patch: Partial<Pick<MemoryNeuron, 'title' | 'distilledInsight' | 'chunkText' | 'category' | 'keyPhrases'>> }) => null;
  'memory.relate': (p: { a: string; b: string; relation: NeuronRelationType }) => null;
  'memory.unrelate': (p: { a: string; b: string }) => null;
  'memory.merge': (p: { keep: string; drop: string }) => null;
  'memory.delete': (p: { ids: string[] }) => null;
  'memory.clear': (p: null) => null;
  'memory.import': (p: { data: any }) => { imported: number; skipped: number };
  'memory.reindex': (p: null) => { indexed: number; available: boolean };
  'memory.clusters': (p: null) => Cluster[];
  'memory.duplicates': (p: null) => { a: MemoryNeuron; b: MemoryNeuron; score: number }[];
  'memory.analyzeLinks': (p: null) => { checked: number; changed: number };

  'sessions.save': (p: { session: ReadingSession }) => null;
  'sessions.list': (p: null) => ReadingSession[];
  'sessions.delete': (p: { ids: string[] }) => null;

  'notes.list': (p: null) => Note[];
  'notes.save': (p: { note: Note }) => null;
  'notes.delete': (p: { id: string }) => null;
  'chats.list': (p: null) => SavedChat[];
  'chats.save': (p: { chat: SavedChat }) => null;
  'chats.delete': (p: { id: string }) => null;

  'research.find': (p: { query: string }) => WebSearchCitation[];
  'research.start': (p: { config: ResearchConfig }) => { id: string };
  'research.list': (p: null) => ResearchJobSummary[];
  'research.get': (p: { id: string }) => ResearchJob | null;
  'research.cancel': (p: { id: string }) => null;
  'research.resume': (p: { id: string }) => null;
  'research.delete': (p: { id: string }) => null;
  'research.recheck': (p: { id: string }) => { url: string; title: string; change: PageChange }[];

  'outline.create': (p: OutlineRequest) => StructuredOutline;
  'outline.section': (p: { outlineTitle: string; thesisStatement: string; section: OutlineSectionItem; action: 'expand' | 'shorten' | 'rewrite' | 'counterargument' | 'draft_section'; customInstruction?: string; webpageText?: string }) => { section: OutlineSectionItem; modelUsed: string };
  'outline.draft': (p: { outline: StructuredOutline; webpageText?: string }) => { fullDraft: string; modelUsed: string };

  'page.fetch': (p: { url: string }) => PageSnapshot;
  'gaze.status': (p: null) => GazeStatus;
  'gaze.start': (p: null) => GazeStatus;
  'gaze.stop': (p: null) => GazeStatus;
  'gaze.calibrate': (p: { action: 'begin' | 'sample' | 'finish' | 'cancel'; x?: number; y?: number; screen?: ScreenBox }) => CalibrationReport | null;
  /** Tells the tracker which screen the page is on and, after a click, where the reader was looking. */
  'gaze.hint': (p: { screen: ScreenBox; x?: number; y?: number; t?: number }) => null;
  'gaze.forget': (p: null) => null;
  'device.status': (p: null) => DeviceStatus;
  'device.download': (p: { id: string }) => DeviceStatus;
  'device.cancel': (p: { id: string }) => DeviceStatus;
  /** Answer with this model wherever no other one is chosen. */
  'device.use': (p: { id: string }) => DeviceStatus;
  'device.remove': (p: { id: string }) => DeviceStatus;
  'app.open': (p: { view: string }) => null;
};

export type Api = MethodMap;

export type StreamApi = {
  'chat.ask': (p: { question: string; page: PageSnapshot | null; history: { role: 'user' | 'assistant'; content: string }[]; focus?: string[]; docs?: UploadedDocument[] }) => ChatMessage;
};

export interface OutlineRequest {
  assignmentPrompt: string;
  rubricCriteria: string;
  documentType: OutlineDocumentType;
  webpageTitle: string;
  webpageText: string;
  selectedText?: string;
  uploadedDocs: UploadedDocument[];
  useMemory: boolean;
}

export type { PageBlock };
