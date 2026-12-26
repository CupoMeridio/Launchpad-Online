/**
 * ANIMATION CLASSES (animationClasses.js)
 * 
 * Contains various animation logic classes.
 */

import { fader, activeAnimations } from './animationEngine.js';
import { alphabetCoords, numberCoords, symbolCoords } from './animationData.js';

/**
 * Computes the greatest Euclidean distance from a pad (x, y) to the four
 * corners of the 8x8 grid. Reverse-wave animations use it to normalize the
 * per-pad timing so the wave crosses the whole board.
 * @param {number} x - Column index (0..7).
 * @param {number} y - Row index (0..7).
 * @returns {number} Maximum corner distance.
 */
export function maxCornerDistance(x, y) {
    const dx = Math.max(x, 7 - x);
    const dy = Math.max(y, 7 - y);
    return Math.sqrt(dx * dx + dy * dy);
}

/**
 * The pads of a cross's arms at `dist` from (x, y) that lie on the 8x8 grid.
 * @returns {Array<[number, number]>}
 */
function crossArmsAt(x, y, dist) {
    return [[x + dist, y], [x - dist, y], [x, y + dist], [x, y - dist]]
        .filter(([px, py]) => px >= 0 && px < 8 && py >= 0 && py < 8);
}

/**
 * Builds precomputed animation events for an expanding cross from pad (x, y).
 * @param {number} x - Center column (0..7).
 * @param {number} y - Center row (0..7).
 * @param {number} stepDelay - Delay per ring.
 * @param {number} fadeDuration - Fade duration per pad.
 * @returns {Array<{ p: [number, number], time: number, dur: number }>}
 */
export function buildCrossEvents(x, y, stepDelay, fadeDuration) {
    const events = [{ p: [x, y], time: 0, dur: fadeDuration }];
    for (let dist = 1; dist < 8; dist++) {
        const time = dist * stepDelay;
        crossArmsAt(x, y, dist).forEach(p => events.push({ p, time, dur: fadeDuration }));
    }
    return events;
}

/**
 * Builds precomputed animation events for a contracting cross converging onto pad (x, y).
 * @param {number} x - Target column (0..7).
 * @param {number} y - Target row (0..7).
 * @param {number} stepDelay - Delay per ring.
 * @param {number} fadeDuration - Fade duration per pad.
 * @returns {Array<{ p: [number, number], time: number, dur: number }>}
 */
export function buildReverseCrossEvents(x, y, stepDelay, fadeDuration) {
    const maxDist = Math.max(x, 7 - x, y, 7 - y);
    const events = [];
    for (let dist = maxDist; dist >= 0; dist--) {
        const time = (maxDist - dist) * stepDelay;
        const pads = dist === 0 ? [[x, y]] : crossArmsAt(x, y, dist);
        pads.forEach(p => events.push({ p, time, dur: fadeDuration }));
    }
    return events;
}

/**
 * Builds precomputed wave events propagating from or toward an origin point.
 * @param {object} options
 * @param {number} options.x - Wave origin X (may be fractional, e.g. 3.5 for the centre).
 * @param {number} options.y - Wave origin Y.
 * @param {number} options.stepDelay - Delay per distance unit.
 * @param {number} options.fadeDuration - Fade duration per pad.
 * @param {boolean} [options.reverse=false] - When true, wave contracts toward origin.
 * @param {number} [options.maxDistance=0] - Distance offset for reverse waves.
 * @returns {Array<{ p: [number, number], time: number, dur: number }>}
 */
export function buildWaveEvents({ x: originX, y: originY, stepDelay, fadeDuration, reverse = false, maxDistance = 0 }) {
    const events = [];
    for (let targetY = 0; targetY < 8; targetY++) {
        for (let targetX = 0; targetX < 8; targetX++) {
            const dx = targetX - originX;
            const dy = targetY - originY;
            const distance = Math.sqrt(dx * dx + dy * dy);
            const time = (reverse ? (maxDistance - distance) : distance) * stepDelay;
            events.push({ p: [targetX, targetY], time, dur: fadeDuration });
        }
    }
    return events;
}

/**
 * Maps a rain line (column or row, 0-7) and the drop's position along it
 * (0-7) to the pad it lights, for each falling direction.
 */
