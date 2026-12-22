export type BlockKind =
  | 'heading' | 'paragraph' | 'list' | 'quote' | 'code' | 'table'
  | 'image' | 'video' | 'nav' | 'form' | 'other';

export interface PageBlock {
  id: string;
  kind: BlockKind;
  text: string;
  level?: number;
  /** Nearest heading path, outermost first. */
  section: string[];
  src?: string;
  words: number;
}

export interface PageSnapshot {
  url: string;
  title: string;
  description: string;
  lang: string;
  blocks: PageBlock[];
  selection: string;
  capturedAt: number;
}
