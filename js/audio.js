/**
 * AUDIO ENGINE (audio.js)
 *
 * Encapsulates all audio-related logic using the Web Audio API.
 * Structured as an `AudioEngine` class to maintain clean and organized state.
 * Responsibilities:
 * 1. Create and manage the audio context (`AudioContext`).
 * 2. Load audio files asynchronously and decode them into `AudioBuffer`.
 * 3. Play sounds, one at a time per playback key.
 * 4. Provide an `AnalyserNode` for real-time audio analysis.
 */

import { showNotification } from './notifications.js';
import { translate } from './i18n.js';
import { AUDIO_LOAD_CONCURRENCY } from './constants.js';
import { mapWithConcurrency } from './concurrency.js';
import { onVisibilityChange } from './visibilityManager.js';
import { debug, logger } from './logger.js';

class AudioEngine {
    constructor() {
        // The AudioContext is NOT created here, to avoid the "AudioContext was
        // prevented from starting automatically" warning: `init()` creates it
        // after a user gesture.
        this.audioContext = null;
        this.analyser = null;

        // Currently playing source nodes by playback key (see `playBuffer`).
        // Decoded buffers are owned by the caller (project or draft), not by the engine.
        this.activeSources = new Map();
        /** Called each time a sound starts (set by app.js, which wakes the visualizer). */
        this.onSoundStart = null;
    }

    /** @returns {boolean} Whether any sound is playing. */
    isPlaying() {
        return this.activeSources.size > 0;
    }

    /**
     * Initializes the AudioContext and AnalyserNode.
     * Must be called after a user gesture (e.g., click/touch).
     * @throws {Error} If Web Audio API is not supported or initialization fails.
     */
    async init() {
        if (this.isReady()) return;

        if (typeof AudioContext === 'undefined') {
            throw new Error('Web Audio API is not supported in this browser. Please use Chrome, Edge or Opera.');
        }

        try {
            this.audioContext = new AudioContext();
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 512;
            this.analyser.smoothingTimeConstant = 0.8;
            this.analyser.connect(this.audioContext.destination);

            // Browsers may suspend the context while the tab is hidden.
            onVisibilityChange((isVisible) => {
                if (isVisible && this.audioContext?.state === 'suspended') {
                    this.audioContext.resume().then(() => {
                        debug('[AUDIO] AudioContext resumed after tab became visible.');
                    });
                }
            });

            debug('[AUDIO] AudioEngine initialized successfully.');
        } catch (error) {
            await this.closeContext();
            throw error;
        }
    }

    /** Closes the context, if any, and forgets it with its analyser. */
    async closeContext() {
        try {
            await this.audioContext?.close();
        } catch (_) {
            // Already closed: nothing left to release.
        }
        this.audioContext = null;
        this.analyser = null;
    }

    /**
     * Returns true if the audio engine is ready to use.
     * @returns {boolean} True if audioContext and analyser are initialized.
     */
    isReady() {
        return this.audioContext !== null && this.analyser !== null;
    }

    /**
     * Decodes audio data, rejecting a result with no sound in it.
     * @param {ArrayBuffer} arrayBuffer
     * @returns {Promise<AudioBuffer>}
     */
    async decode(arrayBuffer) {
        const buffer = await this.audioContext.decodeAudioData(arrayBuffer);
        if (!buffer || buffer.length === 0 || buffer.duration === 0) {
            throw new Error('The audio file is empty');
        }
        return buffer;
    }

    /**
     * Fetches and decodes a single audio file.
     * @param {string|null} url - The URL of the audio file to load.
     * @returns {Promise<AudioBuffer|null>} The decoded buffer, or null on failure (logged).
     */
    async loadSound(url) {
        if (!url) return null;
        try {
            if (!this.audioContext) throw new Error('AudioContext not initialized');
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const buffer = await this.decode(await response.arrayBuffer());
            debug(`[AUDIO] Sound loaded successfully: ${url}`);
            return buffer;
        } catch (error) {
            logger.error(`[AUDIO] Unable to load sound ${url}:`, error);
            return null;
        }
    }