const RAIN_CELL_BY_DIRECTION = {
    down: (line, index) => [line, index],
    up: (line, index) => [line, 7 - index],
    right: (line, index) => [index, line],
    left: (line, index) => [7 - index, line]
};

class BaseMatrixRainAnimation {
    constructor(duration, direction = 'down') {
        this.startTime = performance.now();
        this.baseDuration = 1450;
        this.factor = duration ? duration / this.baseDuration : 1;
        this.direction = direction; // 'down', 'up', 'left', 'right'

        // Pre-calculate per-line physics (columns or rows depending on direction)
        this.lines = [];
        for (let i = 0; i < 8; i++) {
            this.lines.push({
                delay: Math.random() * 500 * this.factor,
                speed: (70 + Math.random() * 50) * this.factor,
                lastIdx: -1 // Tracks which row/col was last triggered
            });
        }
    }

    _triggerCell(_x, _y, _fadeDuration) {
        // Implemented by subclasses
    }

    /**
     * Advances one rain line, lighting the next pad when the drop enters it.
     * @param {number} lineIndex - Column (down/up) or row (left/right), 0-7.
     * @param {number} elapsed - Ms since the animation started.
     * @returns {boolean} True while the line is waiting or still falling.
     */
    _advanceLine(lineIndex, elapsed) {
        const line = this.lines[lineIndex];
        const lineTime = elapsed - line.delay;
        if (lineTime <= 0) return true; // Waiting to start

        const currentIdx = Math.floor(lineTime / line.speed);
        if (currentIdx >= 8) return false; // Drop has left the grid

        // Trigger a fade only when the drop enters a new cell.
        if (currentIdx > line.lastIdx) {
            const toCell = RAIN_CELL_BY_DIRECTION[this.direction];
            const [x, y] = toCell ? toCell(lineIndex, currentIdx) : [];
            this._triggerCell(x, y, line.speed * 4);
            line.lastIdx = currentIdx;
        }
        return true;
    }

    update(now) {
        const elapsed = now - this.startTime;
        let activeCount = 0;
        for (let i = 0; i < 8; i++) {
            if (this._advanceLine(i, elapsed)) activeCount++;
        }
        return activeCount === 0; // Finished when all lines are done
    }
}

export class MatrixRainAnimation extends BaseMatrixRainAnimation {
    constructor(colorName, duration, direction = 'down') {
        super(duration, direction);
        this.colorName = colorName;
    }

    _triggerCell(x, y, fadeDuration) {
        fader.add([x, y], this.colorName, fadeDuration, 'standard');
    }
}

export class MatrixRainMultiAnimation extends BaseMatrixRainAnimation {
    constructor(config, duration, direction = 'down') {
        super(duration, direction);
        this.config = config;
    }

    _triggerCell(x, y, fadeDuration) {
        fader.add([x, y], null, fadeDuration, 'multi', this.config);
    }
}

class BaseStrobeBurstAnimation {
    constructor(duration) {
        this.startTime = performance.now();
        this.totalDuration = duration || 480;
        this.flashInterval = this.totalDuration / 4;
        this.flashDuration = this.flashInterval * 0.4;

        this.currentFlashIdx = 0;
        this.flashed = false; // Whether the current flash cycle has lit the grid
    }

    _triggerFlashForIndex(_flashIndex) {
        // Implemented by subclasses
    }

    _fillGrid(colorName) {
        for (let y = 0; y < 8; y++) {
            for (let x = 0; x < 8; x++) {
                fader.add([x, y], colorName, this.flashDuration, 'instant');
            }
        }
    }

    update(now) {
        const elapsed = now - this.startTime;
        const targetFlashIdx = Math.floor(elapsed / this.flashInterval);

        if (targetFlashIdx >= 4) return true; // Finished

        // Checks if a new flash cycle has started
        if (targetFlashIdx > this.currentFlashIdx) {
            this.currentFlashIdx = targetFlashIdx;
            this.flashed = false;
        }

        const flashLocalTime = elapsed % this.flashInterval;
        if (!this.flashed && flashLocalTime < this.flashDuration) {
            this._triggerFlashForIndex(this.currentFlashIdx);
            this.flashed = true;
        }

        return false;
    }
}

export class StrobeBurstAnimation extends BaseStrobeBurstAnimation {
    constructor(colorName, duration) {
        super(duration);
        this.colorName = colorName;
    }

    _triggerFlashForIndex() {
        this._fillGrid(this.colorName);
    }
}

