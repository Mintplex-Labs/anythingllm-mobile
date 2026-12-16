/**
 * Shared contract for Android home screen widgets.
 *
 * A widget is a small script plus saved state. The script returns a layout tree built from the
 * node types below; the native runtime (android/.../widgets) validates and draws it with Glance.
 * Everything here crosses the React Native <-> Kotlin bridge as JSON, so the Kotlin side must
 * produce and accept exactly these shapes.
 */

export type WidgetSize = 'small' | 'medium' | 'large';

/**
 * Nominal dp dimensions used for previews, dry runs and the pin dialog: what a Pixel launcher
 * reports for 2x2, 4x2 and 4x4 cells. Samsung's cells are a little larger (4x2 is 401x208).
 */
export const WIDGET_SIZE_DP: Record<WidgetSize, { widthDp: number; heightDp: number }> = {
    small: { widthDp: 180, heightDp: 190 },
    medium: { widthDp: 370, heightDp: 190 },
    large: { widthDp: 370, heightDp: 400 },
};

export const WIDGET_COLOR_TOKENS = [
    'surface',
    'onSurface',
    'accent',
    'onAccent',
    'muted',
    'good',
    'warning',
    'critical',
    'transparent',
] as const;
export type WidgetColorToken = (typeof WIDGET_COLOR_TOKENS)[number];
/** A colour token, or a hex string: #RRGGBB or #AARRGGBB. */
export type WidgetColor = WidgetColorToken | string;

/** Icon names a widget may use. Phosphor regular, kebab-case. Native bundles one vector each. */
export const WIDGET_ICON_NAMES = [
    'airplane',
    'airplane-takeoff',
    'airplane-landing',
    'arrow-up',
    'arrow-down',
    'arrow-left',
    'arrow-right',
    'arrows-clockwise',
    'plus',
    'minus',
    'x',
    'check',
    'check-circle',
    'warning',
    'info',
    'clock',
    'timer',
    'calendar',
    'bell',
    'heart',
    'star',
    'fire',
    'lightning',
    'barbell',
    'person-simple-run',
    'bicycle',
    'tennis-ball',
    'trophy',
    'target',
    'sun',
    'moon',
    'cloud',
    'cloud-rain',
    'snowflake',
    'thermometer',
    'drop',
    'wind',
    'map-pin',
    'globe',
    'house',
    'car',
    'train',
    'currency-dollar',
    'chart-line-up',
    'chart-bar',
    'trend-up',
    'trend-down',
    'wallet',
    'shopping-cart',
    'envelope',
    'chat-circle',
    'phone',
    'play',
    'pause',
    'stop',
    'skip-forward',
    'skip-back',
    'music-note',
    'list',
    'note',
    'pencil',
    'trash',
    'gear',
    'lock',
    'battery-full',
    'wifi-high',
    'coffee',
    'fork-knife',
    'pill',
    'bed',
    'book-open',
    'code',
    'link',
    'eye',
] as const;
export type WidgetIconName = (typeof WIDGET_ICON_NAMES)[number];

type Align = 'start' | 'center' | 'end';

/**
 * Makes a node tappable: open a web page, or run onAction. `url` wins when both are set. Nothing
 * else on a widget reacts to taps.
 */
interface TapProps {
    /** http(s) address, opened in the browser. */
    url?: string;
    actionId?: string;
    payload?: unknown;
}

interface StackProps extends TapProps {
    /** dp between children. The renderer inserts spacers; they do not count as nodes. */
    gap?: number;
    /** Cross-axis alignment of children. */
    align?: Align;
    /** dp, all sides. */
    padding?: number;
    bg?: WidgetColor;
    /** Corner radius in dp. */
    radius?: number;
    /** Take a share of the leftover space along the parent's main axis. */
    fill?: boolean;
    /** Root only: a still canvas drawn edge to edge behind the content. */
    backdrop?: WidgetCanvasNode;
    children: WidgetNode[];
}

