/**
 * APPLICATION CONSTANTS (constants.js)
 * 
 * Central location for all magic numbers and fixed values.
 * If the Launchpad grid changes (e.g., 8x8 → 16x16 in future),
 * update these constants in ONE place instead of searching the entire codebase.
 */

// ============================================================================
// LAUNCHPAD HARDWARE DIMENSIONS
// ============================================================================

/**
 * Grid dimensions (standard Novation Launchpad: 8x8)
 * - Main playable pad grid: 8 columns x 8 rows = 64 pads
 * - Scene/Page buttons are in column 8 (to the right)
 * - Automap/Mode buttons are in the row above the grid
 */
export const LAUNCHPAD_COLS = 8;
export const LAUNCHPAD_ROWS = 8;
export const LAUNCHPAD_PADS = LAUNCHPAD_COLS * LAUNCHPAD_ROWS; // 64

/**
 * The buttons around the grid continue its coordinates, so a position says
 * where a button is (y = 0 is the top row of the grid):
 * - Scene buttons (page selection), on the right: x = 8, y = 0-7
 * - Top-row (Automap) buttons, above the grid: y = -1, x = 0-7
 * - Left-column buttons (Launchpad Pro only): x = -1, y = 0-7
 * - Bottom-row buttons (Launchpad Pro only): y = 8, x = 0-7
 * The corners hold no such button.
 */
export const SCENE_BUTTONS_X = 8;
export const AUTOMAP_BUTTONS_Y = -1;
export const LEFT_BUTTONS_X = -1;
export const BOTTOM_BUTTONS_Y = 8;

/**
 * Whether a position holds a light on the largest Launchpad (the Pro): a grid
 * pad or a button around the grid. Corners excluded.
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function isLightPosition(x, y) {
    const inGrid = v => Number.isInteger(v) && v >= 0 && v < LAUNCHPAD_COLS;
    const onEdge = v => v === -1 || v === LAUNCHPAD_COLS;
    return (inGrid(x) && (inGrid(y) || onEdge(y))) || (onEdge(x) && inGrid(y));
}

/** Every position of a button around the grid (32, as on the Pro models). */
export const SIDE_BUTTON_POSITIONS = Object.freeze(Array.from({ length: 8 }, (_, i) => [
    [i, AUTOMAP_BUTTONS_Y], [SCENE_BUTTONS_X, i], [LEFT_BUTTONS_X, i], [i, BOTTOM_BUTTONS_Y]
]).flat());

/**
 * Total number of scene/page buttons (one per row)
 */
export const TOTAL_PAGES = LAUNCHPAD_ROWS; // 8


/**
 * Maximum number of multisample steps per pad in sequential round-robin mode.
 */
export const MAX_PAD_STEPS = 32;

// ============================================================================
// PROJECT ASSET LOADING TIMEOUTS
// ============================================================================

/**
 * Maximum time to wait for project loading before forcing ERROR state (milliseconds)
 * Prevents app deadlock if loading operation crashes mid-process
 */
export const PROJECT_LOADING_TIMEOUT_MS = 60000; // 60 seconds

/**
 * Maximum number of samples fetched/decoded in parallel while loading a project.
 * Keeps connections and decode work bounded without waiting on whole batches.
 */
export const AUDIO_LOAD_CONCURRENCY = 6;

// ============================================================================
// ANIMATION & VISUAL FEEDBACK TIMEOUTS
// ============================================================================

/** Presses this close together (ms) are one chord: nobody can press them exactly at once, nor in a given order. */
export const CHORD_WINDOW_MS = 80;

/**
 * Duration of error shake animation on Launchpad when invalid action attempted
 */
export const ERROR_SHAKE_DURATION_MS = 500; // 500ms

// ============================================================================
// UI LAYOUT CONSTRAINTS
// ============================================================================

/**
 * Rotation range for Launchpad transform (degrees)
 */
export const LAUNCHPAD_ROTATION_MIN = 0;
export const LAUNCHPAD_ROTATION_MAX = 360;

/**
 * Size range for Launchpad scale (percentage)
 */
export const LAUNCHPAD_SIZE_MIN = 50; // 50% of original
export const LAUNCHPAD_SIZE_MAX = 140; // 140% of original

