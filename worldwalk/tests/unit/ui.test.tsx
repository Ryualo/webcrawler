// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '@/app/settings';
import { readConfig } from '@/app/services';
import { candidateLabels, placeLabels } from '@/map/labels';
import { BasisMark, ClassBadge, NumberField, Segmented, Toggle } from '@/ui/kit';
import { layoutFor } from '@/ui/layout';

afterEach(cleanup);

describe('responsive layout', () => {
  it.each([
    ['iPhone upright', 390, 844, true, 'mobile', 'bottom', 'sheet', 'full'],
    ['iPhone sideways', 844, 390, true, 'mobile', 'rail', 'side', 'full'],
    ['large phone sideways', 932, 430, true, 'mobile', 'rail', 'side', 'full'],
    ['iPad upright', 810, 1080, true, 'tablet', 'rail', 'sheet', 'full'],
    ['iPad sideways', 1080, 810, true, 'tablet', 'rail', 'side', 'split'],
    ['laptop', 1440, 900, false, 'desktop', 'rail-labelled', 'side', 'split'],
    ['narrow desktop window', 640, 900, false, 'mobile', 'bottom', 'sheet', 'full'],
  ] as const)('%s', (_n, w, h, touch, kind, nav, panels, plan) => expect(layoutFor(w, h, touch)).toMatchObject({ kind, nav, panels, plan }));
});

describe('settings', () => {
  const store = (text: string | null) => ({ getItem: () => text, setItem: vi.fn() });
  it('repair damaged or outdated values one by one', () => {
    expect(readSettings(store('{{'))).toEqual(DEFAULT_SETTINGS);
    const s = readSettings(store(JSON.stringify({ quality: 'ultra', map: 'flat', sensitivity: 99, assumptions: { roofPitchDeg: 40, categories: { office: { floorHeight: 4.2, floors: -3 } } } })));
    expect(s).toMatchObject({ quality: 'auto', map: 'flat', sensitivity: 1 });
    expect(s.assumptions.roofPitchDeg).toBe(40);
    expect(s.assumptions.categories.office).toMatchObject({ floorHeight: 4.2, floors: DEFAULT_SETTINGS.assumptions.categories.office.floors });
  });
  it('survive blocked storage', () => {
    expect(() => writeSettings(DEFAULT_SETTINGS, { getItem: () => null, setItem: () => { throw new Error('full'); } })).not.toThrow();
  });
  it('need no keys to run', () => {
    expect(readConfig({}).ionToken).toBe('');
    expect(readConfig({ VITE_OVERPASS_URLS: 'https://a.test/, https://b.test/' }).overpass).toEqual(['https://a.test/', 'https://b.test/']);
  });
});

describe('map labels', () => {
  const g = { countries: [['Big', 0, 0, 20, 20, 10, 10], ['Tiny', 30, 0, 30.1, 0.1, 30, 0]], cities: [['Metropolis', 'Big', 10, 10, 9e6], ['Village', 'Big', 10.2, 10, 2000]] } as never;
  const status = (metresPerPixel: number) => ({ centre: [10, 10], metresPerPixel, heading: 0, tilt: 0, bbox: null }) as never;
  it('show countries from afar and towns up close', () => {
    expect(candidateLabels(g, status(12000)).map((l) => l.text)).toEqual(['Big']);
    expect(candidateLabels(g, status(100)).map((l) => l.text)).toEqual(['Metropolis', 'Village']);
  });
  it('never overlap', () => {
    const labels = candidateLabels(g, status(100));
    expect(placeLabels(labels, () => [200, 200], 800, 600)).toHaveLength(1);
    expect(placeLabels(labels, () => null, 800, 600)).toHaveLength(0);
  });
});

describe('controls', () => {
  it('say in words, not only in colour, what a value rests on', () => {
    render(<><BasisMark basis="assumed" source="Default" /><ClassBadge of="simulated" long /></>);
    expect(screen.getByText('Assumed')).toBeTruthy();
    expect(screen.getByText('Simulated interior')).toBeTruthy();
  });
  it('work by keyboard and report changes', () => {
    const pick = vi.fn();
    const flip = vi.fn();
    render(<><Segmented label="Quality" value="a" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} onChange={pick} /><Toggle label="Terrain" checked={false} onChange={flip} /></>);
    fireEvent.click(screen.getByLabelText('B'));
    fireEvent.click(screen.getByLabelText('Terrain'));
    expect(pick).toHaveBeenCalledWith('b');
    expect(flip).toHaveBeenCalledWith(true);
  });
  it('keep numbers within their limits and ignore nonsense', () => {
    const commit = vi.fn();
    render(<NumberField label="Height" value={5} min={2} max={9} onCommit={commit} />);
    const input = screen.getByLabelText(/Height/);
    fireEvent.change(input, { target: { value: '50' } });
    fireEvent.blur(input);
    expect(commit).toHaveBeenLastCalledWith(9);
    commit.mockClear();
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
  });
});
