/** Shared data shapes for reading, memory, chat and outlines. */

export interface DetectedPhrase {
  id: string;
  phrase: string;
  lineIndex: number;
  paragraphIndex: number;
  style: 'cyan_box' | 'pink_highlight';
  category: 'thesis_phrase' | 'metric_phrase' | 'mechanism_phrase' | 'entity_phrase';
  score: number;
}

export interface SalientKeyword {
  word: string;
  score: number;
  rect?: { left: number; top: number; width: number; height: number };
  paragraphIndex?: number;
  lineIndex?: number;
  contextSentence?: string;
  contextType?: 'thesis' | 'metric_evidence' | 'mechanism' | 'conclusion' | 'general';
  category?: 'metric' | 'concept' | 'entity' | 'action';
  highlightStyle?: 'cyan_box' | 'pink_highlight';
}

export interface KnowledgeTriplet {
  subject: string;
  relation: string;
  object: string;
  lineNumber: number;
  confidence: number;
}

export interface ContextualLine {
  lineIndex: number;
  paragraphIndex: number;
  text: string;
  hasHighContext: boolean;
  contextType: 'thesis' | 'metric_evidence' | 'mechanism' | 'conclusion' | 'general';
  contextReason: string;
  keywords: SalientKeyword[];
  phrases?: DetectedPhrase[];
  triplet?: KnowledgeTriplet;
}

export interface WebSummaryResult {
  title: string;
  coreThesis: string;
  executiveBullets: string[];
  keyInsights: string[];
  touchedKeywords: SalientKeyword[];
  contextualLines?: ContextualLine[];
  learnedTriplets?: KnowledgeTriplet[];
  actionItems: string[];
  metrics: {
    wordCount: number;
    compressionRatio: number;
    keywordsAnalyzed: number;
    readTimeReduction: string;
    contextLinesIdentified?: number;
  };
  generatedBy: string;
  /** Page blocks supporting each bullet, same order as executiveBullets. */
  bulletBlocks?: string[][];
  /** Heading each bullet comes from; empty strings where there is none. */
  bulletSections?: string[];
  /** The page's own sentence behind each bullet. */
  bulletQuotes?: string[];
  /** Sentences still being written. */
  pending?: number;
}

export interface ChunkExplanationResult {
  chunkIndex: number;
  chunkText: string;
  naturalSummary: string;
  plainExplanation: string;
  whyItMatters: string;
  keyPhrases: string[];
  neuronId?: string;
  level?: ExplainLevel;
  steps?: string[];
  terms?: { term: string; meaning: string }[];
  /** Page block the explanation belongs to, so the UI can jump back to it. */
  blockId?: string;
  generatedBy?: string;
  caution?: string;
}

export type ExplainLevel = 'simple' | 'detailed' | 'technical' | 'steps' | 'example';

export type NeuronCategory =
  | 'manual_deep_read'
  | 'entity_context'
  | 'qwen_synthesis'
  | 'core_architecture';

export type NeuronRelationType =
  | 'supports'
  | 'contradicts'
  | 'extends'
  | 'part_of'
  | 'evidence_for'
  | 'related_to';

export interface NeuronSynapseEdge {
  targetId: string;
  relation: NeuronRelationType;
  weight: number;
  note?: string;
  /** Who asserted the link. Only the user or a model may claim more than similarity. */
  basis?: 'similarity' | 'numbers' | 'model' | 'user' | 'legacy';
}

/**
 * Second Brain Memory Neuron: stores a digested chunk of data, its natural insight,
 * key phrases, and typed synaptic connections to other neurons in the Neural Graph.
 */
export interface MemoryNeuron {
  id: string;
  title: string;
  chunkText: string;
  distilledInsight: string;
  keyPhrases: string[];
  synapses: string[]; // connected neuron IDs or titles
  synapseEdges?: NeuronSynapseEdge[]; // typed relationship edges
  strength: number; // 1.0 to 5.0 synaptic weight
  sourceTab: string;
  timestamp: number;
  category?: NeuronCategory;
  fullSentences?: string[];
  metrics?: string[];
  /** Every place this item was read. Items are never stored without one. */
  sources?: MemorySource[];
  origin?: 'page' | 'user' | 'ai' | 'research' | 'import';
  /** 0..1. How far to trust the item, from its origin and independent sources. */
  confidence?: number;
  /** Model that wrote the insight, when a model did. */
  model?: string;
  updatedAt?: number;
  lastSeenAt?: number;
  editedByUser?: boolean;
}

export interface MemorySource {
  url: string;
  title: string;
  at: number;
  quote?: string;
}

export interface MemoryFact {
  id: string;
  content: string;
  category: 'preference' | 'domain_knowledge' | 'correction' | 'user_note' | 'article_triplet';
  confidence: number;
  timestamp: number;
  source: 'user_prompt' | 'tab_crawl' | 'conversation';
}

export interface ConceptNode {
  term: string;
  frequency: number;
  weight: number;
  associatedTerms: string[];
  lastSeen: number;
}

export interface UploadedDocument {
  id: string;
  title: string;
  content: string;
  docType: 'assignment' | 'rubric' | 'source' | 'notes';
  wordCount: number;
  addedAt: number;
}

export type OutlineDocumentType =
  | 'essay'
  | 'research_paper'
  | 'assignment'
  | 'presentation'
  | 'project_plan';

export interface OutlineSectionItem {
  id: string;
  heading: string;
  level: 1 | 2 | 3;
  coreArgument: string;
  supportingEvidence: string[];
  explanation: string;
  counterargument?: string;
  sourceCitations: string[];
  draftContent?: string;
}

export interface StructuredOutline {
  id: string;
  title: string;
  documentType: OutlineDocumentType;
  assignmentAnalysis: {
    coreObjective: string;
    keyRequirements: string[];
    rubricPriorities: string[];
    toneAndAudience: string;
  };
  thesisStatement: string;
  argumentArchitecture: string;
  sections: OutlineSectionItem[];
  fullDraft?: string;
  modelUsed: string;
  updatedAt: number;
}

export interface NeuralKnowledgeBase {
  version: string;
  createdAt: number;
  updatedAt: number;
  totalConversations: number;
  totalTabsScanned: number;
  totalLinesAnalyzed: number;
  neurons: MemoryNeuron[];
  facts: MemoryFact[];
  triplets: KnowledgeTriplet[];
  concepts: Record<string, ConceptNode>;
  userPreferences: Record<string, string>;
  learnedVocabulary: Record<string, number>;
  manuallyReadTabs?: string[];
}

export interface WebSearchCitation {
  title: string;
  url: string;
  snippet: string;
  sourceType?: 'web_page' | 'memory' | 'active_tab';
}

export interface TrainedNeuronSummary {
  id?: string;
  title: string;
  insight: string;
  keyPhrases: string[];
  wasMerged?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  /** What the reader should double-check about this answer. */
  caution?: string;
  timestamp: number;
  usedMemoryFacts?: string[];
  activatedNeurons?: string[];
  citedBlocks?: string[];
  webSources?: WebSearchCitation[];
  modelUsed?: string;
  cognitiveMode?: 'model' | 'on_device' | 'memory' | 'context_clarification';
  trainedNeuron?: TrainedNeuronSummary;
  isStreaming?: boolean;
  errorState?: string;
}