    /**
     * Fetches and decodes a set of sample URLs with bounded concurrency
     * (AUDIO_LOAD_CONCURRENCY), so one slow file never stalls the others.
     * Failed URLs are reported to the user in a single notification and are
     * simply absent from the result.
     *
     * @param {string[]} urls - Distinct sample URLs (see collectSoundUrls).
     * @param {function(number, number): void} [onProgress] - Called with (loadedCount, totalCount).
     * @returns {Promise<Map<string, AudioBuffer>>} The decoded buffers by URL.
     */
    async loadBuffers(urls, onProgress = null) {
        const buffersByUrl = new Map();
        let loadedCount = 0;

        onProgress?.(0, urls.length);
        await mapWithConcurrency(urls, AUDIO_LOAD_CONCURRENCY, async (url) => {
            const buffer = await this.loadSound(url);
            if (buffer) buffersByUrl.set(url, buffer);
            loadedCount++;
            onProgress?.(loadedCount, urls.length);
        });

        const failed = urls.length - buffersByUrl.size;
        debug(`[AUDIO] Sounds loaded. Success: ${buffersByUrl.size}, Failed: ${failed}`);
        if (failed > 0) {
            showNotification(translate('audio.loadFailures', { count: failed }), 'warning');
        }
        return buffersByUrl;
    }

    /**
     * Plays an AudioBuffer through the AnalyserNode. Playing a key that is
     * still sounding restarts it (re-pressing a pad).
     * @param {AudioBuffer|null} buffer - The buffer to play.
     * @param {string} key - Playback slot, e.g. 'project:0:12'.
     * @returns {number} Duration of the sound in seconds, or 0 if nothing played.
     */
    playBuffer(buffer, key) {
        if (!buffer || !this.audioContext) return 0;

        // Browsers suspend the context until a user gesture.
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume().catch((error) => {
                logger.warn('[AUDIO] Failed to resume AudioContext:', error);
            });
        }

        this.stopSound(key);
        try {
            const source = this.audioContext.createBufferSource();
            source.buffer = buffer;
            source.connect(this.analyser);
            source.onended = () => {
                if (this.activeSources.get(key) === source) this.activeSources.delete(key);
            };
            source.start();
            this.activeSources.set(key, source);
            this.onSoundStart?.();
            return buffer.duration;
        } catch (error) {
            logger.error(`[AUDIO] Unable to play ${key}:`, error);
            return 0;
        }
    }

    /**
     * Stops the sound playing on a key, if any.
     * @param {string} key
     */
    stopSound(key) {
        const source = this.activeSources.get(key);
        if (!source) return;
        this.activeSources.delete(key);
        try {
            source.stop();
        } catch (_) {
            // It had already ended.
        }
    }

    /**
     * Stops all currently playing sounds whose key starts with the specified prefix (e.g. 'draft:').
     * @param {string} prefix
     */
    stopSoundsWithPrefix(prefix) {
        for (const key of [...this.activeSources.keys()]) {
            if (key.startsWith(prefix)) this.stopSound(key);
        }
    }

    /**
     * Stops all currently playing sounds across all keys.
     */
    stopAllSounds() {
        for (const key of [...this.activeSources.keys()]) {
            this.stopSound(key);
        }
    }

    /**
     * Decodes an audio File or Blob into an AudioBuffer using the active AudioContext.
     * Initializes AudioContext if not already initialized.
     * @param {Blob|File} file - The file/blob to decode.
     * @returns {Promise<AudioBuffer>}
     */
    async decodeAudioFile(file) {
        if (!this.audioContext) {
            await this.init();
        }
        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume().catch(() => {});
        }
        return this.decode(await file.arrayBuffer());
    }

    /**
     * Getter to obtain the AnalyserNode. Used by the visualizer.
     * @returns {AnalyserNode} The audio engine's analyzer node.
     */
    getAnalyser() {
        return this.analyser;
    }
}

/** The single audio engine of the application. */
export const audioEngine = new AudioEngine();