export type WidgetNode =
    | ({ type: 'vstack' } & StackProps)
    | ({ type: 'hstack' } & StackProps)
    | ({ type: 'zstack' } & Omit<StackProps, 'gap'>)
    | { type: 'list'; gap?: number; children: WidgetNode[] }
    | { type: 'spacer'; size?: number; fill?: boolean }
    | (TapProps & {
          type: 'text';
          value: string;
          /** sp. Default 14. */
          size?: number;
          weight?: 'normal' | 'medium' | 'bold';
          mono?: boolean;
          color?: WidgetColor;
          maxLines?: number;
          align?: Align;
      })
    | (TapProps & { type: 'icon'; name: WidgetIconName; size?: number; color?: WidgetColor })
    | { type: 'progress'; value: number; color?: WidgetColor; trackColor?: WidgetColor }
    | (TapProps & {
          type: 'button';
          label?: string;
          icon?: WidgetIconName;
          bg?: WidgetColor;
          color?: WidgetColor;
          radius?: number;
      })
    | {
          type: 'timer';
          mode: 'up' | 'down';
          /** Epoch ms. `up` counts from here; `down` counts to here. */
          at: number;
          running: boolean;
          /** Shown elapsed/remaining ms while not running. */
          pausedMs?: number;
          size?: number;
          color?: WidgetColor;
      }
    | WidgetCanvasNode;

/**
 * A drawing, as it appears in a rendered tree.
 *
 * In a widget script the node is written with a `draw(g, t)` function instead of `frames`, where
 * `g` is a subset of the HTML Canvas 2D API and `t` runs from 0 to 1. The sandbox calls `draw`
 * once per frame and replaces it with the recorded drawing commands before the tree leaves the
 * script, so functions never cross the bridge. Native code rasterises the commands at draw time,
 * which is why colour tokens inside a drawing still follow the theme.
 */
export interface WidgetCanvasNode extends TapProps {
    type: 'canvas';
    /** Logical size in dp. `draw` works in these units; `g.width` and `g.height` repeat them. */
    width: number;
    height: number;
    /** Recorded drawing commands, one list per frame. The last frame is the resting image. */
    frames: unknown[][];
    /**
     * Present when the drawing is animated: the frames play once, in order, after a button tap,
     * then the last frame stays. On a refresh or resize only the last frame is drawn.
     */
    animate?: { durationMs: number; fps: number };
    /** Scale to fit the space the parent gives it, keeping the aspect ratio. */
    fill?: boolean;
}

export const WIDGET_NODE_TYPES = [
    'vstack',
    'hstack',
    'zstack',
    'list',
    'spacer',
    'text',
    'icon',
    'progress',
    'button',
    'timer',
    'canvas',
] as const;

/** Limits enforced natively at save time and at run time. Mirrored here for prompts and UI. */
export const WIDGET_LIMITS = {
    codeBytes: 32 * 1024,
    cpuMsPerCall: 1500,
    /** Across all rounds of load(). */
    requestsPerRefresh: 12,
    /** Times load() is called in one refresh, each seeing the responses so far. */
    loadRounds: 3,
    requestTimeoutMs: 5000,
    responseBytes: 256 * 1024,
    /** All response bodies of one refresh together. */
    dataBytes: 512 * 1024,
    stateBytes: 64 * 1024,
    treeDepth: 8,
    treeNodes: 80,
    childrenPerStack: 10,
    listItems: 50,
    hostsPerWidget: 4,
    secretsPerWidget: 4,
    minRefreshMins: 15,
    defaultRefreshMins: 30,
    nameLength: 40,
    canvasPerTree: 4,
    canvasMaxDp: 1200,
    canvasOpsPerFrame: 600,
    canvasFrames: 24,
    canvasMaxFps: 15,
    canvasMaxDurationMs: 2000,
    descriptionLength: 140,
} as const;

export interface WidgetHost {
    host: string;
    approved: boolean;
}

/** A declared API key. The value never leaves native storage. */
export interface WidgetSecret {
    /** ^[A-Z][A-Z0-9_]{1,31}$ - referenced in scripts as {{secret:NAME}}. */
    name: string;
    /** Human label shown next to the input, e.g. "AviationStack API key". */
    label: string;
    /** The only host this secret may be sent to. Must be one of the widget's hosts. */
    host: string;
    isSet: boolean;
}