export class StrobeBurstMultiAnimation extends BaseStrobeBurstAnimation {
    constructor(config, duration) {
        super(duration);
        this.config = config;
    }

    _triggerFlashForIndex(flashIndex) {
        const colorConfig = this.config.sequence[Math.min(flashIndex, this.config.sequence.length - 1)];
        this._fillGrid(colorConfig.color);
    }
}

/**
 * TextAnimation displays a string of characters sequentially.
 * Each character is shown one at a time, synchronized with the total duration.
 */
export class TextAnimation {
    constructor(text, colorName, duration) {
        this.startTime = performance.now();
        this.text = text.toLowerCase();
        this.colorName = colorName;
        this.totalDuration = duration || 1000;
        
        // Calculate duration per character
        this.charDuration = this.totalDuration / this.text.length;
        this.currentCharIdx = -1;
    }

    update(now) {
        const elapsed = now - this.startTime;
        const targetCharIdx = Math.floor(elapsed / this.charDuration);

        // Finished when all characters have been processed
        if (targetCharIdx >= this.text.length) {
            return true;
        }

        // Show next character if it's time
        if (targetCharIdx > this.currentCharIdx) {
            this.currentCharIdx = targetCharIdx;
            const char = this.text[this.currentCharIdx];
            
            // Get coordinates for the character
            const coords = alphabetCoords[char] || numberCoords[char] || symbolCoords[char];
            
            if (coords) {
                // Display each pixel of the character
                coords.forEach(([tx, ty]) => {
                    // Use 'instant' mode to show the character for its specific duration
                    fader.add([tx, ty], this.colorName, this.charDuration, 'instant');
                });
            }
        }

        return false;
    }
}

/**
 * ScrollingTextAnimation scrolls a string of characters in a specified direction.
 * The entire word moves across the grid.
 */
export class ScrollingTextAnimation {
    constructor(text, colorName, duration, direction = 'left') {
        this.startTime = performance.now();
        this.text = text.toLowerCase();
        this.colorName = colorName;
        this.totalDuration = duration || 3000;
        this.direction = direction; // 'left', 'right', 'up', 'down'

        // The text (8 pixels per character, stacked vertically for up/down)
        // travels from just outside one edge until it has left the other.
        this.totalDistance = this.text.length * 8 + 8;

        this.msPerPixel = this.totalDuration / this.totalDistance;
        this.lastOffset = null;
    }

    update(now) {
        const elapsed = now - this.startTime;
        const progress = Math.min(elapsed / this.totalDuration, 1);

        if (progress >= 1) return true;

        // Left and up move towards lower coordinates, right and down towards higher ones.
        const towardsStart = this.direction === 'left' || this.direction === 'up';
        const currentOffset = towardsStart
            ? Math.floor(8 - progress * this.totalDistance)
            : Math.floor(-this.totalDistance + 8 + progress * this.totalDistance);

        // Only update if the offset has changed to avoid redundant fader calls
        if (currentOffset !== this.lastOffset) {
            this.lastOffset = currentOffset;

            for (let i = 0; i < this.text.length; i++) {
                const char = this.text[i];
                if (char === ' ') continue; // Skip spaces

                const coords = alphabetCoords[char] || numberCoords[char] || symbolCoords[char];

                if (coords) {
                    coords.forEach(([tx, ty]) => {
                        let finalX, finalY;

                        if (this.direction === 'left' || this.direction === 'right') {
                            const charBaseX = i * 8;
                            finalX = tx + charBaseX + currentOffset;
                            finalY = ty;
                        } else {
                            // Vertical scroll: characters are stacked vertically
                            const charBaseY = i * 8;
                            finalX = tx;
                            finalY = ty + charBaseY + currentOffset;
                        }

                        // Only draw if within the 8x8 viewport
                        if (finalX >= 0 && finalX <= 7 && finalY >= 0 && finalY <= 7) {
                            // Duration is slightly longer than the time spent on one pixel to prevent flickering
                            fader.add([finalX, finalY], this.colorName, this.msPerPixel * 1.2, 'instant');
                        }
                    });
                }
            }
        }

        return false;
    }
}

/** Ms two events may be apart and still be one light: only rounding. */
const SAME_LIGHT_GAP_MS = 0.01;

/**
 * Marks the events, sorted by time, that only change the brightness of a light
 * already on: same pad and colour as the event before, with no gap.
 */
