import { describe, expect, it, vi } from 'vitest';
import {
	calculateImportTotals,
	filterPeopleByKeywords,
	isSafeRegexPattern,
	reconcileTrackingImport,
	sanitizeExternalUrl
} from './people_helpers';
import { DATA_SYNC_SAVE_STATE } from './stores/data_stores';

vi.mock('$env/static/public', () => ({
	PUBLIC_GOOGLE_DRIVE_API_KEY: 'test-key',
	PUBLIC_GOOGLE_DRIVE_CLIENT_ID: 'test-client'
}));

vi.mock('$app/stores', () => ({
	page: { subscribe: () => () => {} }
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

import { dataInterface } from './data';

describe('filterPeopleByKeywords (#120)', () => {
	const people = [
		{ id: '1-alice-smith', name: 'Alice Smith', images: ['a.jpg'], __json: '' },
		{ id: '2-bob-jones', name: 'Bob Jones', images: [], __json: '' },
		{ id: '3-alice-cooper', name: 'alice cooper', images: ['c.jpg'], __json: '' }
	].map((p) => ({ ...p, __json: JSON.stringify(p) }));

	it('returns all people when keywords are empty', () => {
		expect(filterPeopleByKeywords(people, '')).toHaveLength(3);
	});

	it('matches plain text case-insensitively', () => {
		const res = filterPeopleByKeywords(people, 'alice');
		expect(res.map((p) => p.id)).toEqual(['1-alice-smith', '3-alice-cooper']);
	});

	it('honors explicit regex without flags as case-sensitive', () => {
		const res = filterPeopleByKeywords(people, '/Alice/');
		expect(res.map((p) => p.id)).toEqual(['1-alice-smith']);
	});

	it('honors explicit regex with i flag as case-insensitive', () => {
		const res = filterPeopleByKeywords(people, '/Alice/i');
		expect(res.map((p) => p.id)).toEqual(['1-alice-smith', '3-alice-cooper']);
	});

	it('handles stateful g flag without skipping consecutive matches', () => {
		const res = filterPeopleByKeywords(people, '/alice/gi');
		expect(res.map((p) => p.id)).toEqual(['1-alice-smith', '3-alice-cooper']);
	});

	it('keeps Missing Images quick filter working', () => {
		const res = filterPeopleByKeywords(people, '"images":\\[\\]');
		expect(res.map((p) => p.id)).toEqual(['2-bob-jones']);
	});

	it('falls back to substring match when regex syntax is invalid', () => {
		const res = filterPeopleByKeywords(people, '[');
		expect(res).toHaveLength(3);
	});
});

describe('calculateImportTotals & importMergePerson (#121)', () => {
	it('computes post-import count excluding deleted records', () => {
		const totals = calculateImportTotals({
			create: { count: 2 },
			update: { count: 3 },
			delete: { count: 5 },
			same: { count: 90 }
		});
		expect(totals.totalChanges).toBe(10);
		expect(totals.totalOldPlusNew).toBe(100);
		expect(totals.totalAfterImport).toBe(95);
		expect(totals.changePercentage).toBe(10);
	});

	it('handles empty stats without NaN', () => {
		const totals = calculateImportTotals({
			create: { count: 0 },
			update: { count: 0 },
			delete: { count: 0 },
			same: { count: 0 }
		});
		expect(totals.totalAfterImport).toBe(0);
		expect(totals.changePercentage).toBe(0);
	});

	it('preserves existing person ID and deduplicates images during merge', () => {
		const merged = dataInterface.importMergePerson(
			{ id: '5-jane-doe', name: 'Jane Doe', images: ['a.jpg', 'b.jpg'] },
			{ id: '99-jane-doe', name: 'Jane Doe', images: ['b.jpg', 'c.jpg'] }
		);
		expect(merged.id).toBe('5-jane-doe');
		expect(merged.images).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
	});
});

describe('reconcileTrackingImport (#157 / #145)', () => {
	const currentPeople = {
		'1-alice-smith': { id: '1-alice-smith' },
		'5-jane-doe': { id: '5-jane-doe' }
	};

	it('keeps exact matches, remaps unique slug shifts, and reports unmatched IDs', () => {
		const payload = {
			tracking: {
				'1-alice-smith': { id: '1-alice-smith', guesses: { correct: ['2026-01-01T00:00:00Z'] } },
				'12-jane-doe': { id: '12-jane-doe', guesses: { incorrect: ['2026-01-02T00:00:00Z'] } },
				'99-ghost-person': { id: '99-ghost-person', guesses: { gave_up: ['2026-01-03T00:00:00Z'] } }
			}
		};

		const result = reconcileTrackingImport(payload, currentPeople);
		expect(result.error).toBeUndefined();
		expect(result.matchedCount).toBe(1);
		expect(result.remappedCount).toBe(1);
		expect(result.unmatchedIds).toEqual(['99-ghost-person']);
		expect(result.tracking['1-alice-smith'].id).toBe('1-alice-smith');
		expect(result.tracking['5-jane-doe'].id).toBe('5-jane-doe');
		expect(result.tracking['5-jane-doe'].guesses?.incorrect).toEqual(['2026-01-02T00:00:00Z']);
		expect(result.tracking['99-ghost-person']).toBeUndefined();
	});

	it('rejects invalid tracking payloads cleanly', () => {
		const result = reconcileTrackingImport({ bad: true }, currentPeople);
		expect(result.error).toBeTruthy();
		expect(result.totalImported).toBe(0);
	});
});

describe('calculateMetrics Need Photo count (#139)', () => {
	it('counts imageless people under need_photo when not filtered out', () => {
		const people = [
			{
				id: '1-no-photo',
				name: 'No Photo',
				images: [],
				__order_weight: -100000,
				__tracking: {
					totalsObject: {
						correct: 0,
						partially_correct: 0,
						incorrect: 0,
						gave_up: 0,
						impossible_no_images: 1
					}
				}
			},
			{
				id: '2-known',
				name: 'Known Person',
				images: ['img.jpg'],
				__order_weight: 100000,
				__tracking: {
					totalsObject: {
						correct: 1,
						partially_correct: 0,
						incorrect: 0,
						gave_up: 0,
						impossible_no_images: 0
					}
				}
			}
		];

		const metrics = dataInterface.calculateMetrics(people);
		expect(metrics.totals.all).toBe(2);
		expect(metrics.totals.need_photo).toBe(1);
		expect(metrics.totals.known).toBe(1);
		expect(metrics.percents.need_photo).toBe(50);
	});
});

describe('DATA_SYNC_SAVE_STATE (#140)', () => {
	it('defines IN_PROGRESS as a valid numeric state', () => {
		expect(DATA_SYNC_SAVE_STATE.IN_PROGRESS).toBe(2);
	});
});

describe('Security hardening (URL validation & ReDoS guards)', () => {
	it('allows only http and https external URLs', () => {
		expect(sanitizeExternalUrl('https://example.com/profile')).toBe('https://example.com/profile');
		expect(sanitizeExternalUrl('http://example.com')).toBe('http://example.com/');
		expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
		expect(sanitizeExternalUrl('JAVASCRIPT:alert(1)')).toBeNull();
		expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
		expect(sanitizeExternalUrl('vbscript:msgbox(1)')).toBeNull();
		expect(sanitizeExternalUrl('not-a-url')).toBeNull();
		expect(sanitizeExternalUrl('')).toBeNull();
		expect(sanitizeExternalUrl(null)).toBeNull();
	});

	it('rejects catastrophic backtracking regex patterns', () => {
		expect(isSafeRegexPattern('alice')).toBe(true);
		expect(isSafeRegexPattern('"images":\\[\\]')).toBe(true);
		expect(isSafeRegexPattern('(a+)+$')).toBe(false);
		expect(isSafeRegexPattern('(a|aa)+$')).toBe(false);
		expect(isSafeRegexPattern('a'.repeat(201))).toBe(false);
		expect(isSafeRegexPattern('(a)\\1+')).toBe(false);
	});

	it('falls back to substring search for unsafe regex patterns without hanging', () => {
		const people = [{ id: '1', __json: 'a'.repeat(40) + '!' }];
		const start = Date.now();
		const res = filterPeopleByKeywords(people, '/(a+)+$/');
		const elapsed = Date.now() - start;
		expect(res).toEqual([]);
		expect(elapsed).toBeLessThan(100);
	});
});