// ============================================================================
// PROJECT ASSET FILE TYPES
// ============================================================================
// Single source of truth for the file extensions understood by the project
// import/export logic and by the `accept` attributes of the upload inputs.

export const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.webm'];
export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif'];
export const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.mkv'];

/** Backgrounds and icons accept both images and videos. */
export const MEDIA_EXTENSIONS = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS];

// ============================================================================
// APP-BUNDLED ASSETS
// ============================================================================
// Paths under `assets/` are resources shipped with the app (catalog videos and
// skins, icons). Project files reference catalog items by these canonical
// paths, so they resolve the same in the player, in the Studio and after a zip
// round trip, and are never looked up inside a project folder or archive.

export const APP_ASSETS_PREFIX = 'assets/';
export const CATALOG_VIDEOS_PATH = 'assets/videos/';
export const CATALOG_SKINS_PATH = 'assets/images/launchpad covers/';

/**
 * @param {*} path
 * @returns {boolean} True for a path to a resource bundled with the app.
 */
export function isAppAssetPath(path) {
    return typeof path === 'string' && path.startsWith(APP_ASSETS_PREFIX);
}

/**
 * Catalog file name of a catalog reference, which may be the canonical path
 * (`assets/videos/X.mp4`) or the bare name (`X.mp4`) used by the sidebar menus.
 * @param {string} reference
 * @param {string} catalogPath - CATALOG_VIDEOS_PATH or CATALOG_SKINS_PATH.
 * @returns {string}
 */
export function toCatalogName(reference, catalogPath) {
    return typeof reference === 'string' && reference.startsWith(catalogPath)
        ? reference.slice(catalogPath.length)
        : reference;
}

/** Every file type that may be packaged inside a project archive. */
export const PROJECT_ASSET_EXTENSIONS = [...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS];

/** Formats that already carry their own compression and are stored, not deflated. */
export const PRECOMPRESSED_EXTENSIONS = [
    '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.webm',
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif',
    '.mp4', '.mov', '.m4v', '.ogv', '.mkv'
];

/**
 * Builds the value for an `<input accept>` attribute from an extension list.
 * @param {string[]} extensions
 * @returns {string}
 */
export function toAcceptAttribute(extensions) {
    return [...new Set(extensions)].join(',');
}

/**
 * Checks whether a file name ends with one of the given extensions.
 * @param {string} fileName
 * @param {string[]} extensions
 * @returns {boolean}
 */
export function hasFileExtension(fileName, extensions) {
    if (typeof fileName !== 'string' || fileName.length === 0) return false;
    const lower = fileName.split('?')[0].split('#')[0].toLowerCase();
    return extensions.some(ext => lower.endsWith(ext));
}

/**
 * Name of the file a media reference points to. A blob URL has no extension:
 * the file name travels in its fragment instead (`blob:…#background.png`,
 * see projectZip.buildPlayableViewProject), which loading the blob ignores.
 * @param {string} reference - Path or URL.
 * @returns {string}
 */
export function getMediaFileName(reference) {
    const [path, fragment = ''] = reference.split('#');
    return path.startsWith('blob:') ? decodeURIComponent(fragment) : path;
}

/**
 * Whether a background or icon is an image or a video: from the MIME type of a
 * file or data URL when it has one, otherwise from the file name (files read
 * from a .zip have no type) or the path.
 * @param {File|Blob|string|null} media
 * @returns {'image'|'video'|null} Null when it cannot be told.
 */
export function getMediaKind(media) {
    if (!media) return null;
    const type = typeof media === 'string'
        ? (media.match(/^data:([^;,]*)/)?.[1] ?? '')
        : (typeof media.type === 'string' ? media.type : '');
    if (type.startsWith('image/')) return 'image';
    if (type.startsWith('video/')) return 'video';
    const name = typeof media === 'string' ? getMediaFileName(media) : media.name;
    if (hasFileExtension(name, IMAGE_EXTENSIONS)) return 'image';
    if (hasFileExtension(name, VIDEO_EXTENSIONS)) return 'video';
    return null;
}

// ============================================================================
// VISUALIZER OPTIONS
// ============================================================================

