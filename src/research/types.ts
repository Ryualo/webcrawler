import type { PageBlock } from '../page/types';

export interface ResearchConfig {
  objective: string;
  seeds: string[];
  /** Link hops from a seed. 0 reads only the seeds. */
  depth: number;
  maxPages: number;
  /** Empty: only the seeds' own sites. */
  allowedDomains: string[];
  /** Follow links to any site. */
  anyDomain: boolean;
  /** Pause between requests to one site. robots.txt may raise it. */
  delayMs: number;
}

export interface Claim {
  text: string;
  quote: string;
  sourceUrl: string;
  sourceTitle: string;
}

export interface ResearchPage {
  url: string;
  title: string;
  depth: number;
  from: string | null;
  status: 'read' | 'robots' | 'denied' | 'unsupported' | 'error' | 'thin';
  note?: string;
  relevance: number;
  fetchedAt: number;
  words: number;
  /** Best-matching passages; full text is not kept. */
  passages: PageBlock[];
  claims: Claim[];
}

export interface ResearchReport {
  summary: string;
  findings: { text: string; sources: string[] }[];
  conflicts: { topic: string; positions: { text: string; source: string }[] }[];
  gaps: string[];
  by: string;
  at: number;
}

export interface ResearchJob {
  id: string;
  config: ResearchConfig;
  status: 'running' | 'paused' | 'done' | 'cancelled' | 'failed';
  phase: 'crawl' | 'analyze' | 'synthesize' | 'finished';
  createdAt: number;
  updatedAt: number;
  frontier: { url: string; depth: number; from: string | null; score: number }[];
  seen: string[];
  pages: ResearchPage[];
  report: ResearchReport | null;
  error?: string;
  current?: string;
}

export type ResearchJobSummary = Pick<ResearchJob, 'id' | 'config' | 'status' | 'phase' | 'createdAt' | 'updatedAt' | 'error' | 'current'> & { read: number; tried: number; queued: number; hasReport: boolean };
