export interface FilterablePerson {
	__json: string;
}

export interface TrackingEntry {
	id?: string;
	guesses?: Record<string, string[]>;
	[key: string]: unknown;
}

export interface ReconcileTrackingResult {
	error?: string;
	tracking: Record<string, TrackingEntry>;
	matchedCount: number;
	remappedCount: number;
	unmatchedIds: string[];
	totalImported: number;
}

export interface ImportStatsSummary {
	create: { count: number };
	update: { count: number };
	delete: { count: number };
	same: { count: number };
}

/**
 * Filter people using either an explicit regex literal (/pattern/flags)
 * or a plain case-insensitive regex / substring search.
 */
export function filterPeopleByKeywords<T extends FilterablePerson>(
	people: T[],
	keywords: string
): T[] {
	if (keywords === '') {
		return people;
	}

	const explicitRegexMatch = keywords.match(/^\/(.+)\/([dgimsuvy]*)$/);
	if (explicitRegexMatch) {
		const [, pattern, flags] = explicitRegexMatch;
		try {
			const regex = new RegExp(pattern, flags);
			return people.filter((person) => {
				regex.lastIndex = 0;
				return regex.test(person.__json);
			});
		} catch {
			// Invalid explicit regex: fall back to exact substring match
			return people.filter((person) => person.__json.includes(keywords));
		}
	}

	let filtered: T[] = [];
	try {
		const regex = new RegExp(keywords, 'i');
		filtered = people.filter((person) => regex.test(person.__json));
	} catch {
		// Error is probably bad regex - will use exact match instead
	}

	if (filtered.length < 1) {
		filtered = people.filter((person) => person.__json.includes(keywords));
	}

	return filtered;
}

/**
 * Calculate import totals so the confirmation message clearly distinguishes
 * total changes from the resulting people count shown on the Manage page.
 */
export function calculateImportTotals(stats: ImportStatsSummary): {
	totalChanges: number;
	totalOldPlusNew: number;
	totalAfterImport: number;
	changePercentage: number;
} {
	const totalChanges = stats.create.count + stats.update.count + stats.delete.count;
	const totalOldPlusNew = totalChanges + stats.same.count;
	const totalAfterImport = stats.create.count + stats.update.count + stats.same.count;
	const changePercentage =
		totalOldPlusNew > 0 ? Math.round((totalChanges / totalOldPlusNew) * 10000) / 100 : 0;

	return {
		totalChanges,
		totalOldPlusNew,
		totalAfterImport,
		changePercentage
	};
}

/**
 * Reconcile imported tracking JSON against current people.
 * - Keeps exact ID matches.
 * - Remaps IDs whose slug uniquely matches a current person (e.g. "12-jane-doe" -> "5-jane-doe").
 * - Reports unmatched tracking IDs so the user can be warned before saving.
 */
export function reconcileTrackingImport(
	payload: unknown,
	currentPeople: Record<string, { id?: string }>
): ReconcileTrackingResult {
	if (
		!payload ||
		typeof payload !== 'object' ||
		!('tracking' in payload) ||
		!payload.tracking ||
		typeof payload.tracking !== 'object' ||
		Array.isArray(payload.tracking)
	) {
		return {
			error: 'Tracking JSON must contain a top-level "tracking" object.',
			tracking: {},
			matchedCount: 0,
			remappedCount: 0,
			unmatchedIds: [],
			totalImported: 0
		};
	}

	const rawTracking = payload.tracking as Record<string, TrackingEntry>;
	const peopleIds = new Set(Object.keys(currentPeople ?? {}));

	// Build unique slug -> current person ID map for fallback matching
	const slugToIds = new Map<string, string[]>();
	for (const id of peopleIds) {
		const slug = id.replace(/^\d+-/, '');
		if (!slug) continue;
		const list = slugToIds.get(slug) ?? [];
		list.push(id);
		slugToIds.set(slug, list);
	}

	const reconciled: Record<string, TrackingEntry> = {};
	let matchedCount = 0;
	let remappedCount = 0;
	const unmatchedIds: string[] = [];

	// First pass: exact ID matches
	const nonExactEntries: Array<[string, TrackingEntry]> = [];
	for (const [id, entry] of Object.entries(rawTracking)) {
		if (!entry || typeof entry !== 'object') {
			unmatchedIds.push(id);
			continue;
		}
		if (peopleIds.has(id)) {
			reconciled[id] = { ...entry, id };
			matchedCount++;
		} else {
			nonExactEntries.push([id, entry]);
		}
	}

	// Second pass: unique slug remaps for non-exact entries
	for (const [id, entry] of nonExactEntries) {
		const slug = id.replace(/^\d+-/, '');
		const candidates = slug ? slugToIds.get(slug) : undefined;
		if (candidates && candidates.length === 1 && !(candidates[0] in reconciled)) {
			const targetId = candidates[0];
			reconciled[targetId] = { ...entry, id: targetId };
			remappedCount++;
		} else {
			unmatchedIds.push(id);
		}
	}

	return {
		tracking: reconciled,
		matchedCount,
		remappedCount,
		unmatchedIds,
		totalImported: Object.keys(rawTracking).length
	};
}