export const VISUALIZER_MODES = ['off', 'top', 'bottom', 'both', 'top-mirror', 'bottom-mirror', 'both-mirror'];
export const VISUALIZER_GRADIENT_DIRECTIONS = ['vertical', 'horizontal', 'vertical-reverse', 'horizontal-reverse'];

export const DEFAULT_VISUALIZER_MODE = 'off';
export const DEFAULT_VISUALIZER_COLOR = '#00aaff';
export const DEFAULT_VISUALIZER_GRADIENT = false;
export const DEFAULT_VISUALIZER_GRADIENT_DIRECTION = 'vertical';

// ============================================================================
// PROJECT LIGHT & PAGE CONSTRAINTS
// ============================================================================

export const MAX_PROJECT_PAGES = 8;
export const DEFAULT_LIGHT_DURATION_SEC = 2.5;
export const MIN_LIGHT_DURATION_SEC = 0.1;

// Single source of truth for the LED palette: each color maps to the hardware
// tier it requires. 'legacy' colors work on every Launchpad, 'rgb' colors need
// an RGB-capable device (Mk2 / Pro / X / Mini Mk3).
export const ANIMATION_COLOR_TIERS = {
    red: 'legacy',
    orange: 'legacy',
    amber: 'legacy',
    yellow: 'legacy',
    lime: 'legacy',
    green: 'legacy',
    turquoise: 'rgb',
    cyan: 'rgb',
    sky: 'rgb',
    blue: 'rgb',
    purple: 'rgb',
    magenta: 'rgb',
    pink: 'rgb',
    white: 'rgb'
};

// Palette order derives from the tier map, so the two never drift apart.
export const ANIMATION_COLORS = Object.keys(ANIMATION_COLOR_TIERS);

/** One round of the rainbow, for the lights of the grid that go through it. */
export const RAINBOW = ['red', 'orange', 'yellow', 'lime', 'green', 'sky', 'blue'];


/**
 * The Launchpad family a project's lights were designed for. Every project plays
 * on every model: this only explains why its colours may differ on another one.
 */
export const TARGET_DEVICES = ['legacy', 'rgb'];
export const DEFAULT_TARGET_DEVICE = 'rgb';

/** Difficulty classes shown in the project browser and set in the editor. */
export const PROJECT_DIFFICULTIES = ['easy', 'medium', 'hard'];

/** Where a project comes from: an Ableton or UniPad conversion, or an original app project. */
export const PROJECT_ORIGINS = ['ableton', 'unipad', 'original'];

/**
 * Validates and normalizes the target hardware declared by a project.
 * Falls back to 'rgb' (every colour available) whenever the value is absent or unrecognized.
 * @param {string|null} [targetDevice]
 * @returns {'legacy' | 'rgb'}
 */
export function normalizeTargetDevice(targetDevice) {
    return (typeof targetDevice === 'string' && TARGET_DEVICES.includes(targetDevice))
        ? targetDevice
        : DEFAULT_TARGET_DEVICE;
}

/**
 * Extracts the color suffix from an animation name (e.g. 'fade_blue' -> 'blue').
 * @param {string|null} animationName
 * @returns {string|null}
 */
export function getColorFromAnimationName(animationName) {
    if (typeof animationName !== 'string' || !animationName) return null;
    return ANIMATION_COLORS.find(color => animationName.endsWith(`_${color}`)) || null;
}

/** Multicolour lights that need an RGB device: no colour in their name says so. */
const RGB_ONLY_LIGHTS = ['side_rainbow'];

/**
 * @param {string} animationName - A built-in light.
 * @returns {boolean} True if it needs a device with RGB LEDs.
 */
export function isRgbOnlyLight(animationName) {
    return RGB_ONLY_LIGHTS.includes(animationName)
        || ANIMATION_COLOR_TIERS[getColorFromAnimationName(animationName)] === 'rgb';
}

// Fallback substitutions for colors not physically available on bi-color LEDs (Legacy Launchpad)
export const LEGACY_COLOR_FALLBACKS = {
    turquoise: 'green',
    cyan: 'green',
    sky: 'green',
    blue: 'green',
    purple: 'red',
    magenta: 'red',
    pink: 'red',
    white: 'amber'
};
