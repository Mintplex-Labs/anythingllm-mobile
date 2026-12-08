import uiStore from "@/store/UIStore";

export type ToolLimitProviderType = 'on-device' | 'cloud';

/**
 * The most tools offered to the model in one reply when the user has not set their own limit.
 * On-device models have small context windows, so they get far fewer than cloud providers.
 */
export const DEFAULT_TOOL_LIMITS: Record<ToolLimitProviderType, number> = {
    'on-device': 4,
    cloud: 10,
};

/** Only the limits the user changed are stored - a missing entry means "use the default" */
type StoredToolLimits = Partial<Record<ToolLimitProviderType, number>>;

const STORAGE_KEY = 'tool_limits' as const;

export function isValidToolLimit(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

async function read(): Promise<StoredToolLimits> {
    const stored = await uiStore.getFromStorage<StoredToolLimits>(STORAGE_KEY, {});
    return stored && typeof stored === 'object' ? stored : {};
}

/** The limit in effect for each provider type: the user's own, or the default */
export async function getToolLimits(): Promise<Record<ToolLimitProviderType, number>> {
    const stored = await read().catch(() => ({} as StoredToolLimits));
    return {
        'on-device': isValidToolLimit(stored['on-device']) ? stored['on-device'] : DEFAULT_TOOL_LIMITS['on-device'],
        cloud: isValidToolLimit(stored.cloud) ? stored.cloud : DEFAULT_TOOL_LIMITS.cloud,
    };
}

/** Saves the user's limit. `null`, or the default itself, clears it back to the default. */
export async function setToolLimit(providerType: ToolLimitProviderType, value: number | null): Promise<void> {
    if (value !== null && !isValidToolLimit(value)) throw new Error(`Invalid tool limit: ${value}`);
    const stored = await read();
    if (value === null || value === DEFAULT_TOOL_LIMITS[providerType]) delete stored[providerType];
    else stored[providerType] = value;
    await uiStore.setToStorage(STORAGE_KEY, stored);
}