function markContinuing(events) {
    const last = new Map(); // "x,y" -> event
    events.forEach(event => {
        if (!event.level) return;
        const key = event.p.join();
        const before = last.get(key);
        event.continues = before !== undefined && before.color === event.color
            && before.time + before.dur >= event.time - SAME_LIGHT_GAP_MS;
        last.set(key, event);
    });
}

/**
 * Generic class for animations that can be pre-calculated: `generatorFn(duration)`
 * returns the events, played in time order. An event may carry its own colour
 * (multicolour lights such as the firework and the hearts) and, in 'steady'
 * mode, its brightness level: a pad covered by another light stays so until
 * the next change of colour. `onTrigger` replaces the default playing of an
 * event (used by the colour sequences).
 */
export class PrecomputedAnimation {
    constructor(colorName, duration, generatorFn, onTrigger) {
        this.startTime = performance.now();
        this.colorName = colorName;
        this.events = generatorFn(duration);
        this.events.sort((a, b) => a.time - b.time);
        markContinuing(this.events);
        this.cursor = 0;
        this.onTrigger = onTrigger;
    }

    update(now) {
        const elapsed = now - this.startTime;

        while (this.cursor < this.events.length) {
            const event = this.events[this.cursor];
            if (elapsed >= event.time) {
                if (this.onTrigger) {
                    this.onTrigger(event, this.colorName);
                } else if (!event.continues || fader.isLitBy(event.p, this)) {
                    const config = event.level ? { level: event.level, owner: this } : null;
                    fader.add(event.p, event.color ?? this.colorName, event.dur, event.mode || 'standard', config);
                }
                this.cursor++;
            } else {
                break; // Next event is in the future
            }
        }

        return this.cursor >= this.events.length;
    }
}

/**
 * Events of a realistic equalizer: random bar heights, green at the base
 * (bottom), amber in the middle and red at the top.
 * @param {number} [duration]
 * @returns {Array<{ p: [number, number], time: number, dur: number, color: string, mode: string }>}
 */
export function buildRealEqEvents(duration) {
    const totalDuration = duration || 1000;
    const baseSteps = 16;
    const speed = totalDuration / baseSteps;
    const hold = speed * 2;

    const events = [];
    for (let tx = 0; tx < 8; tx++) {
        const height = Math.floor(Math.random() * 7) + 1;
        const peakRow = 8 - height;

        for (let ty = 7; ty >= peakRow; ty--) {
            const turnOnTime = (7 - ty) * speed;
            const turnOffTime = (7 - peakRow) * speed + hold + (ty - peakRow) * speed;

            // Colour by row: top 2 rows red, middle rows amber, bottom rows green.
            let color;
            if (ty <= 1) {
                color = 'red';
            } else if (ty <= 4) {
                color = 'amber';
            } else {
                color = 'green';
            }

            events.push({ p: [tx, ty], time: turnOnTime, dur: turnOffTime - turnOnTime, color, mode: 'instant' });
        }
    }
    return events;
}

/** A random element of `list`. */
export const pickRandom = list => list[Math.floor(Math.random() * list.length)];

/**
 * A light that keeps some pads lit as long as its pad is held.
 * @param {string} colorName
 * @param {(x: number, y: number) => Array<[number, number]>} getPoints - The pads to light when (x, y) is pressed.
 */
export function createMomentaryHold(colorName, getPoints) {
    return {
        on: (x, y) => getPoints(x, y).forEach(p => fader.add(p, colorName, 999999, 'instant')),
        off: (x, y) => getPoints(x, y).forEach(p => fader.add(p, 'off', 0, 'instant')),
        type: 'momentary'
    };
}

/**
 * A light that plays an endless animation as long as its pad is held: each pad has its own.
 * @param {(x: number, y: number) => { update: (now: number) => boolean, stop: () => void }} create
 */
export function createHeldAnimation(create) {
    const running = new Map(); // "x,y" -> animation
    const stop = key => {
        running.get(key)?.stop();
        running.delete(key);
    };
    return {
        on: (x, y) => {
            const key = `${x},${y}`;
            stop(key);
            const animation = create(x, y);
            running.set(key, animation);
            activeAnimations.add(animation);
        },
        off: (x, y) => stop(`${x},${y}`),
        type: 'momentary'
    };
}