export interface WidgetRecord {
    id: string;
    name: string;
    description: string | null;
    /** Live script: the last version that passed validation. This is what the home screen runs. */
    code: string;
    /** In-progress edit that failed validation, or null. Edits apply on top of this when set. */
    draftCode: string | null;
    state: Record<string, unknown>;
    refreshIntervalMins: number;
    defaultSize: WidgetSize;
    /** Slug of the widget's edit thread in WatermelonDB. */
    threadSlug: string;
    hosts: WidgetHost[];
    secrets: WidgetSecret[];
    /** True while any host is unapproved or any secret has no value. */
    needsSetup: boolean;
    /** How many copies are on the home screen. */
    pinnedCount: number;
    lastError: string | null;
    lastRefreshedAt: number | null;
    createdAt: number;
    updatedAt: number;
}

export interface WidgetSecretInput {
    name: string;
    label: string;
    host: string;
}

export interface CreateWidgetInput {
    name: string;
    description?: string;
    code: string;
    initialState?: Record<string, unknown>;
    allowedHosts?: string[];
    secrets?: WidgetSecretInput[];
    refreshIntervalMins?: number;
    defaultSize?: WidgetSize;
    threadSlug: string;
}

/**
 * Partial update. `code` is validated natively and rejected if invalid (the live script is never
 * replaced by a broken one). `draftCode` is stored as-is; pass null to clear it. Hosts and secrets
 * replace the full lists: hosts already approved stay approved, secrets that keep their name and
 * host keep their stored value, anything dropped is deleted.
 */
export interface UpdateWidgetInput {
    name?: string;
    description?: string | null;
    code?: string;
    draftCode?: string | null;
    state?: Record<string, unknown>;
    allowedHosts?: string[];
    secrets?: WidgetSecretInput[];
    refreshIntervalMins?: number;
    defaultSize?: WidgetSize;
}

export type WidgetValidationPhase = 'params' | 'compile' | 'load' | 'onData' | 'render' | 'validate' | 'onAction';

export interface WidgetValidationResult {
    ok: boolean;
    /** Where it failed. Absent when ok. */
    phase?: WidgetValidationPhase;
    /** Size being rendered when it failed. */
    size?: WidgetSize;
    error?: string;
    /** 1-based, when the engine reports them. */
    line?: number;
    column?: number;
    /** Non-fatal notes, e.g. "live data not tested: host api.example.com is not approved yet". */
    warnings: string[];
}

export interface ValidateWidgetInput {
    code: string;
    initialState?: Record<string, unknown>;
    allowedHosts?: string[];
    secrets?: WidgetSecretInput[];
    /** When set, the widget's real state, approved hosts and stored secrets are used. */
    widgetId?: string;
}

export interface WidgetPreviewResult {
    /** Null when the script failed and no earlier tree exists. */
    tree: WidgetNode | null;
    error: string | null;
}

/** Result of rasterising one canvas node for the in-app preview. */
export interface WidgetCanvasImages {
    /** One image URI per frame, in play order. A static drawing has exactly one. */
    frames: string[];
    /** Milliseconds each frame is shown. 0 for a static drawing. */
    frameMs: number;
}

export interface WidgetAction {
    id: string;
    payload?: unknown;
}

/** Emitted on DeviceEventEmitter when native changes a widget (refresh, home screen tap, pin). */
export const WIDGETS_CHANGED_EVENT = 'WidgetsChanged';
/** Emitted when a home screen widget asks the app to open its edit page. Payload: { id }. */
export const WIDGETS_OPEN_EVENT = 'WidgetsOpenRequest';

/** Tool ids. The main chat only ever gets BUILD; a widget's edit thread gets the other three. */
export const WIDGET_TOOL_IDS = {
    build: 'build_widget',
    view: 'view_widget_code',
    edit: 'edit_widget_code',
    settings: 'update_widget_settings',
} as const;

/** Slug of the in-memory workspace that owns every widget edit thread. Never written to the DB. */
export const WIDGETS_WORKSPACE_SLUG = 'widgets';

/** Action type carried on a chat message so the widget card renders. */
export const WIDGET_CREATED_ACTION = 'widget_created';

export const WIDGETS_MIN_ANDROID_API = 34;
