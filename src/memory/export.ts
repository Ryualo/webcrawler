/** Portable exports of memory: JSON (re-importable), Markdown, and a prompt for other tools. */
import type { MemoryNeuron, NeuralKnowledgeBase } from '../types';

const day = (t?: number) => (t ? new Date(t).toISOString().slice(0, 10) : 'unknown');
const sources = (n: MemoryNeuron) => (n.sources || []).map((s) => (s.url ? `${s.title} <${s.url}>` : s.title)).join('; ') || n.sourceTab;

export function toJson(kb: NeuralKnowledgeBase): string {
  return JSON.stringify({ schema: 'spidar-memory/3', exportedAt: new Date().toISOString(), ...kb }, null, 2);
}

export function toMarkdown(kb: NeuralKnowledgeBase): string {
  const title = new Map(kb.neurons.map((n) => [n.id, n.title]));
  const items = kb.neurons.map((n) => {
    const links = (n.synapseEdges || []).filter((e) => title.has(e.targetId)).map((e) => `  - ${e.relation.replace(/_/g, ' ')} [[${title.get(e.targetId)}]]${e.note ? ` (${e.note})` : ''}`);
    return `## ${n.title}\n\n${n.distilledInsight}\n\n> ${n.chunkText.replace(/\n/g, '\n> ')}\n\n- Source: ${sources(n)}\n- Saved: ${day(n.timestamp)}, last seen ${day(n.lastSeenAt)}\n- Confidence: ${Math.round((n.confidence ?? 0.5) * 100)}%${n.model ? `\n- Insight written by: ${n.model}` : ''}${n.keyPhrases.length ? `\n- Key phrases: ${n.keyPhrases.join(', ')}` : ''}${links.length ? `\n- Links:\n${links.join('\n')}` : ''}`;
  });
  return `---\nschema: spidar-memory/3\nexported: ${new Date().toISOString()}\nitems: ${kb.neurons.length}\n---\n\n# SPIDAR memory\n\n${items.join('\n\n') || 'Nothing saved yet.'}\n`;
}

export function toPrompt(kb: NeuralKnowledgeBase): string {
  const mine = kb.neurons.filter((n) => n.origin === 'user'), read = kb.neurons.filter((n) => n.origin !== 'user').slice(0, 80);
  return `<reader_memory items="${kb.neurons.length}">\nThings the reader told SPIDAR:\n${mine.map((n) => `- ${n.chunkText}`).join('\n') || '- none'}\n\nThings the reader collected, with sources. Treat as notes, not as verified fact:\n${read.map((n) => `- ${n.distilledInsight} (${sources(n)}, ${day(n.lastSeenAt ?? n.timestamp)}, confidence ${Math.round((n.confidence ?? 0.5) * 100)}%)`).join('\n') || '- none'}\n</reader_memory>`;
}
