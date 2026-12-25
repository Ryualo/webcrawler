import type { LonLat } from '@/core/types';

export const CONTRIBUTION_KINDS = ['floorplan', 'model', 'scan', 'indoor-map', 'layout'] as const;
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

export const KIND_LABEL: Record<ContributionKind, string> = {
  floorplan: 'Floor plan image',
  model: '3D model',
  scan: '3D scan',
  'indoor-map': 'Indoor map data',
  layout: 'Drawn layout',
};

export const LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'ODbL-1.0', 'All rights reserved'] as const;
export type Licence = (typeof LICENCES)[number];

/** What the space is. Homes get stricter rules because a precise layout can put people at risk. */
export type SpaceKind = 'public' | 'workplace' | 'home';

export type ReviewState = 'private' | 'submitted' | 'approved' | 'rejected';

export const CHECKS = {
  rights: 'The contributor owns this or may share it under the licence given',
  people: 'No people, documents, screens or belongings that identify someone',
  security: 'No alarm panels, locks, safes or restricted areas',
  consent: 'Whoever lives or works there agreed to sharing it',
  location: 'It belongs to the building it is attached to',
} as const;
export type CheckId = keyof typeof CHECKS;

export interface Placement {
  /** Building space, metres; the model's own base centre goes here. */
  u: number;
  v: number;
  z: number;
  /** Radians around the vertical axis. */
  angle: number;
  scale: number;
}

export interface Contribution {
  id: string;
  kind: ContributionKind;
  name: string;
  createdAt: string;
  buildingId: string | null;
  buildingName?: string;
  position: LonLat | null;
  floor: number;
  file: { name: string; type: string; bytes: number; format: string } | null;
  author: string;
  licence: Licence;
  /** Where it comes from: "measured by hand", "architect's drawing", … */
  origin: string;
  space: SpaceKind;
  /** The people who use a home agreed to sharing it. */
  consent: boolean;
  review: { state: ReviewState; checks: CheckId[]; reviewer?: string; note?: string; at?: string };
  /** Set only by an approving review that recorded how the content was checked against reality. */
  verified?: { method: string; reference: string; by: string; at: string };
  details: { triangles?: number; points?: number; size?: [number, number, number]; pixels?: [number, number]; rooms?: number; warnings: string[] };
  placement?: Placement;
  /** Floor-plan underlay: metres per pixel and pose on the plan. */
  underlay?: { scale: number; u: number; v: number; angle: number; opacity: number };
}

export const contributionClass = (c: Contribution): 'verified' | 'contributed' => (c.verified ? 'verified' : 'contributed');

/** Everything that must be put right before a contribution may be submitted for review. */
export function submitBlockers(c: Contribution): string[] {
  const out: string[] = [];
  if (!c.author.trim()) out.push('Say who made it.');
  if (!c.origin.trim()) out.push('Say where it comes from.');
  if (c.licence === 'All rights reserved') out.push('Choose a licence that allows sharing.');
  if (!c.buildingId) out.push('Attach it to a building.');
  if (c.space === 'home' && !c.consent) out.push('Homes need the agreement of the people living there.');
  return out;
}

export function submit(c: Contribution): Contribution {
  if (submitBlockers(c).length) throw new Error('This contribution is not ready to be submitted.');
  return { ...c, review: { state: 'submitted', checks: [] } };
}

/** Back to private at any time; approval has to be earned again afterwards. */
export const withdraw = (c: Contribution): Contribution => ({ ...c, review: { state: 'private', checks: [] }, verified: undefined });

export interface Decision {
  approve: boolean;
  reviewer: string;
  checks: CheckId[];
  note: string;
  /** Present when the reviewer compared it with the real building. */
  verification?: { method: string; reference: string };
}

export function reviewBlockers(c: Contribution, d: Decision): string[] {
  const out: string[] = [];
  if (c.review.state !== 'submitted') out.push('It has not been submitted.');
  if (!d.reviewer.trim()) out.push('Enter the reviewer’s name.');
  if (d.reviewer.trim().toLowerCase() === c.author.trim().toLowerCase() && d.reviewer.trim()) out.push('Someone other than the author has to review it.');
  if (d.approve) {
    const missing = (Object.keys(CHECKS) as CheckId[]).filter((k) => !d.checks.includes(k));
    if (missing.length) out.push('Every check must pass before approval.');
    if (d.verification && (!d.verification.method.trim() || !d.verification.reference.trim())) out.push('Verification needs both a method and a reference.');
  } else if (!d.note.trim()) out.push('Say why it is rejected.');
  return out;
}

export function review(c: Contribution, d: Decision, at = new Date().toISOString()): Contribution {
  const blockers = reviewBlockers(c, d);
  if (blockers.length) throw new Error(blockers[0]);
  const reviewer = d.reviewer.trim();
  return {
    ...c,
    review: { state: d.approve ? 'approved' : 'rejected', checks: d.checks, reviewer, note: d.note.trim() || undefined, at },
    verified: d.approve && d.verification ? { ...d.verification, by: reviewer, at } : undefined,
  };
}

/** Only approved work may leave as a shareable package. */
export const canShare = (c: Contribution): boolean => c.review.state === 'approved' && submitBlockers(c).length === 0;

/** Any change to what was reviewed sends it back to private. */
export function amend(c: Contribution, change: Partial<Contribution>): Contribution {
  const cosmetic = Object.keys(change).every((k) => k === 'placement' || k === 'underlay');
  const next = { ...c, ...change };
  return cosmetic || c.review.state === 'private' ? next : withdraw(next);
}
